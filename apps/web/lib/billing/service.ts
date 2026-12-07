import "server-only";

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  calculatePromoDiscount,
  getBillingPeriodEnd,
  getEntitlementMode,
  getPlanChangeTiming,
  isPromoEligible,
  isValidApiCycle,
  isValidPlanKey,
  normalizePromoCode,
  type ApiBillingCycle,
  type PromoRule,
} from "./domain.js";
import {
  getAnnualSaving,
  getPlan,
  isPlanSalesPaused,
  PRICING_CATALOG,
  type AccessMode,
  type PlanKey,
} from "./catalog.js";
import { BillingError, toBillingError } from "./errors.js";
import { withBillingTransaction } from "./postgres.js";
import { createServiceSupabase } from "../supabase/service.js";
import { getAccountEntitlement } from "../licensing/account-entitlement.js";
import {
  buildSepayCheckout,
  createSepayInvoiceReference,
  isSepayConfigured,
  parseSepayNotification,
  type SepayPaymentNotification,
} from "./sepay.js";

export interface BillingQuoteInput {
  planKey: PlanKey;
  billingCycle: ApiBillingCycle;
  promoCode?: string | null;
}

export interface BillingQuote {
  currency: "VND";
  plan_key: PlanKey;
  billing_cycle: ApiBillingCycle;
  base_amount: number;
  discount_amount: number;
  tax_amount: number;
  final_amount: number;
  promo: { code: string; valid: true } | null;
  referral: { code: string; valid: true } | null;
  plan_id: string;
  price_id: string;
}

type PlanRow = { id: string; key: string; name_vi: string; seat_limit: number };
type PriceRow = { id: string; plan_id: string; billing_cycle: string; currency: string; amount: number };
type PromoRow = {
  id: string;
  code: string;
  status: string;
  discount_type: string;
  discount_value: number;
  max_discount_amount: number | null;
  valid_from: string | null;
  valid_until: string | null;
  max_redemptions: number | null;
  per_user_limit: number | null;
  eligible_plan_keys: string[] | null;
  eligible_cycles: string[] | null;
  minimum_amount: number;
  first_purchase_only: boolean;
};
type ReferralRow = { id: string; code: string; referrer_user_id: string; status: string };

function ensureSchema(error: unknown): never {
  throw new BillingError("BILLING_SCHEMA_UNAVAILABLE", "Billing chưa được cấu hình trên máy chủ.", error);
}

async function loadPlanAndPrice(db: SupabaseClient, planKey: PlanKey, billingCycle: ApiBillingCycle): Promise<{ plan: PlanRow; price: PriceRow }> {
  const planResult = await db.from("billing_plans").select("id, key, name_vi, seat_limit").eq("key", planKey).eq("is_active", true).maybeSingle();
  if (planResult.error) {
    if (planResult.error.code === "42P01" || /billing_plans/iu.test(planResult.error.message)) ensureSchema(planResult.error);
    throw planResult.error;
  }
  if (!planResult.data) throw new BillingError("UNKNOWN_PLAN", "Gói cước không tồn tại hoặc đã ngừng bán.");

  const priceResult = await db.from("billing_prices").select("id, plan_id, billing_cycle, currency, amount").eq("plan_id", planResult.data.id).eq("billing_cycle", billingCycle).eq("currency", "VND").eq("is_active", true).maybeSingle();
  if (priceResult.error) {
    if (priceResult.error.code === "42P01" || /billing_prices/iu.test(priceResult.error.message)) ensureSchema(priceResult.error);
    throw priceResult.error;
  }
  if (!priceResult.data) throw new BillingError("UNKNOWN_PLAN", "Chu kỳ thanh toán này hiện chưa khả dụng.");
  return { plan: planResult.data as PlanRow, price: priceResult.data as PriceRow };
}

function promoRule(row: PromoRow): PromoRule {
  return {
    code: row.code,
    status: row.status === "ACTIVE" ? "ACTIVE" : "DISABLED",
    discountType: row.discount_type === "FIXED" ? "FIXED" : "PERCENT",
    discountValue: Number(row.discount_value),
    maxDiscountAmount: row.max_discount_amount === null ? null : Number(row.max_discount_amount),
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    maxRedemptions: row.max_redemptions === null ? null : Number(row.max_redemptions),
    perUserLimit: row.per_user_limit === null ? null : Number(row.per_user_limit),
    eligiblePlans: row.eligible_plan_keys as PlanKey[] | null,
    eligibleCycles: row.eligible_cycles as ApiBillingCycle[] | null,
    minimumAmount: Number(row.minimum_amount),
    firstPurchaseOnly: row.first_purchase_only,
  };
}

