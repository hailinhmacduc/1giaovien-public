import type { SupabaseClient } from "@supabase/supabase-js";
import { notFound, redirect } from "next/navigation";
import { PlatformAccessError, requirePlatformRole } from "../textbooks/platform-auth.js";

export type AdminPanelAccess = {
  userId: string;
  role: "content_admin" | "content_reviewer";
  canManagePlatform: boolean;
  canManageStore: boolean;
  canIssueActivationCodes: boolean;
};

async function resolveAdminPanelAccess(db: SupabaseClient): Promise<AdminPanelAccess> {
  const access = await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
  if (access.role === "content_reviewer") {
    // Reviewers can manage and publish Store catalog content, but cannot
    // mutate platform accounts, billing, or other Admin Console surfaces.
    return { userId: access.userId, role: access.role, canManagePlatform: false, canManageStore: true, canIssueActivationCodes: false };
  }

  const primaryAdmin = await db.rpc("is_primary_admin");
  if (primaryAdmin.error) throw primaryAdmin.error;
  const isPrimaryAdmin = primaryAdmin.data === true;
  return { userId: access.userId, role: access.role, canManagePlatform: isPrimaryAdmin, canManageStore: true, canIssueActivationCodes: isPrimaryAdmin };
}

export async function requireAdminPanelAccess(db: SupabaseClient): Promise<AdminPanelAccess> {
  try {
    return await resolveAdminPanelAccess(db);
  } catch (error) {
    if (error instanceof PlatformAccessError) {
      if (error.code === "unauthorized") return redirect("/admin/login?next=/admin");
      if (error.code === "forbidden") return notFound();
    }
    throw error;
  }
}

/**
 * API counterpart to the page-oriented Admin guard. It resolves the exact
 * same database roles while keeping JSON APIs on a stable
 * 401/403 contract instead of invoking navigation control flow.
 */
export async function getAdminPanelApiAccess(db: SupabaseClient): Promise<{ access: AdminPanelAccess } | { error: "unauthorized" | "forbidden" }> {
  try {
    return { access: await resolveAdminPanelAccess(db) };
  } catch (error) {
    if (error instanceof PlatformAccessError) return { error: error.code };
    throw error;
  }
}

/** Primary-administrator boundary for issuing one-time activation codes. */
export async function getAdminActivationCodeIssuerApiAccess(db: SupabaseClient): Promise<{ access: AdminPanelAccess } | { error: "unauthorized" | "forbidden" }> {
  const authorization = await getAdminPanelApiAccess(db);
  if ("error" in authorization) return authorization;
  if (!authorization.access.canIssueActivationCodes) return { error: "forbidden" };
  return authorization;
}

/** Highest-administrator boundary for every platform mutation. */
export async function getAdminManagementApiAccess(db: SupabaseClient): Promise<{ access: AdminPanelAccess } | { error: "unauthorized" | "forbidden" }> {
  const authorization = await getAdminPanelApiAccess(db);
  if ("error" in authorization) return authorization;
  if (!authorization.access.canManagePlatform) return { error: "forbidden" };
  return authorization;
}

/** Store CMS boundary: both content admins and content reviewers may mutate catalog content. */
export async function getStoreManagementApiAccess(db: SupabaseClient): Promise<{ access: AdminPanelAccess } | { error: "unauthorized" | "forbidden" }> {
  const authorization = await getAdminPanelApiAccess(db);
  if ("error" in authorization) return authorization;
  if (!authorization.access.canManageStore) return { error: "forbidden" };
  return authorization;
}
