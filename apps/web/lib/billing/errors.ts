export type BillingErrorCode =
  | "BILLING_SCHEMA_UNAVAILABLE"
  | "BILLING_PROVIDER_NOT_CONFIGURED"
  | "INVALID_INPUT"
  | "UNKNOWN_PLAN"
  | "PLAN_SALES_PAUSED"
  | "PROMO_INVALID"
  | "PROMO_DISABLED"
  | "PROMO_EXPIRED"
  | "PROMO_NOT_STARTED"
  | "PROMO_INELIGIBLE_PLAN"
  | "PROMO_INELIGIBLE_CYCLE"
  | "PROMO_MINIMUM_NOT_MET"
  | "PROMO_FIRST_PURCHASE_ONLY"
  | "PROMO_USAGE_LIMIT"
  | "PROMO_USER_LIMIT"
  | "UNAUTHORIZED"
  | "SUBSCRIPTION_INACTIVE"
  | "SUBSCRIPTION_REQUIRED"
  | "ENTITLEMENT_DISABLED"
  | "ENTITLEMENT_DEMO_ONLY"
  | "QUOTA_EXHAUSTED"
  | "QUOTA_NOT_CONFIGURED"
  | "TEAM_SEAT_LIMIT"
  | "ORDER_NOT_FOUND"
  | "ORDER_EXPIRED"
  | "ORDER_NOT_PAYABLE"
  | "PLAN_CHANGE_PENDING"
  | "PAYMENT_SIGNATURE_INVALID"
  | "PAYMENT_AMOUNT_MISMATCH"
  | "PAYMENT_CURRENCY_MISMATCH";

const HTTP_STATUS: Partial<Record<BillingErrorCode, number>> = {
  INVALID_INPUT: 400,
  UNAUTHORIZED: 401,
  SUBSCRIPTION_REQUIRED: 402,
  ENTITLEMENT_DISABLED: 403,
  ENTITLEMENT_DEMO_ONLY: 403,
  TEAM_SEAT_LIMIT: 409,
  PROMO_INVALID: 422,
  PROMO_DISABLED: 422,
  PROMO_EXPIRED: 422,
  PROMO_NOT_STARTED: 422,
  PROMO_INELIGIBLE_PLAN: 422,
  PROMO_INELIGIBLE_CYCLE: 422,
  PROMO_MINIMUM_NOT_MET: 422,
  PROMO_FIRST_PURCHASE_ONLY: 422,
  PROMO_USAGE_LIMIT: 409,
  PROMO_USER_LIMIT: 409,
  QUOTA_EXHAUSTED: 429,
  PAYMENT_SIGNATURE_INVALID: 401,
  PAYMENT_AMOUNT_MISMATCH: 422,
  PAYMENT_CURRENCY_MISMATCH: 422,
  ORDER_NOT_FOUND: 404,
  ORDER_EXPIRED: 409,
  ORDER_NOT_PAYABLE: 409,
  PLAN_CHANGE_PENDING: 409,
  PLAN_SALES_PAUSED: 409,
  BILLING_SCHEMA_UNAVAILABLE: 503,
  BILLING_PROVIDER_NOT_CONFIGURED: 503,
};

export class BillingError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(readonly code: BillingErrorCode, message?: string, details?: unknown) {
    super(message);
    this.name = "BillingError";
    this.status = HTTP_STATUS[code] ?? 500;
    this.details = details;
  }
}

export function toBillingError(error: unknown, fallbackCode: BillingErrorCode = "BILLING_SCHEMA_UNAVAILABLE"): BillingError {
  if (error instanceof BillingError) return error;
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code.toUpperCase() : "";
  const known = new Set<BillingErrorCode>([
    "BILLING_PROVIDER_NOT_CONFIGURED", "PROMO_INVALID", "PROMO_DISABLED", "PROMO_EXPIRED", "PROMO_NOT_STARTED", "PROMO_INELIGIBLE_PLAN", "PROMO_INELIGIBLE_CYCLE", "PROMO_MINIMUM_NOT_MET", "PROMO_FIRST_PURCHASE_ONLY", "PROMO_USAGE_LIMIT", "PROMO_USER_LIMIT", "SUBSCRIPTION_INACTIVE", "ENTITLEMENT_DISABLED", "ENTITLEMENT_DEMO_ONLY", "QUOTA_EXHAUSTED", "QUOTA_NOT_CONFIGURED", "TEAM_SEAT_LIMIT", "ORDER_NOT_FOUND", "ORDER_EXPIRED", "ORDER_NOT_PAYABLE", "PLAN_CHANGE_PENDING", "PAYMENT_AMOUNT_MISMATCH", "PAYMENT_CURRENCY_MISMATCH",
  ]);
  const resolved = known.has(code as BillingErrorCode) ? code as BillingErrorCode : fallbackCode;
  return new BillingError(resolved, typeof candidate?.message === "string" ? candidate.message : resolved, candidate?.details);
}

export function billingErrorResponse(error: unknown): { error: { code: BillingErrorCode; message: string; details?: unknown } } {
  const resolved = toBillingError(error);
  return { error: { code: resolved.code, message: resolved.message, ...(resolved.details === undefined ? {} : { details: resolved.details }) } };
}