async function loadPromoOrReferral(db: SupabaseClient, normalizedCode: string, userId: string | null | undefined): Promise<{ kind: "PROMO"; row: PromoRow } | { kind: "REFERRAL"; row: ReferralRow }> {
  const result = await db.from("promo_codes").select("id, code, status, discount_type, discount_value, max_discount_amount, valid_from, valid_until, max_redemptions, per_user_limit, eligible_plan_keys, eligible_cycles, minimum_amount, first_purchase_only").eq("code", normalizedCode).maybeSingle();
  if (result.error) {
    if (result.error.code === "42P01" || /promo_codes/iu.test(result.error.message)) ensureSchema(result.error);
    throw result.error;
  }
  if (result.data) return { kind: "PROMO", row: result.data as PromoRow };

  const referral = await db.from("billing_referral_codes").select("id, code, referrer_user_id, status").eq("code", normalizedCode).eq("status", "ACTIVE").maybeSingle();
  if (referral.error) {
    // The referral migration is additive. Until it reaches a deployment,
    // an unknown code remains an ordinary invalid promo rather than taking
    // down the existing pricing quote flow.
    if (referral.error.code === "42P01" || /billing_referral_codes/iu.test(referral.error.message)) {
      throw new BillingError("PROMO_INVALID", "Mã khuyến mãi không tồn tại.");
    }
    throw referral.error;
  }
  if (!referral.data) throw new BillingError("PROMO_INVALID", "Mã khuyến mãi không tồn tại.");
  const row = referral.data as ReferralRow;
  if (!userId || row.referrer_user_id === userId) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Mã mời chỉ áp dụng cho tài khoản mới khác người giới thiệu.");
  if (await hasPaidOrder(db, userId)) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Mã mời chỉ áp dụng cho giao dịch đầu tiên.");
  // A referred account may redeem exactly one referral, regardless of which
  // referrer supplied the code.  Do not scope this lookup to the submitted
  // code: that would let a second referrer pass the quote before payment.
  const reward = await db.from("billing_referral_rewards").select("id").eq("referred_user_id", userId).maybeSingle();
  if (reward.error) {
    if (reward.error.code === "42P01" || /billing_referral_rewards/iu.test(reward.error.message)) ensureSchema(reward.error);
    throw reward.error;
  }
  if (reward.data) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Tài khoản này đã sử dụng mã mời.");
  return { kind: "REFERRAL", row };
}

async function countUserRedemptions(db: SupabaseClient, promoCodeId: string, userId: string): Promise<number> {
  const result = await db.from("promo_redemptions").select("id", { count: "exact", head: true }).eq("promo_code_id", promoCodeId).eq("user_id", userId);
  if (result.error) throw result.error;
  return result.count ?? 0;
}

async function hasPaidOrder(db: SupabaseClient, userId: string): Promise<boolean> {
  const result = await db.from("billing_orders").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("status", "PAID");
  if (result.error) throw result.error;
  return (result.count ?? 0) > 0;
}

function promoEligibilityCode(reason: string): BillingError["code"] {
  const known = new Set<BillingError["code"]>([
    "PROMO_DISABLED", "PROMO_EXPIRED", "PROMO_NOT_STARTED", "PROMO_INELIGIBLE_PLAN", "PROMO_INELIGIBLE_CYCLE", "PROMO_MINIMUM_NOT_MET",
  ]);
  return known.has(reason as BillingError["code"]) ? reason as BillingError["code"] : "PROMO_INVALID";
}

/** Server-authoritative quote. The client may submit only plan/cycle/code. */
export async function quoteBilling(db: SupabaseClient, input: BillingQuoteInput, userId?: string | null, now = new Date()): Promise<BillingQuote> {
  if (!isValidPlanKey(input.planKey) || !isValidApiCycle(input.billingCycle)) throw new BillingError("INVALID_INPUT", "Gói cước hoặc chu kỳ thanh toán không hợp lệ.");
  if (isPlanSalesPaused(input.planKey)) throw new BillingError("PLAN_SALES_PAUSED", `Gói ${getPlan(input.planKey).name} đang tạm ngưng bán trong đợt ưu đãi. Vui lòng chọn gói Pro hoặc Team.`);
  const { plan, price } = await loadPlanAndPrice(db, input.planKey, input.billingCycle);
  const baseAmount = Number(price.amount);
  let discountAmount = 0;
  let promo: BillingQuote["promo"] = null;
  let referral: BillingQuote["referral"] = null;
  const normalizedCode = input.promoCode ? normalizePromoCode(input.promoCode) : null;
  if (input.promoCode && !normalizedCode) throw new BillingError("PROMO_INVALID", "Mã khuyến mãi không hợp lệ.");
  if (normalizedCode) {
    const promotion = await loadPromoOrReferral(db, normalizedCode, userId);
    if (promotion.kind === "REFERRAL") {
      referral = { code: normalizedCode, valid: true };
    } else {
      const rule = promoRule(promotion.row);
      const eligibility = isPromoEligible(rule, baseAmount, input.planKey, input.billingCycle, now);
      if (!eligibility.ok) throw new BillingError(promoEligibilityCode(eligibility.reason), "Mã khuyến mãi không áp dụng cho lựa chọn này.");
      if (rule.firstPurchaseOnly) {
        if (!userId || await hasPaidOrder(db, userId)) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Mã này chỉ áp dụng cho giao dịch đầu tiên.");
      }
      if (userId && rule.perUserLimit !== null && await countUserRedemptions(db, promotion.row.id, userId) >= rule.perUserLimit) {
        throw new BillingError("PROMO_USER_LIMIT", "Bạn đã dùng hết lượt của mã khuyến mãi này.");
      }
      const calculated = calculatePromoDiscount(baseAmount, rule, now);
      discountAmount = calculated.discountAmount;
      promo = { code: normalizedCode, valid: true };
    }
  }
  return {
    currency: "VND",
    plan_key: input.planKey,
    billing_cycle: input.billingCycle,
    base_amount: baseAmount,
    discount_amount: discountAmount,
    tax_amount: 0,
    final_amount: Math.max(0, baseAmount - discountAmount),
    promo,
    referral,
    plan_id: String(plan.id),
    price_id: String(price.id),
  };
}

