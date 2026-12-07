/**
 * The legacy admin/code tables keep `medium` and `max` for compatibility with
 * existing rows. They are aliases for the public pricing catalog's
 * `STANDARD` and `TEAM` plans and must never leak into the Admin UI.
 *
 * `free` is not a sellable tier — the public pricing catalog only offers Lite,
 * Standard, Pro and Team. It marks an account without an active subscription,
 * so the Admin UI must label it the same way the app does: "Chưa kích hoạt".
 */
export type LegacyAdminPlan = "free" | "lite" | "medium" | "pro" | "max";
export type AdminPlanLabel = "Chưa kích hoạt" | "Lite" | "Standard" | "Pro" | "Team";

export const ADMIN_PLAN_LABEL: Record<LegacyAdminPlan, AdminPlanLabel> = {
  free: "Chưa kích hoạt",
  lite: "Lite",
  medium: "Standard",
  pro: "Pro",
  max: "Team",
};

export function adminPlanLabel(plan: string): AdminPlanLabel {
  return ADMIN_PLAN_LABEL[plan as LegacyAdminPlan] ?? "Chưa kích hoạt";
}
