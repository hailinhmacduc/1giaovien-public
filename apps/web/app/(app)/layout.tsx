import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { createServerSupabase } from "../../lib/supabase/server.js";
import { getSessionUser } from "../../lib/auth/session-user.js";
import { ensureUserWorkspace } from "../../lib/auth/ensure-workspace.js";
import { AppShell } from "../../components/app-shell.js";
import { avatarPublicUrl } from "../../lib/settings/avatar-paths.js";
import { AppQueryProvider } from "../../components/query-provider.js";
import { getAccountEntitlement } from "../../lib/licensing/account-entitlement.js";
import { getWorkspaceSettings } from "../../lib/settings/settings-service.js";
import { resolveWorkspace } from "../../lib/preschool/workspace.js";

/**
 * Authenticated shell for every route under (app). No session → /login.
 *
 * Password sign-in never passes through /auth/callback, so
 * ensureUserWorkspace may never have run for that user yet. Calling it here
 * (idempotent) guarantees every authenticated user has exactly one org
 * before any (app) page renders.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const supabase = await createServerSupabase();
  const user = await getSessionUser(supabase);

  if (!user) {
    redirect("/login");
  }

  // The display name is independent of bootstrap (a new profile has no name).
  // Entitlement must see any membership created by bootstrap, so it starts after it.
  const [workspace, { data: profile }, teaching] = await Promise.all([
    ensureUserWorkspace(user.id),
    supabase.from("teacher_profiles").select("full_name, avatar_path, levels").eq("user_id", user.id).maybeSingle(),
    getWorkspaceSettings(supabase, user.id),
  ]);
  const entitlement = await getAccountEntitlement(user.id);

  return (
    <AppQueryProvider userId={user.id}>
      <AppShell
        userName={profile?.full_name ?? ""}
        userEmail={user.email ?? ""}
        teachingLevels={[...(profile?.levels ?? []), ...(teaching?.preschool_enabled ? ["preschool"] : [])]}
        defaultWorkspace={resolveWorkspace([...(profile?.levels ?? []), ...(teaching?.preschool_enabled ? ["preschool"] : [])], teaching?.default_workspace)}
        userAvatarUrl={avatarPublicUrl(supabase, profile?.avatar_path, user.id)}
        needsProfileSetup={workspace.needsProfileSetup}
        needsSubscription={!entitlement.hasAccess}
        subscriptionPlan={entitlement.plan}
        subscriptionHasAccess={entitlement.hasAccess}
        subscriptionExpiresAt={entitlement.expiresAt}
      >
        {children}
      </AppShell>
    </AppQueryProvider>
  );
}