export function publicCatalog() {
  return {
    currency: "VND" as const,
    recommended_plan: "PRO" as const,
    annual_discount_reference: 0.2,
    plans: PRICING_CATALOG.map((plan) => ({
      key: plan.key,
      name: plan.name,
      description: plan.description,
      monthly_price: plan.monthlyPrice,
      annual_price: plan.annualPrice,
      annual_saving: getAnnualSaving(plan),
      seat_limit: plan.seatLimit,
      advanced_access: plan.advancedAccess,
      team_tools: plan.teamTools,
      features: plan.features,
      sales_paused: plan.salesPaused === true,
    })),
  };
}

/** Returns the stable per-account referral code, creating it on first login. */
const referralCodeCreations = new Map<string, Promise<string | null>>();
const REFERRAL_VISIBILITY_DELAYS_MS = [0, 5, 15, 30] as const;

function isMissingReferralTable(error: { code?: string; message?: string } | null): boolean {
  if (error?.code === "42P01") return true;
  const message = error?.message ?? "";
  return (error?.code === "PGRST205" && /billing_referral_codes/iu.test(message))
    || /relation\s+["']?(?:public\.)?billing_referral_codes["']?\s+does not exist/iu.test(message)
    || /could not find the table\s+["']?(?:public\.)?billing_referral_codes/iu.test(message);
}

async function readReferralCode(db: SupabaseClient, userId: string): Promise<{ code: string | null; tableMissing: boolean }> {
  const result = await db.from("billing_referral_codes").select("code").eq("referrer_user_id", userId).maybeSingle();
  if (result.error) {
    if (isMissingReferralTable(result.error)) return { code: null, tableMissing: true };
    throw result.error;
  }
  return { code: result.data?.code ? String(result.data.code) : null, tableMissing: false };
}

async function readReferralCodeAfterConflict(db: SupabaseClient, userId: string): Promise<{ code: string | null; tableMissing: boolean }> {
  for (const delayMs of REFERRAL_VISIBILITY_DELAYS_MS) {
    if (delayMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    const result = await readReferralCode(db, userId);
    if (result.code || result.tableMissing) return result;
  }
  return { code: null, tableMissing: false };
}

async function createReferralCode(db: SupabaseClient, userId: string): Promise<string | null> {
  const existing = await readReferralCode(db, userId);
  if (existing.tableMissing) {
    // Keep the app shell usable while an older deployment is waiting for the
    // additive referral migration. The code is simply unavailable until then.
    return null;
  }
  if (existing.code) return existing.code;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = `1GV-${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
    // `ignoreDuplicates` maps this target to ON CONFLICT (referrer_user_id)
    // DO NOTHING. It is important that the generated candidate is never used
    // to update an account that already owns a stable code.
    const created = await db
      .from("billing_referral_codes")
      .upsert(
        { referrer_user_id: userId, code },
        { onConflict: "referrer_user_id", ignoreDuplicates: true },
      )
      .select("code")
      .maybeSingle();
    if (!created.error && created.data?.code) return String(created.data.code);
    if (created.error) {
      if (isMissingReferralTable(created.error)) return null;
      // The referrer conflict is handled by the explicit conflict target, so
      // a remaining unique violation is a generated-code collision.
      if (created.error.code === "23505") continue;
      throw created.error;
    }

    // A conflict-safe no-op returns no row. Read the winning immutable code
    // with a short bounded visibility window for concurrent web replicas.
    const raced = await readReferralCodeAfterConflict(db, userId);
    if (raced.tableMissing) return null;
    if (raced.code) return raced.code;
  }
  throw new BillingError("BILLING_SCHEMA_UNAVAILABLE", "Không thể tạo mã mời lúc này.");
}

export async function getOrCreateReferralCode(db: SupabaseClient, userId: string): Promise<string | null> {
  const inFlight = referralCodeCreations.get(userId);
  if (inFlight) return inFlight;

  const creation = createReferralCode(db, userId);
  referralCodeCreations.set(userId, creation);
  try {
    return await creation;
  } finally {
    if (referralCodeCreations.get(userId) === creation) referralCodeCreations.delete(userId);
  }
}

/**
 * Referral codes are optional shell decoration. A transient referral failure
 * must never prevent an authenticated teacher from reaching lesson features.
 */
export async function getReferralCodeForAppShell(db: SupabaseClient, userId: string): Promise<string | null> {
  try {
    return await getOrCreateReferralCode(db, userId);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "UNKNOWN";
    console.error("App shell referral code unavailable", { code });
    return null;
  }
}

export interface CheckoutInput extends BillingQuoteInput {
  idempotencyKey: string;
}

export interface BillingOrderResult {
  orderId: string;
  status: string;
  provider: string | null;
  providerOrderReference: string | null;
  checkoutUrl: string | null;
  checkout: { url: string; fields: Record<string, string> } | null;
  quote: BillingQuote;
  expiresAt: string;
}

function mapOrder(row: Record<string, unknown>, quote: BillingQuote): BillingOrderResult {
  return {
    orderId: String(row.id),
    status: String(row.status),
    provider: row.provider ? String(row.provider) : null,
    providerOrderReference: row.provider_order_reference ? String(row.provider_order_reference) : null,
    checkoutUrl: row.provider_checkout_id ? String(row.provider_checkout_id) : null,
    checkout: null,
    quote,
    expiresAt: String(row.expires_at),
  };
}

/** Creates a pending order transactionally and reserves a limited promo. */
export async function createBillingOrder(db: SupabaseClient, userId: string, input: CheckoutInput): Promise<BillingOrderResult> {
  const idempotencyKey = input.idempotencyKey.trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) throw new BillingError("INVALID_INPUT", "Idempotency-Key không hợp lệ.");
  const existing = await db.from("billing_orders").select("id, status, provider, provider_order_reference, provider_checkout_id, expires_at, target_plan_id, target_price_id, billing_cycle, currency, base_amount, discount_amount, tax_amount, final_amount, promo_code_id, referral_code_id").eq("user_id", userId).eq("idempotency_key", idempotencyKey).maybeSingle();
  if (existing.error) {
    if (existing.error.code === "42P01" || /billing_orders/iu.test(existing.error.message)) ensureSchema(existing.error);
    throw existing.error;
  }
  if (existing.data) {
    const row = existing.data as Record<string, unknown>;
    const [storedPlan, storedPromo, storedReferral] = await Promise.all([
      db.from("billing_plans").select("key").eq("id", String(row.target_plan_id)).maybeSingle(),
      row.promo_code_id ? db.from("promo_codes").select("code").eq("id", String(row.promo_code_id)).maybeSingle() : Promise.resolve({ data: null, error: null }),
      row.referral_code_id ? db.from("billing_referral_codes").select("code").eq("id", String(row.referral_code_id)).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
    if (storedPlan.error) throw storedPlan.error;
    if (storedPromo.error) throw storedPromo.error;
    if (storedReferral.error) throw storedReferral.error;
    const storedKey = storedPlan.data?.key;
    if (!isValidPlanKey(storedKey)) throw new BillingError("UNKNOWN_PLAN", "Gói cước của đơn thanh toán không còn khả dụng.");
    const quote: BillingQuote = { currency: "VND", plan_key: storedKey, billing_cycle: String(row.billing_cycle) as ApiBillingCycle, base_amount: Number(row.base_amount), discount_amount: Number(row.discount_amount), tax_amount: Number(row.tax_amount), final_amount: Number(row.final_amount), promo: storedPromo.data?.code ? { code: String(storedPromo.data.code), valid: true } : null, referral: storedReferral.data?.code ? { code: String(storedReferral.data.code), valid: true } : null, plan_id: String(row.target_plan_id), price_id: String(row.target_price_id) };
    const checkout = row.provider === "sepay" && row.provider_order_reference
      ? buildSepayCheckout({ orderId: String(row.id), invoiceNumber: String(row.provider_order_reference), amount: quote.final_amount, planName: getPlan(storedKey).name, billingCycle: quote.billing_cycle, customerId: userId })
      : null;
    return { ...mapOrder(row, quote), checkoutUrl: checkout?.url ?? mapOrder(row, quote).checkoutUrl, checkout };
  }
  const quote = await quoteBilling(db, input, userId);
  const requestedProvider = process.env.BILLING_PROVIDER?.trim().toLowerCase() || null;
  const checkoutBase = process.env.BILLING_CHECKOUT_BASE_URL?.trim() || null;
  if (requestedProvider === "sepay" && !isSepayConfigured()) {
    throw new BillingError("BILLING_PROVIDER_NOT_CONFIGURED", "Cổng SePay chưa được cấu hình đầy đủ trên máy chủ.");
  }
  const provider = requestedProvider || (isSepayConfigured() ? "sepay" : null);
  if (!provider || (provider !== "sepay" && !checkoutBase)) {
    throw new BillingError("BILLING_PROVIDER_NOT_CONFIGURED", "Thanh toán chưa được cấu hình trên máy chủ. Vui lòng thử lại sau.");
  }
  const providerReference = provider === "sepay"
    ? createSepayInvoiceReference()
    : `1GV-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const row = await withBillingTransaction(async (client) => {
    // Match the reward trigger's lock order so concurrent first purchases for
    // different referral codes serialize on the referred account.
    const account = await client.query<{ id: string }>("select id from auth.users where id = $1 for update", [userId]);
    if (!account.rows[0]) throw new BillingError("UNAUTHORIZED", "Tài khoản không tồn tại.");
    const membership = await client.query<{ organization_id: string; role: string }>("select organization_id, role::text from public.organization_members where user_id = $1 order by (role = 'owner') desc, created_at asc limit 1", [userId]);
    if (!membership.rows[0]) throw new BillingError("UNAUTHORIZED", "Tài khoản chưa có không gian làm việc.");
    if (membership.rows[0].role !== "owner") throw new BillingError("UNAUTHORIZED", "Chỉ chủ sở hữu không gian mới có thể mua hoặc đổi gói.");
    const scheduled = await client.query<{ scheduled_order_id: string | null }>("select scheduled_order_id from public.subscriptions where team_id = $1 for update", [membership.rows[0].organization_id]);
    if (scheduled.rows[0]?.scheduled_order_id) throw new BillingError("PLAN_CHANGE_PENDING", "Bạn đã thanh toán một gói sẽ áp dụng ở kỳ kế tiếp. Vui lòng chờ gói đó bắt đầu trước khi mua thêm.");
    if (quote.plan_key === "TEAM") {
      const seatCount = await client.query<{ count: string }>("select count(*)::text as count from public.organization_members where organization_id = $1", [membership.rows[0].organization_id]);
      if (Number(seatCount.rows[0]?.count ?? 0) > 3) throw new BillingError("TEAM_SEAT_LIMIT", "Không thể kích hoạt Team khi nhóm đã vượt quá 3 giáo viên.");
    }
    const inserted = await client.query<Record<string, unknown>>(
      `insert into public.billing_orders (user_id, team_id, target_plan_id, target_price_id, billing_cycle, currency, base_amount, promo_code_id, referral_code_id, discount_amount, tax_amount, final_amount, status, idempotency_key, provider, provider_order_reference, expires_at)
       values ($1, $2, $3, $4, $5, 'VND', $6, (select id from public.promo_codes where code = $7), (select id from public.billing_referral_codes where code = $8 and status = 'ACTIVE'), $9, $10, $11, 'PENDING', $12, $13, $14, $15)
       returning id, status, provider, provider_order_reference, expires_at, target_plan_id, target_price_id, billing_cycle, currency, base_amount, discount_amount, tax_amount, final_amount`,
      [userId, membership.rows[0].organization_id, quote.plan_id, quote.price_id, quote.billing_cycle, quote.base_amount, quote.promo?.code ?? null, quote.referral?.code ?? null, quote.discount_amount, quote.tax_amount, quote.final_amount, idempotencyKey, provider, providerReference, expiresAt],
    );
    const order = inserted.rows[0];
    if (!order) throw new BillingError("BILLING_SCHEMA_UNAVAILABLE", "Không thể tạo đơn thanh toán.");
    if (quote.promo) {
      const promoIdResult = await client.query<{ id: string }>("select id from public.promo_codes where code = $1", [quote.promo.code]);
      const promoId = promoIdResult.rows[0]?.id;
      if (!promoId) throw new BillingError("PROMO_INVALID", "Mã khuyến mãi không tồn tại.");
      await client.query("select public.billing_reserve_promo($1, $2, $3, $4)", [promoId, order.id, userId, expiresAt]);
    }
    if (quote.referral) {
      const referral = await client.query<{ id: string; referrer_user_id: string }>("select id, referrer_user_id from public.billing_referral_codes where code = $1 and status = 'ACTIVE' for update", [quote.referral.code]);
      if (!referral.rows[0] || referral.rows[0].referrer_user_id === userId) throw new BillingError("PROMO_INVALID", "Mã mời không hợp lệ.");
      const priorReward = await client.query("select 1 from public.billing_referral_rewards where referred_user_id = $1 for update", [userId]);
      if (priorReward.rowCount) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Tài khoản này đã sử dụng mã mời.");
      const priorPaid = await client.query("select 1 from public.billing_orders where user_id = $1 and status = 'PAID' limit 1", [userId]);
      if (priorPaid.rowCount) throw new BillingError("PROMO_FIRST_PURCHASE_ONLY", "Mã mời chỉ áp dụng cho giao dịch đầu tiên.");
    }
    return order;
  });
  const sepayCheckout = provider === "sepay"
    ? buildSepayCheckout({
      orderId: String(row.id),
      invoiceNumber: providerReference,
      amount: quote.final_amount,
      planName: getPlan(quote.plan_key).name,
      billingCycle: quote.billing_cycle,
      customerId: userId,
    })
    : null;
  const checkoutUrl = sepayCheckout?.url
    ?? (checkoutBase ? `${checkoutBase.replace(/\/$/u, "")}?order_id=${encodeURIComponent(String(row.id))}` : null);
  return { ...mapOrder(row, quote), checkoutUrl, checkout: sepayCheckout, provider: provider ?? null };
}

export interface BillingSubscriptionSummary {
  id: string;
  plan: PlanKey;
  status: string;
  billingCycle: ApiBillingCycle;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  isOwner: boolean;
  scheduledPlan: PlanKey | null;
  scheduledChangeAt: string | null;
  scheduledOrderId: string | null;
  quotas: Array<{ meterKey: string; limit: number; used: number; remaining: number; resetAt: string | null; scope: string }>;
  entitlements: Record<string, AccessMode>;
}

type SubscriptionRow = {
  id: string;
  owner_user_id: string;
  team_id: string;
  plan_id: string;
  billing_cycle: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  scheduled_plan_id: string | null;
  scheduled_change_at: string | null;
  scheduled_order_id: string | null;
};

async function activeSubscription(db: SupabaseClient, userId: string): Promise<SubscriptionRow | null> {
  const now = new Date().toISOString();
  const own = await db.from("subscriptions").select("id, owner_user_id, team_id, plan_id, billing_cycle, status, current_period_start, current_period_end, cancel_at_period_end, scheduled_plan_id, scheduled_change_at, scheduled_order_id").eq("owner_user_id", userId).in("status", ["ACTIVE", "PAST_DUE"]).lte("current_period_start", now).gt("current_period_end", now).order("current_period_end", { ascending: false }).limit(1).maybeSingle();
  if (own.error) {
    if (own.error.code === "42P01" || /subscriptions/iu.test(own.error.message)) ensureSchema(own.error);
    throw own.error;
  }
  if (own.data) return own.data as SubscriptionRow;
  const memberships = await db.from("organization_members").select("organization_id").eq("user_id", userId);
  if (memberships.error) throw memberships.error;
  for (const membership of memberships.data ?? []) {
    const result = await db.from("subscriptions").select("id, owner_user_id, team_id, plan_id, billing_cycle, status, current_period_start, current_period_end, cancel_at_period_end, scheduled_plan_id, scheduled_change_at, scheduled_order_id").eq("team_id", membership.organization_id).in("status", ["ACTIVE", "PAST_DUE"]).lte("current_period_start", now).gt("current_period_end", now).order("current_period_end", { ascending: false }).limit(1).maybeSingle();
    if (result.error) throw result.error;
    if (result.data) {
      const candidate = result.data as SubscriptionRow;
      // Individual subscriptions belong to their owner only. Membership
      // inheritance is reserved for the Team plan's shared workspace.
      if (await planKeyById(db, candidate.plan_id) === "TEAM") return candidate;
    }
  }
  return null;
}

async function planKeyById(db: SupabaseClient, planId: string): Promise<PlanKey> {
  const result = await db.from("billing_plans").select("key").eq("id", planId).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data || !isValidPlanKey(result.data.key)) throw new BillingError("UNKNOWN_PLAN", "Gói cước không còn khả dụng.");
  return result.data.key;
}

/**
 * The plan a user is currently entitled to, or null when no subscription is
 * active. Cheaper than getBillingMe when only the plan key matters.
 */
export async function getActivePlanKey(db: SupabaseClient, userId: string): Promise<PlanKey | null> {
  const subscription = await activeSubscription(db, userId);
  return subscription ? planKeyById(db, subscription.plan_id) : null;
}

/** Server-side entitlement guard. Call before any AI/provider work. */
export async function assertEntitlement(
  db: SupabaseClient,
  params: { userId: string; featureKey: string; requiredMode?: AccessMode },
): Promise<{ subscription: BillingSubscriptionSummary; mode: AccessMode }> {
  const summary = await getBillingMe(db, params.userId);
  if (!summary) throw new BillingError("SUBSCRIPTION_REQUIRED", "Tài khoản cần có gói đang hoạt động.");
  const mode = summary.entitlements[params.featureKey] ?? "DISABLED";
  const required = params.requiredMode ?? "ENABLED";
  if (mode === "DISABLED") throw new BillingError("ENTITLEMENT_DISABLED", "Tính năng này chưa có trong gói hiện tại.", { featureKey: params.featureKey, plan: summary.plan });
  if (required === "ENABLED" && mode !== "ENABLED") throw new BillingError("ENTITLEMENT_DEMO_ONLY", "Tính năng này chỉ đang ở chế độ demo. Hãy nâng cấp Pro để mở khóa.", { featureKey: params.featureKey, plan: summary.plan });
  return { subscription: summary, mode };
}

/** Atomic quota consumption is delegated to the database RPC. */
export async function consumeQuota(
  db: SupabaseClient,
  params: { subscriptionId: string; userId: string; meterKey: "lesson_plan_ai" | "slide_ai"; units?: number; idempotencyKey: string; resourceId?: string | null },
): Promise<{ ok: boolean; duplicate: boolean; consumed: number; remaining: number; limit?: number; reset_at?: string }> {
  const result = await db.rpc("billing_consume_quota", {
    p_subscription_id: params.subscriptionId,
    p_user_id: params.userId,
    p_meter_key: params.meterKey,
    p_units: params.units ?? 1,
    p_idempotency_key: params.idempotencyKey,
    p_resource_id: params.resourceId ?? null,
  });
  if (result.error) throw toBillingError({ code: result.error.message, message: result.error.message, details: result.error.details }, "BILLING_SCHEMA_UNAVAILABLE");
  return (result.data ?? {}) as { ok: boolean; duplicate: boolean; consumed: number; remaining: number; limit?: number; reset_at?: string };
}

export async function refundQuota(
  db: SupabaseClient,
  params: { subscriptionId: string; userId: string; meterKey: "lesson_plan_ai" | "slide_ai"; units?: number; idempotencyKey: string; resourceId?: string | null },
): Promise<Record<string, unknown>> {
  const result = await db.rpc("billing_refund_quota", {
    p_subscription_id: params.subscriptionId,
    p_user_id: params.userId,
    p_meter_key: params.meterKey,
    p_units: params.units ?? 1,
    p_idempotency_key: params.idempotencyKey,
    p_resource_id: params.resourceId ?? null,
  });
  if (result.error) throw toBillingError({ code: result.error.message, message: result.error.message, details: result.error.details }, "BILLING_SCHEMA_UNAVAILABLE");
  return (result.data ?? {}) as Record<string, unknown>;
}

export async function getBillingMe(db: SupabaseClient, userId: string): Promise<BillingSubscriptionSummary | null> {
  const subscription = await activeSubscription(db, userId);
  if (!subscription) return null;
  const plan = await planKeyById(db, subscription.plan_id);
  const now = new Date().toISOString();
  const [entitlementRows, periodResult] = await Promise.all([
    db.from("plan_entitlements").select("feature_key, access_mode").eq("plan_id", subscription.plan_id),
    db.from("subscription_periods").select("id, period_end").eq("subscription_id", subscription.id).eq("status", "ACTIVE").lte("period_start", now).gt("period_end", now).order("period_start", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (entitlementRows.error) throw entitlementRows.error;
  if (periodResult.error) throw periodResult.error;
  const quotas = periodResult.data
    ? await db.from("quota_buckets").select("meter_key, limit_units, used_units, scope").eq("subscription_period_id", periodResult.data.id)
    : { data: [], error: null };
  if (quotas.error) throw quotas.error;
  const planById = subscription.scheduled_plan_id ? await planKeyById(db, subscription.scheduled_plan_id) : null;
  const baseEntitlements = Object.fromEntries((entitlementRows.data ?? []).map((row) => [String(row.feature_key), String(row.access_mode) as AccessMode]));
  const baseSummary: BillingSubscriptionSummary = {
    id: subscription.id,
    plan,
    status: subscription.status,
    billingCycle: subscription.billing_cycle as ApiBillingCycle,
    currentPeriodStart: subscription.current_period_start,
    currentPeriodEnd: subscription.current_period_end,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    isOwner: subscription.owner_user_id === userId,
    scheduledPlan: planById,
    scheduledChangeAt: subscription.scheduled_change_at,
    scheduledOrderId: subscription.scheduled_order_id,
    quotas: (quotas.data ?? []).map((row) => ({ meterKey: String(row.meter_key), limit: Number(row.limit_units), used: Number(row.used_units), remaining: Math.max(0, Number(row.limit_units) - Number(row.used_units)), resetAt: periodResult.data?.period_end ?? subscription.current_period_end, scope: String(row.scope) })),
    entitlements: baseEntitlements,
  };
  // A reusable promotion is an overlay: it may expose a stronger plan's
  // feature modes while the paid subscription row and quota ledger stay
  // untouched. Missing promotion migrations are tolerated during rollout.
  try {
    // Resolve the overlay through the service-role entitlement path. The
    // browser/session client intentionally has no read grant on promotion rows.
    const effective = await getAccountEntitlement(userId);
    const effectivePlan = effective.plan === "max" ? "TEAM" : effective.plan === "pro" ? "PRO" : effective.plan === "medium" ? "STANDARD" : effective.plan === "lite" ? "LITE" : null;
    const rank: Record<PlanKey, number> = { LITE: 1, STANDARD: 2, PRO: 3, TEAM: 4 };
    if (effectivePlan && rank[effectivePlan] > rank[baseSummary.plan]) {
      baseSummary.plan = effectivePlan;
      baseSummary.entitlements = Object.fromEntries(Object.keys(baseEntitlements).map((key) => [key, getEntitlementMode(effectivePlan, key)]));
    }
  } catch (error) {
    const candidate = error as { code?: string; message?: string };
    if (!(candidate.code === "42P01" || candidate.code === "PGRST205" || /account_promotion_grants/iu.test(candidate.message ?? ""))) throw error;
  }
  return baseSummary;
}

export async function getOrderStatus(db: SupabaseClient, userId: string, orderId: string): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(orderId)) throw new BillingError("INVALID_INPUT", "Mã đơn thanh toán không hợp lệ.");
  const result = await db.from("billing_orders").select("id, status, currency, base_amount, discount_amount, tax_amount, final_amount, billing_cycle, expires_at, paid_at, activation_at, provider_order_reference, target_plan_id").eq("id", orderId).eq("user_id", userId).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new BillingError("ORDER_NOT_FOUND", "Không tìm thấy đơn thanh toán.");
  return result.data as Record<string, unknown>;
}

export async function verifyAndActivatePayment(input: {
  provider: string;
  providerEventId: string;
  providerTransactionId?: string | null;
  orderId: string;
  eventType: string;
  amount: number;
  currency: string;
  payload: unknown;
  paidAt?: string | null;
}): Promise<Record<string, unknown>> {
  if (!input.provider.trim() || !input.providerEventId.trim() || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.orderId) || !input.eventType.trim() || input.currency.toUpperCase() !== "VND" || !Number.isSafeInteger(input.amount) || input.amount < 0) {
    throw new BillingError("INVALID_INPUT", "Sự kiện thanh toán không hợp lệ.");
  }
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.valueOf())) throw new BillingError("INVALID_INPUT", "Thời điểm thanh toán không hợp lệ.");
  const service = createServiceSupabase();
  const result = await service.rpc("billing_activate_order", {
    p_billing_order_id: input.orderId,
    p_provider: input.provider,
    p_provider_event_id: input.providerEventId,
    p_provider_transaction_id: input.providerTransactionId ?? null,
    p_event_type: input.eventType,
    p_amount: input.amount,
    p_currency: input.currency.toUpperCase(),
    p_payload: input.payload,
    p_paid_at: paidAt.toISOString(),
  });
  if (result.error) throw toBillingError({ code: result.error.message, message: result.error.message, details: result.error.details });
  const response = (result.data ?? {}) as Record<string, unknown>;
  if (response.error === "PAYMENT_AMOUNT_MISMATCH") throw new BillingError("PAYMENT_AMOUNT_MISMATCH", "Số tiền thanh toán không khớp đơn hàng.");
  if (response.error === "ORDER_NOT_FOUND") throw new BillingError("ORDER_NOT_FOUND", "Không tìm thấy đơn thanh toán.");
  if (response.error === "ORDER_EXPIRED") throw new BillingError("ORDER_EXPIRED", "Đơn thanh toán đã hết hạn.");
  if (response.error === "ORDER_NOT_PAYABLE") throw new BillingError("ORDER_NOT_PAYABLE", "Đơn thanh toán không còn ở trạng thái có thể xử lý.");
  if (response.error === "PLAN_CHANGE_PENDING") throw new BillingError("PLAN_CHANGE_PENDING", "Tài khoản đã có một gói trả trước chờ áp dụng.");
  if (response.error === "TEAM_SEAT_LIMIT") throw new BillingError("TEAM_SEAT_LIMIT", "Nhóm Team vượt quá số lượng 3 giáo viên.");
  return response;
}

