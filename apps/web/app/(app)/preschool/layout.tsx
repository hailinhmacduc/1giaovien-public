import { redirect } from "next/navigation";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getSessionUser } from "../../../lib/auth/session-user.js";
import { getWorkspaceSettings } from "../../../lib/settings/settings-service.js";
import "../../../components/preschool/preschool.css";
export default async function PreschoolLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const db = await createServerSupabase();
  const user = await getSessionUser(db);
  if (!user) redirect("/login");
  const workspace = await getWorkspaceSettings(db, user.id);
  const { data: profile, error } = await db
    .from("teacher_profiles")
    .select("onboarding_required")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!profile || profile.onboarding_required)
    redirect("/settings?onboarding=1");
  if (!workspace?.preschool_enabled) redirect("/settings");
  return children;
}
