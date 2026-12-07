import type { AdminPlan, AdminUser, AdminUserStatus } from "./mock-data.js";

/** Applies the account table filters without importing any fixture data. */
export function filterAdminUsers(users: AdminUser[], query: string, status: AdminUserStatus | "all", plan: AdminPlan | "all"): AdminUser[] {
  const normalized = query.trim().toLocaleLowerCase();
  return users.filter((user) =>
    (!normalized || `${user.name} ${user.email}`.toLocaleLowerCase().includes(normalized)) &&
    (status === "all" || user.status === status) &&
    (plan === "all" || user.plan === plan),
  );
}
