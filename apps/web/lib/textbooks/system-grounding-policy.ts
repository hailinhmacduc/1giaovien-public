import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveSystemGroundingRuntimePolicy } from "@soanday/domain";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Resolve tenant only from authenticated identity; ambiguous membership fails closed. */
export async function resolveAuthenticatedOrganizationId(db: SupabaseClient, userId: string): Promise<string | undefined> {
  const result = await db.from("organization_members").select("organization_id")
    .eq("user_id", userId).order("organization_id", { ascending: true }).limit(2);
  if (result.error || !Array.isArray(result.data) || result.data.length !== 1) return undefined;
  const organizationId = result.data[0]?.organization_id;
  return typeof organizationId === "string" && UUID.test(organizationId) ? organizationId : undefined;
}

export function allowSystemGroundingForWeb(organizationId: string | undefined): boolean {
  return resolveSystemGroundingRuntimePolicy(process.env, organizationId).allowSystemGrounding;
}