/** Resolves the SePay invoice namespace to a 1giaovien order before activation. */
export async function verifyAndActivateSepayPayment(input: SepayPaymentNotification | Record<string, unknown>): Promise<Record<string, unknown>> {
  const parsed = "invoiceNumber" in input && typeof input.invoiceNumber === "string"
    ? input as SepayPaymentNotification
    : parseSepayNotification(input);
  if (!parsed) throw new BillingError("INVALID_INPUT", "Payload SePay không hợp lệ.");
  const service = createServiceSupabase();
  const order = await service.from("billing_orders").select("id").eq("provider_order_reference", parsed.invoiceNumber).maybeSingle();
  if (order.error) throw order.error;
  if (!order.data) throw new BillingError("ORDER_NOT_FOUND", "Không tìm thấy đơn 1giaovien cho hóa đơn SePay.");
  return verifyAndActivatePayment({
    provider: "sepay",
    providerEventId: parsed.providerEventId,
    providerTransactionId: parsed.providerTransactionId,
    orderId: String(order.data.id),
    eventType: parsed.eventType,
    amount: parsed.amount,
    currency: parsed.currency,
    payload: parsed.payload,
    paidAt: parsed.paidAt,
  });
}

function safeCompareHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

export async function verifyWebhookSignature(rawBody: string, signature: string | null, secret = process.env.BILLING_WEBHOOK_SECRET): Promise<boolean> {
  if (!signature || !secret) return false;
  const { createHmac } = await import("node:crypto");
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const provided = signature.replace(/^sha256=/iu, "").trim().toLowerCase();
  return safeCompareHex(expected, provided);
}

