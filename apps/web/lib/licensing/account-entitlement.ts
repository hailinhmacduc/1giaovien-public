import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountSubscriptionPlan, AccountSubscriptionStatus } from "@soanday/db";
import { createServiceSupabase } from "../supabase/service.js";

export type SubscriptionPlan = AccountSubscriptionPlan;
export type SubscriptionStatus = AccountSubscriptionStatus | "missing";

export type SubscriptionSnapshot = {
  plan: SubscriptionPlan;
  status: AccountSubscriptionStatus;
  startsAt: string;
  expiresAt: string | null;
};

export type AccountEntitlement = {
  userId: string;
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  startsAt: string | null;
  expiresAt: string | null;
  hasAccess: boolean;
  isAdmin: boolean;
};

export type PromotionGrantSnapshot = {
  plan: SubscriptionPlan;
  startsAt: string;
  expiresAt: string;
};

type SubscriptionRow = {
  plan: string | null;
  status: string | null;
  starts_at: string | null;
  expires_at: string | null;
};

type PlatformRoleRow = { role: string };

type BillingSubscriptionRow = {
  id: string;
  owner_user_id: string;
  team_id: string;
  plan_id: string;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
};

type BillingPlanRow = { key: string };

type BillingResolution = {
  available: boolean;
  subscription: BillingSubscriptionRow | null;
  planKey: string | null;
};

type PromotionGrantRow = { plan: string; starts_at: string; expires_at: string };

function isMissingBillingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || /(?:subscriptions|billing_plans)/iu.test(error.message ?? "")));
}

function isMissingPromotionSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || /account_promotion_grants/iu.test(error.message ?? "")));
}

function legacyPlanForBillingPlan(planKey: string | null): SubscriptionPlan | null {
  if (planKey === "LITE") return "lite";
  if (planKey === "STANDARD") return "medium";
  if (planKey === "PRO") return "pro";
  if (planKey === "TEAM") return "max";
  return null;
}

async function resolveBillingSubscription(db: SupabaseClient, userId: string): Promise<BillingResolution> {
  const select = "id, owner_user_id, team_id, plan_id, status, current_period_start, current_period_end";
  const own = await db.from("subscriptions").select(select).eq("owner_user_id", userId).order("current_period_end", { ascending: false }).limit(1).maybeSingle();
  if (own.error) {
    if (isMissingBillingSchema(own.error)) return { available: false, subscription: null, planKey: null };
    throw own.error;
  }

  const memberships = await db.from("organization_members").select("organization_id").eq("user_id", userId);
  if (memberships.error) throw memberships.error;
  const candidates: BillingSubscriptionRow[] = [];
  if (own.data) candidates.push(own.data as BillingSubscriptionRow);
  for (const membership of memberships.data ?? []) {
    const result = await db.from("subscriptions").select(select).eq("team_id", membership.organization_id).order("current_period_end", { ascending: false }).limit(1).maybeSingle();
    if (result.error) {
      if (isMissingBillingSchema(result.error)) return { available: false, subscription: null, planKey: null };
      throw result.error;
    }
    const row = result.data as BillingSubscriptionRow | null;
    if (row && !candidates.some((candidate) => candidate.id === row.id)) {
      // A member may inherit only a TEAM subscription from an organization.
      // Never let a user's membership turn another owner's LITE/STANDARD/PRO
      // subscription into an entitlement for that member.
      if (row.owner_user_id !== userId) {
        const planResult = await db.from("billing_plans").select("key").eq("id", row.plan_id).maybeSingle();
        if (planResult.error) {
          if (isMissingBillingSchema(planResult.error)) return { available: false, subscription: null, planKey: null };
          throw planResult.error;
        }
        if ((planResult.data as BillingPlanRow | null)?.key !== "TEAM") continue;
      }
      candidates.push(row);
    }
  }
  if (candidates.length === 0) return { available: true, subscription: null, planKey: null };

  // Prefer an active subscription covering the current instant. If there is
  // no active row, retain the newest row so expired/canceled state cannot be
  // accidentally resurrected from the legacy table.
  const now = Date.now();
  const active = candidates.find((candidate) =>
    ["ACTIVE", "PAST_DUE"].includes(candidate.status)
    && candidate.current_period_start
    && Date.parse(candidate.current_period_start) <= now
    && candidate.current_period_end
    && Date.parse(candidate.current_period_end) > now,
  );
  const selected = active ?? candidates.sort((a, b) => Date.parse(b.current_period_end ?? "") - Date.parse(a.current_period_end ?? ""))[0] ?? null;
  if (!selected) return { available: true, subscription: null, planKey: null };
  const planResult = await db.from("billing_plans").select("key").eq("id", selected.plan_id).maybeSingle();
  if (planResult.error) {
    if (isMissingBillingSchema(planResult.error)) return { available: false, subscription: null, planKey: null };
    throw planResult.error;
  }
  return { available: true, subscription: selected, planKey: (planResult.data as BillingPlanRow | null)?.key ?? null };
}

