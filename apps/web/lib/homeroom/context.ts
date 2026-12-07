import type { SupabaseClient } from "@supabase/supabase-js";
import { HomeroomNoOrganizationError } from "./errors.js";

/**
 * Resolves the caller's organization id (tenant key). Orgs are personal in
 * this app (one per teacher, bootstrapped by ensureUserWorkspace), so the
 * first membership row is authoritative. RLS still scopes every subsequent
 * query — this is only for writes that must stamp organization_id.
 */
export async function resolveOrganizationId(db: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HomeroomNoOrganizationError();
  return data.organization_id as string;
}
