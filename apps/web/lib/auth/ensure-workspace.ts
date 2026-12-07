import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "../supabase/service.js";

export interface UserWorkspace {
  organizationId: string;
  needsProfileSetup: boolean;
}

/**
 * Idempotent personal-workspace bootstrap, injectable-client core.
 *
 * If the user already belongs to an organization, returns that org's id.
 * Otherwise creates a personal organization, an owner membership, and an
 * empty teacher profile for the user. Never accepts a client-supplied org id.
 */
export async function ensureUserWorkspaceWith(
  db: SupabaseClient,
  userId: string,
): Promise<UserWorkspace> {
  const { data: existing, error: membershipError } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (existing) {
    const { data: profile, error: profileError } = await db
      .from("teacher_profiles")
      .select("onboarding_required")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileError) throw profileError;
    return { organizationId: existing.organization_id, needsProfileSetup: profile?.onboarding_required ?? true };
  }

  const { data: org, error } = await db
    .from("organizations")
    .insert({ name: "Không gian cá nhân" })
    .select()
    .single();
  if (error) throw error;

  const { error: memberError } = await db
    .from("organization_members")
    .insert({ organization_id: org.id, user_id: userId, role: "owner" });
  if (memberError) throw memberError;

  const { error: profileError } = await db
    .from("teacher_profiles")
    .upsert({ user_id: userId, onboarding_required: true }, { onConflict: "user_id" });
  if (profileError) throw profileError;

  return { organizationId: org.id, needsProfileSetup: true };
}

export function ensureUserWorkspace(userId: string): Promise<UserWorkspace> {
  return ensureUserWorkspaceWith(createServiceSupabase(), userId);
}
