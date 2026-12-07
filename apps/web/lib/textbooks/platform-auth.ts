import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformRole } from "@soanday/db";

export type PlatformAccessErrorCode = "unauthorized" | "forbidden";

export class PlatformAccessError extends Error {
  readonly code: PlatformAccessErrorCode;

  constructor(code: PlatformAccessErrorCode) {
    super(code);
    this.name = "PlatformAccessError";
    this.code = code;
  }
}

/**
 * Resolves platform authorization from the database row visible to the
 * cookie-authenticated user. JWT user_metadata is deliberately ignored: it is
 * user-editable and is not an authorization source.
 */
export async function requirePlatformRole(
  db: SupabaseClient,
  allowed: PlatformRole[],
): Promise<{ userId: string; role: PlatformRole }> {
  const {
    data: { user },
    error: userError,
  } = await db.auth.getUser();
  if (userError || !user) throw new PlatformAccessError("unauthorized");
  if (allowed.length === 0) throw new PlatformAccessError("forbidden");

  const { data, error } = await db
    .from("platform_user_roles")
    .select("role")
    .eq("user_id", user.id)
    .in("role", allowed)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new PlatformAccessError("forbidden");

  return { userId: user.id, role: data.role as PlatformRole };
}