const PLANS: readonly SubscriptionPlan[] = ["free", "lite", "medium", "pro", "max"];
const STATUSES: readonly AccountSubscriptionStatus[] = ["active", "paused", "expired"];

function isPlan(value: unknown): value is SubscriptionPlan {
  return typeof value === "string" && PLANS.includes(value as SubscriptionPlan);
}

function isStatus(value: unknown): value is AccountSubscriptionStatus {
  return typeof value === "string" && STATUSES.includes(value as AccountSubscriptionStatus);
}

/**
 * Pure entitlement decision. The trial is intentionally fail-closed: a
 * missing row, free plan, pause, or elapsed expiry never grants app access.
 */
export function hasActiveSubscription(snapshot: SubscriptionSnapshot | null, now = new Date()): boolean {
  if (!snapshot || snapshot.plan === "free" || snapshot.status !== "active") return false;
  if (!snapshot.expiresAt) return true;
  const expiry = Date.parse(snapshot.expiresAt);
  return !Number.isNaN(expiry) && expiry > now.getTime();
}

const PLAN_RANK: Record<SubscriptionPlan, number> = { free: 0, lite: 1, medium: 2, pro: 3, max: 4 };

/**
 * Promotion grants are an overlay on an already-active paid/activated account.
 * They can raise the effective plan and extend the visible expiry, but never
 * resurrect a missing or expired base entitlement.
 */
export function mergePromotionGrants(base: AccountEntitlement, grants: readonly PromotionGrantSnapshot[], now = new Date()): AccountEntitlement {
  if (!base.hasAccess) return base;
  const active = grants.filter((grant) => {
    const starts = Date.parse(grant.startsAt);
    const expires = Date.parse(grant.expiresAt);
    return !Number.isNaN(starts) && !Number.isNaN(expires) && starts <= now.getTime() && expires > now.getTime() && isPlan(grant.plan);
  });
  if (active.length === 0) return base;
  const strongest = active.reduce((current, candidate) => PLAN_RANK[candidate.plan] > PLAN_RANK[current.plan] ? candidate : current, { plan: base.plan, startsAt: base.startsAt ?? now.toISOString(), expiresAt: base.expiresAt ?? now.toISOString() });
  const expiryCandidates = [base.expiresAt, ...active.map((grant) => grant.expiresAt)].filter((value): value is string => Boolean(value));
  const expiresAt = expiryCandidates.sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? base.expiresAt;
  return {
    ...base,
    plan: PLAN_RANK[strongest.plan] > PLAN_RANK[base.plan] ? strongest.plan : base.plan,
    expiresAt,
    status: "active",
    hasAccess: true,
  };
}

/**
 * Activation codes are normalized before hashing so copy/paste whitespace or
 * casing does not create a second code. Plaintext is never stored or logged.
 */
export function normalizeActivationCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/gu, "").trim().toUpperCase();
  if (normalized.length < 8 || normalized.length > 128) return null;
  if (!/^[A-Z0-9][A-Z0-9_-]*$/u.test(normalized)) return null;
  return normalized;
}

/**
 * Promotion codes may be chosen by an Admin so they can be shared verbatim
 * ("1GVZALO"), so they are allowed to be shorter than a generated activation
 * code. Everything else — charset, casing, hashing — stays identical.
 */
export function normalizePromotionCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/gu, "").trim().toUpperCase();
  if (normalized.length < 4 || normalized.length > 64) return null;
  if (!/^[A-Z0-9][A-Z0-9_-]*$/u.test(normalized)) return null;
  return normalized;
}

export function hashActivationCode(normalizedCode: string): string {
  return createHash("sha256").update(normalizedCode, "utf8").digest("hex");
}