export function checkoutIdempotencyKey(value: string | null): string {
  return value?.trim() || randomUUID();
}

/**
 * Classifies a paid plan change before checkout. SePay is a one-time prepaid
 * flow, so every renewal or plan change must produce a payable order first.
 */
export async function schedulePlanChange(db: SupabaseClient, userId: string, targetPlanKey: PlanKey, targetCycle: ApiBillingCycle): Promise<Record<string, unknown>> {
  void db;
  const authoritative = createServiceSupabase();
  const summary = await getBillingMe(authoritative, userId);
  if (!summary) throw new BillingError("SUBSCRIPTION_REQUIRED", "Tài khoản chưa có gói đang hoạt động.");
  if (!summary.isOwner) throw new BillingError("UNAUTHORIZED", "Chỉ chủ sở hữu không gian mới có thể đổi gói.");
  const timing = getPlanChangeTiming(summary.plan, summary.billingCycle, targetPlanKey, targetCycle);
  return {
    requires_checkout: true,
    activation_timing: timing,
    change_at: timing === "NEXT_PERIOD" ? summary.currentPeriodEnd : null,
    current_plan: summary.plan,
    current_cycle: summary.billingCycle,
    target_plan: targetPlanKey,
    target_cycle: targetCycle,
  };
}

export async function cancelSubscription(db: SupabaseClient, userId: string): Promise<Record<string, unknown>> {
  const authoritative = createServiceSupabase();
  const summary = await getBillingMe(authoritative, userId);
  if (!summary) throw new BillingError("SUBSCRIPTION_REQUIRED", "Tài khoản chưa có gói đang hoạt động.");
  if (!summary.isOwner) throw new BillingError("UNAUTHORIZED", "Chỉ chủ sở hữu không gian mới có thể hủy gia hạn.");
  if (summary.scheduledOrderId) throw new BillingError("PLAN_CHANGE_PENDING", "Không thể hủy kỳ kế tiếp vì gói đó đã được thanh toán.");
  const result = await authoritative.from("subscriptions").update({ cancel_at_period_end: true }).eq("id", summary.id).eq("owner_user_id", userId).select("id, cancel_at_period_end, current_period_end").single();
  if (result.error) throw result.error;
  await authoritative.from("billing_audit_logs").insert({ actor_user_id: userId, subject_user_id: userId, subscription_id: summary.id, action: "CANCEL_SCHEDULED", metadata: { periodEnd: summary.currentPeriodEnd } });
  return { canceled: true, cancel_at_period_end: true, current_period_end: result.data.current_period_end };
}

