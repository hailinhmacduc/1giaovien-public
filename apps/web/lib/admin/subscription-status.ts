import type { AdminSubscriptionStatus } from "./admin-account-service.js";

/**
 * `expires_at` is authoritative, not the stored `status`. Access checks in
 * lib/licensing/account-entitlement already treat a passed expiry as expired
 * while the row still says "active", so the Admin UI has to read subscriptions
 * the same way — otherwise it shows a green "Đang hoạt động" for an account the
 * app has already locked out.
 */
export function resolveSubscriptionStatus(
  status: AdminSubscriptionStatus,
  expiresAt: string | null,
  now: number = Date.now(),
): AdminSubscriptionStatus {
  if (status !== "active") return status;
  const expiry = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  return !Number.isNaN(expiry) && expiry <= now ? "expired" : "active";
}

export const SUBSCRIPTION_STATUS_LABEL: Record<AdminSubscriptionStatus, string> = {
  active: "Đang hiệu lực",
  paused: "Tạm dừng",
  expired: "Đã hết hạn",
};

/** Short badge copy for the account list, where the plan name sits next to it. */
export const SUBSCRIPTION_ALERT_LABEL: Record<Exclude<AdminSubscriptionStatus, "active">, string> = {
  paused: "Gói tạm dừng",
  expired: "Gói đã hết hạn",
};