function normalizeSubscription(row: SubscriptionRow | null): SubscriptionSnapshot | null {
  if (!row || !isPlan(row.plan) || !isStatus(row.status) || !row.starts_at) return null;
  return { plan: row.plan, status: row.status, startsAt: row.starts_at, expiresAt: row.expires_at };
}

/**
 * Reads the service-owned entitlement and platform role. Subscription rows
 * are deliberately not exposed through the browser/RLS client.
 */
export async function getAccountEntitlement(userId: string, db: SupabaseClient = createServiceSupabase()): Promise<AccountEntitlement> {
  const [billing, subscriptionResult, roleResult, promotionResult] = await Promise.all([
    resolveBillingSubscription(db, userId),
    db.from("account_subscriptions").select("plan, status, starts_at, expires_at").eq("user_id", userId).maybeSingle(),
    db.from("platform_user_roles").select("role").eq("user_id", userId).eq("role", "content_admin").limit(1).maybeSingle(),
    db.from("account_promotion_grants").select("plan, starts_at, expires_at").eq("user_id", userId).gt("expires_at", new Date().toISOString()).order("expires_at", { ascending: false }),
  ]);
  if (subscriptionResult.error) throw subscriptionResult.error;
  if (roleResult.error) throw roleResult.error;
  if (promotionResult.error && !isMissingPromotionSchema(promotionResult.error)) throw promotionResult.error;
  const promotions = promotionResult.error ? [] : ((promotionResult.data ?? []) as PromotionGrantRow[]).flatMap((row) => isPlan(row.plan) && typeof row.starts_at === "string" && typeof row.expires_at === "string" ? [{ plan: row.plan, startsAt: row.starts_at, expiresAt: row.expires_at }] : []);

  const isAdmin = (roleResult.data as PlatformRoleRow | null)?.role === "content_admin";
  if (billing.available) {
    if (billing.subscription) {
      const mappedPlan = legacyPlanForBillingPlan(billing.planKey);
      if (mappedPlan) {
        const startsAt = billing.subscription.current_period_start;
        const expiresAt = billing.subscription.current_period_end;
        const active = ["ACTIVE", "PAST_DUE"].includes(billing.subscription.status)
          && Boolean(startsAt && expiresAt && Date.parse(startsAt) <= Date.now() && Date.parse(expiresAt) > Date.now());
        return mergePromotionGrants({
          userId,
          plan: mappedPlan,
          status: active ? "active" : billing.subscription.status === "CANCELED" || billing.subscription.status === "EXPIRED" ? "expired" : "paused",
          startsAt,
          expiresAt,
          hasAccess: isAdmin || active,
          isAdmin,
        }, promotions);
      }
    }
    // Once the canonical billing schema is available, a missing or invalid
    // subscription is authoritative. Never resurrect access from the legacy
    // table after a paid subscription was canceled or removed.
    return mergePromotionGrants({ userId, plan: "free", status: "missing", startsAt: null, expiresAt: null, hasAccess: isAdmin, isAdmin }, promotions);
  }

  const snapshot = normalizeSubscription(subscriptionResult.data as SubscriptionRow | null);
  const expiry = snapshot?.expiresAt ? Date.parse(snapshot.expiresAt) : Number.NaN;
  const isExpired = Boolean(snapshot && snapshot.status === "active" && !Number.isNaN(expiry) && expiry <= Date.now());
  return mergePromotionGrants({
    userId,
    plan: snapshot?.plan ?? "free",
    status: isExpired ? "expired" : snapshot?.status ?? "missing",
    startsAt: snapshot?.startsAt ?? null,
    expiresAt: snapshot?.expiresAt ?? null,
    hasAccess: isAdmin || hasActiveSubscription(snapshot),
    isAdmin,
  }, promotions);
}

export class SubscriptionRequiredError extends Error {
  readonly code = "subscription_required" as const;

  constructor() {
    super("subscription_required");
    this.name = "SubscriptionRequiredError";
  }
}

export async function requireActiveSubscription(userId: string, db?: SupabaseClient): Promise<AccountEntitlement> {
  const entitlement = await getAccountEntitlement(userId, db);
  if (!entitlement.hasAccess) throw new SubscriptionRequiredError();
  return entitlement;
}

export function planLabel(plan: SubscriptionPlan): string {
  if (plan === "free") return "Chưa kích hoạt";
  if (plan === "medium") return "Standard";
  if (plan === "max") return "Team";
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}