export async function getTeamUsage(db: SupabaseClient, userId: string): Promise<Record<string, unknown>> {
  const summary = await getBillingMe(db, userId);
  if (!summary || summary.plan !== "TEAM") throw new BillingError("ENTITLEMENT_DISABLED", "Bảng sử dụng nhóm chỉ dành cho gói Team.");
  const subscription = await db.from("subscriptions").select("team_id").eq("id", summary.id).single();
  if (subscription.error || !subscription.data) throw subscription.error ?? new BillingError("SUBSCRIPTION_INACTIVE", "Gói Team không còn hoạt động.");
  const now = new Date().toISOString();
  const period = await db.from("subscription_periods").select("id, period_end").eq("subscription_id", summary.id).eq("status", "ACTIVE").lte("period_start", now).gt("period_end", now).order("period_start", { ascending: false }).limit(1).maybeSingle();
  if (period.error || !period.data) throw period.error ?? new BillingError("SUBSCRIPTION_INACTIVE", "Chu kỳ Team chưa được khởi tạo.");
  const members = await db.from("organization_members").select("user_id").eq("organization_id", subscription.data.team_id);
  if (members.error) throw members.error;
  const profiles = await db.from("teacher_profiles").select("user_id, full_name").in("user_id", (members.data ?? []).map((member) => String(member.user_id)));
  if (profiles.error) throw profiles.error;
  // The ledger is append-only: refunds and manual adjustments are represented
  // as signed events, so usage must be the sum of all event types rather than
  // a count of CONSUME rows only.
  const events = await db.from("quota_events").select("user_id, meter_key, units").eq("subscription_id", summary.id).eq("period_id", period.data.id);
  if (events.error) throw events.error;
  const byMember = new Map<string, Record<string, number>>();
  for (const member of members.data ?? []) byMember.set(String(member.user_id), {});
  for (const event of events.data ?? []) {
    const current = byMember.get(String(event.user_id)) ?? {};
    current[String(event.meter_key)] = (current[String(event.meter_key)] ?? 0) + Number(event.units);
    byMember.set(String(event.user_id), current);
  }
  const nameById = new Map((profiles.data ?? []).map((profile) => [String(profile.user_id), typeof profile.full_name === "string" && profile.full_name.trim() ? profile.full_name : null]));
  return { plan: summary.plan, quotas: summary.quotas, resetAt: period.data.period_end, members: [...byMember.entries()].map(([memberId, usage]) => ({ memberId, name: nameById.get(memberId), usage })) };
}
