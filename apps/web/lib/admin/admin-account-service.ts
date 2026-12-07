import "server-only";

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { ensureUserWorkspaceWith } from "../auth/ensure-workspace.js";
import { resolveSubscriptionStatus } from "./subscription-status.js";
import { invalidateAdminReads } from "./admin-read-cache.js";
import { BULK_RENEW_MONTHS, type BulkRenewMonths } from "./bulk-renew-plan.js";

export type AdminSubscriptionPlan = "free" | "lite" | "medium" | "pro" | "max";
export type AdminSubscriptionStatus = "active" | "paused" | "expired";
export type AdminAccountStatus = "active" | "pending" | "locked";
export type AdminAccountRole = "teacher" | "content_reviewer";
export type AdminAccountCreateRole = AdminAccountRole;
export type AdminBillingCycle = "MONTHLY" | "ANNUAL";
export type AdminActivationSource = "PAYMENT" | "TRIAL" | "LEGACY_MIGRATION" | "MANUAL";

export type AdminAccount = {
  id: string;
  email: string;
  fullName: string;
  school: string | null;
  role: "Quản trị viên cao nhất" | "Kiểm duyệt viên" | "Giáo viên";
  plan: AdminSubscriptionPlan;
  subscriptionStatus: AdminSubscriptionStatus;
  expiresAt: string | null;
  /**
   * Only the single-account read fills these from the canonical `subscriptions`
   * row the app itself enforces; the paged inventory RPC leaves them out.
   */
  startsAt?: string | null;
  billingCycle?: AdminBillingCycle | null;
  activationSource?: AdminActivationSource | null;
  accountStatus: AdminAccountStatus;
  createdAt: string;
  lastSignInAt: string | null;
  /** Null trừ khi tài khoản đang trong hàng chờ xóa. */
  deletionRequestedAt: string | null;
  purgeAfter: string | null;
};

export type AdminAccountPatch = {
  fullName?: string;
  school?: string | null;
  plan?: AdminSubscriptionPlan;
  subscriptionStatus?: AdminSubscriptionStatus;
  startsAt?: string;
  expiresAt?: string | null;
  accountStatus?: Extract<AdminAccountStatus, "active" | "locked">;
  role?: AdminAccountRole;
};

export type AdminAccountPageQuery = {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: AdminAccountStatus | "all";
  plan?: AdminSubscriptionPlan | "all";
  sort?: "recent" | "name";
};

export type AdminAccountPage = {
  accounts: AdminAccount[];
  total: number;
  page: number;
  pageSize: number;
  /**
   * Counts cover the whole inventory, not the current filter. `plans` and
   * `pendingDeletion` arrive from migration 0134, so they stay optional: an
   * older database must show fewer numbers rather than a wrong zero.
   */
  summary: {
    total: number;
    active: number;
    needsAttention: number;
    plans?: Partial<Record<AdminSubscriptionPlan, number>>;
    pendingDeletion?: number;
  };
};

/** Read-only inventory. Call only after the current Admin guard, never for enforcement. */
export async function listAdminAccountPage(db: SupabaseClient, query: AdminAccountPageQuery = {}): Promise<AdminAccountPage> {
  const { page = 1, pageSize = 20, status = "all", plan = "all", sort = "recent" } = query;
  const search = (query.search ?? "").trim();
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100
    || search.length > 160 || !["all", "active", "pending", "locked"].includes(status)
    || !["all", ...PLANS].includes(plan) || !["recent", "name"].includes(sort)) throw new AdminAccountServiceError("invalid_input");
  const result = await db.rpc("admin_account_page", { p_page: page, p_page_size: pageSize, p_search: search, p_status: status, p_plan: plan, p_sort: sort });
  if (result.error) throw result.error;
  if (!result.data || !Array.isArray(result.data.accounts) || !Number.isSafeInteger(result.data.total)) throw new Error("admin_account_page_invalid_response");
  return result.data as AdminAccountPage;
}

export type AdminAccountCreateInput = {
  email: string;
  password: string;
  plan: AdminSubscriptionPlan;
  role: AdminAccountCreateRole;
  /** Length of the first paid period; ignored for the free plan. */
  months: BulkRenewMonths;
};

type ProfileRow = { user_id: string; full_name: string | null; school: string | null };
type PlatformRoleRow = { user_id: string; role: string };
type SubscriptionRow = { user_id: string; plan: string; status: string; starts_at?: string | null; expires_at: string | null };
type BillingSubscriptionRow = {
  status: string;
  billing_cycle: string;
  current_period_start: string | null;
  current_period_end: string | null;
  activation_source: string;
  billing_plans: { key: string } | { key: string }[] | null;
};
type DeletionRequestRow = { user_id: string; requested_at: string; purge_after: string };

const PLANS: readonly AdminSubscriptionPlan[] = ["free", "lite", "medium", "pro", "max"];
const SUBSCRIPTION_STATUSES: readonly AdminSubscriptionStatus[] = ["active", "paused", "expired"];
const ACCOUNT_STATUSES: readonly Extract<AdminAccountStatus, "active" | "locked">[] = ["active", "locked"];
const ENRICHMENT_BATCH_SIZE = 100;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const ACCOUNT_CREATE_ROLES: readonly AdminAccountCreateRole[] = ["teacher", "content_reviewer"];

export class AdminAccountServiceError extends Error {
  constructor(
    readonly code: "invalid_input" | "not_found" | "confirmation_mismatch" | "self_delete" | "self_role_change" | "primary_admin_protected" | "role_change_forbidden" | "dependency_conflict" | "email_exists",
    /** What still references the account, for the codes where an Admin can act on it. */
    readonly detail: string | null = null,
  ) {
    super(code);
    this.name = "AdminAccountServiceError";
  }
}

/**
 * Pins the actor's Admin authority for the lifetime of one account mutation.
 * Role demotion uses the same database boundary and is rejected while a lease
 * is active, closing the gap between the route guard and service-role writes.
 */
async function withAdminAccountLease<T>(
  db: SupabaseClient,
  actorId: string,
  beginFunction: "admin_begin_account_mutation" | "admin_begin_account_deletion",
  beginParameters: Record<string, string>,
  work: () => Promise<T>,
): Promise<T> {
  const started = await db.rpc(beginFunction, beginParameters);
  if (started.error) {
    const message = typeof started.error.message === "string" ? started.error.message : "";
    if (message.includes("admin_role_actor_forbidden")) throw new AdminAccountServiceError("role_change_forbidden");
    if (message.includes("admin_account_self_delete")) throw new AdminAccountServiceError("self_delete");
    if (message.includes("admin_role_target_not_found")) throw new AdminAccountServiceError("not_found");
    if (message.includes("admin_role_target_busy") || message.includes("admin_account_delete_in_progress")) {
      throw new AdminAccountServiceError("role_change_forbidden");
    }
    throw started.error;
  }
  if (typeof started.data !== "string") throw new Error("admin_account_mutation_lease_missing");

  try {
    return await work();
  } finally {
    invalidateAdminReads("accounts");
    invalidateAdminReads("analytics");
    const finished = await db.rpc("admin_finish_account_mutation", {
      p_actor_id: actorId,
      p_token: started.data,
    });
    if (finished.error) console.error("Admin account mutation lease cleanup failed", { code: finished.error.code });
  }
}

export async function withAdminAccountMutationLease<T>(
  db: SupabaseClient,
  actorId: string,
  work: () => Promise<T>,
): Promise<T> {
  return withAdminAccountLease(db, actorId, "admin_begin_account_mutation", { p_actor_id: actorId }, work);
}

export async function withAdminAccountDeletionLease<T>(
  db: SupabaseClient,
  actorId: string,
  targetUserId: string,
  work: () => Promise<T>,
): Promise<T> {
  return withAdminAccountLease(db, actorId, "admin_begin_account_deletion", {
    p_actor_id: actorId,
    p_target_user_id: targetUserId,
  }, work);
}

function isAllowed<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}

function normalizedText(value: unknown, maxLength: number, allowNull = false): string | null | undefined {
  if (value === undefined) return undefined;
  if (allowNull && value === null) return null;
  if (typeof value !== "string") throw new AdminAccountServiceError("invalid_input");
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new AdminAccountServiceError("invalid_input");
  return trimmed;
}

function normalizedExpiry(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new AdminAccountServiceError("invalid_input");
  return value;
}

function normalizedEmail(value: unknown): string {
  if (typeof value !== "string") throw new AdminAccountServiceError("invalid_input");
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !EMAIL_PATTERN.test(email)) throw new AdminAccountServiceError("invalid_input");
  return email;
}

function normalizedPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) throw new AdminAccountServiceError("invalid_input");
  return value;
}

/** Parses the only fields an Admin may submit when provisioning a login. */
export function parseAdminAccountCreateInput(value: unknown): AdminAccountCreateInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminAccountServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["email", "password", "plan", "role", "months"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminAccountServiceError("invalid_input");
  if (!isAllowed(source.plan, PLANS) || !isAllowed(source.role, ACCOUNT_CREATE_ROLES)) throw new AdminAccountServiceError("invalid_input");
  // Older clients omit `months`; they keep getting the historical one-month period.
  const months = source.months ?? 1;
  if (!BULK_RENEW_MONTHS.some((allowed) => allowed === months)) throw new AdminAccountServiceError("invalid_input");
  return {
    email: normalizedEmail(source.email),
    password: normalizedPassword(source.password),
    plan: source.plan,
    role: source.role,
    months: months as BulkRenewMonths,
  };
}

/** Restricts the JSON patch to one role change or mutable profile, entitlement, and lock fields. */
export function parseAdminAccountPatch(value: unknown): AdminAccountPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminAccountServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["fullName", "school", "plan", "subscriptionStatus", "startsAt", "expiresAt", "accountStatus", "role"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminAccountServiceError("invalid_input");
  if (source.role !== undefined && Object.keys(source).length !== 1) throw new AdminAccountServiceError("invalid_input");

  const fullName = normalizedText(source.fullName, 160);
  const school = normalizedText(source.school, 240, true);
  const expiresAt = normalizedExpiry(source.expiresAt);
  const startsAt = normalizedExpiry(source.startsAt);
  if (startsAt === null) throw new AdminAccountServiceError("invalid_input");
  if (source.plan !== undefined && !isAllowed(source.plan, PLANS)) throw new AdminAccountServiceError("invalid_input");
  if (source.subscriptionStatus !== undefined && !isAllowed(source.subscriptionStatus, SUBSCRIPTION_STATUSES)) throw new AdminAccountServiceError("invalid_input");
  if (source.accountStatus !== undefined && !isAllowed(source.accountStatus, ACCOUNT_STATUSES)) throw new AdminAccountServiceError("invalid_input");
  if (source.role !== undefined && !isAllowed(source.role, ACCOUNT_CREATE_ROLES)) throw new AdminAccountServiceError("invalid_input");

  const patch: AdminAccountPatch = {};
  if (fullName !== undefined) patch.fullName = fullName as string;
  if (school !== undefined) patch.school = school;
  if (source.plan !== undefined) patch.plan = source.plan;
  if (source.subscriptionStatus !== undefined) patch.subscriptionStatus = source.subscriptionStatus;
  if (startsAt !== undefined) patch.startsAt = startsAt;
  if (expiresAt !== undefined) patch.expiresAt = expiresAt;
  if (source.accountStatus !== undefined) patch.accountStatus = source.accountStatus;
  if (source.role !== undefined) patch.role = source.role;
  if (Object.keys(patch).length === 0) throw new AdminAccountServiceError("invalid_input");
  return patch;
}

function queryError(result: { error: unknown }, resource: string): void {
  if (result.error) throw new Error(`admin_account_${resource}_failed`);
}

function accountStatus(user: User): AdminAccountStatus {
  const bannedUntil = user.banned_until ? Date.parse(user.banned_until) : Number.NaN;
  if (!Number.isNaN(bannedUntil) && bannedUntil > Date.now()) return "locked";
  if (!user.email_confirmed_at) return "pending";
  return "active";
}

async function listAuthUsers(db: SupabaseClient): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 100 });
    if (error) throw error;
    const pageUsers = data.users ?? [];
    users.push(...pageUsers);
    if (pageUsers.length < 100) return users;
  }
}

function batches<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

const BILLING_PLAN_TO_ADMIN: Record<string, AdminSubscriptionPlan> = { LITE: "lite", STANDARD: "medium", PRO: "pro", TEAM: "max" };
// `subscriptions` has two foreign keys to billing_plans (plan_id and
// scheduled_plan_id); an unqualified `billing_plans(key)` embed is ambiguous
// and PostgREST rejects the whole read with PGRST201.
const BILLING_SELECT = "status, billing_cycle, current_period_start, current_period_end, activation_source, billing_plans!subscriptions_plan_id_fkey(key)";

/**
 * Same pick as lib/licensing/account-entitlement: the row covering now wins,
 * otherwise the one that ended last — a renewed plan never hides behind an
 * older expired row.
 */
function pickBillingSubscription(rows: BillingSubscriptionRow[], now = Date.now()): BillingSubscriptionRow | null {
  const covering = rows.find((row) => ["ACTIVE", "PAST_DUE"].includes(row.status)
    && row.current_period_start && Date.parse(row.current_period_start) <= now
    && row.current_period_end && Date.parse(row.current_period_end) > now);
  if (covering) return covering;
  return [...rows].sort((a, b) => Date.parse(b.current_period_end ?? "") - Date.parse(a.current_period_end ?? ""))[0] ?? null;
}

function billingPlanKey(row: BillingSubscriptionRow): string | null {
  const plan = Array.isArray(row.billing_plans) ? row.billing_plans[0] : row.billing_plans;
  return plan?.key ?? null;
}

/**
 * The app grants access from `subscriptions`; `account_subscriptions` is only a
 * compatibility projection and has drifted (an empty `expires_at` while the
 * real plan ends 30/09). Read the canonical row whenever one exists so the
 * Admin sees exactly the plan, activation and expiry the teacher sees.
 */
function subscriptionFields(
  legacy: SubscriptionRow | null,
  billing: BillingSubscriptionRow | null | undefined,
): Pick<AdminAccount, "plan" | "subscriptionStatus" | "expiresAt" | "startsAt" | "billingCycle" | "activationSource"> {
  const billingPlan = billing ? BILLING_PLAN_TO_ADMIN[billingPlanKey(billing) ?? ""] : undefined;
  if (billing && billingPlan) {
    const status: AdminSubscriptionStatus = billing.status === "ACTIVE" ? "active" : billing.status === "PAST_DUE" ? "paused" : "expired";
    return {
      plan: billingPlan,
      subscriptionStatus: resolveSubscriptionStatus(status, billing.current_period_end),
      startsAt: billing.current_period_start,
      expiresAt: billing.current_period_end,
      billingCycle: billing.billing_cycle === "ANNUAL" ? "ANNUAL" : "MONTHLY",
      activationSource: (["PAYMENT", "TRIAL", "LEGACY_MIGRATION", "MANUAL"] as const).find((source) => source === billing.activation_source) ?? null,
    };
  }
  const fields: Pick<AdminAccount, "plan" | "subscriptionStatus" | "expiresAt" | "startsAt" | "billingCycle" | "activationSource"> = {
    plan: isAllowed(legacy?.plan, PLANS) ? legacy.plan : "free",
    subscriptionStatus: resolveSubscriptionStatus(
      isAllowed(legacy?.status, SUBSCRIPTION_STATUSES) ? legacy.status : "active",
      legacy?.expires_at ?? null,
    ),
    expiresAt: legacy?.expires_at ?? null,
  };
  // The list path never asks for billing; keep its shape unchanged.
  if (billing !== undefined) {
    fields.startsAt = legacy?.starts_at ?? null;
    fields.billingCycle = null;
    fields.activationSource = null;
  }
  return fields;
}

function mapAuthAccount(
  user: User,
  profile: ProfileRow | null,
  platformRoles: PlatformRoleRow[],
  subscription: SubscriptionRow | null,
  deletion: DeletionRequestRow | null,
  billing?: BillingSubscriptionRow | null,
): AdminAccount {
  const isAdmin = platformRoles.some(({ role }) => role === "content_admin");
  const isReviewer = platformRoles.some(({ role }) => role === "content_reviewer");
  return {
    id: user.id,
    email: user.email ?? "",
    fullName: profile?.full_name ?? "",
    school: profile?.school ?? null,
    role: isAdmin ? "Quản trị viên cao nhất" : isReviewer ? "Kiểm duyệt viên" : "Giáo viên",
    ...subscriptionFields(subscription, billing),
    accountStatus: accountStatus(user),
    createdAt: user.created_at,
    lastSignInAt: user.last_sign_in_at ?? null,
    deletionRequestedAt: deletion?.requested_at ?? null,
    purgeAfter: deletion?.purge_after ?? null,
  };
}

/** Loads a single account for a mutation response without scanning Auth. */
/**
 * Đọc lại một tài khoản sau khi đổi, không quét toàn bộ Auth. Export ra ngoài
 * để admin-account-deletion.ts trả về cùng một hình dạng tài khoản.
 */
export async function getAdminAccountForActor(db: SupabaseClient, userId: string): Promise<AdminAccount | null> {
  const authResult = await db.auth.admin.getUserById(userId);
  if (authResult.error) {
    const candidate = authResult.error as { status?: unknown; code?: unknown };
    if (candidate.status === 404 || candidate.code === "user_not_found" || candidate.code === "not_found") return null;
    throw authResult.error;
  }
  const user = authResult.data.user;
  if (!user) return null;

  const [profileResult, roleResult, subscriptionResult, deletionResult, billingResult] = await Promise.all([
    db.from("teacher_profiles").select("user_id, full_name, school").eq("user_id", userId).maybeSingle(),
    db.from("platform_user_roles").select("user_id, role").eq("user_id", userId).in("role", ["content_admin", "content_reviewer"]),
    db.from("account_subscriptions").select("user_id, plan, status, starts_at, expires_at").eq("user_id", userId).maybeSingle(),
    db.from("account_deletion_requests").select("user_id, requested_at, purge_after").eq("user_id", userId).maybeSingle(),
    db.from("subscriptions").select(BILLING_SELECT).eq("owner_user_id", userId),
  ]);
  queryError(profileResult, "profile");
  queryError(roleResult, "platform_role");
  queryError(subscriptionResult, "subscription");
  queryError(deletionResult, "deletion_request");
  queryError(billingResult, "billing_subscription");
  return mapAuthAccount(
    user,
    profileResult.data as ProfileRow | null,
    (roleResult.data ?? []) as PlatformRoleRow[],
    subscriptionResult.data as SubscriptionRow | null,
    deletionResult.data as DeletionRequestRow | null,
    pickBillingSubscription((billingResult.data ?? []) as BillingSubscriptionRow[]),
  );
}

/**
 * Lists real Supabase Auth identities and enriches them from product tables.
 * This function requires a service-role client; route handlers establish admin
 * authorization with the cookie-bound client before constructing that client.
 */
export async function listAdminAccounts(db: SupabaseClient): Promise<AdminAccount[]> {
  const users = await listAuthUsers(db);
  if (users.length === 0) return [];
  const userIds = users.map((user) => user.id);
  const profileRows: ProfileRow[] = [];
  const platformRoleRows: PlatformRoleRow[] = [];
  const subscriptionRows: SubscriptionRow[] = [];
  const deletionRows: DeletionRequestRow[] = [];
  for (const userIdBatch of batches(userIds, ENRICHMENT_BATCH_SIZE)) {
    const [profilesResult, platformRolesResult, subscriptionsResult, deletionsResult] = await Promise.all([
      db.from("teacher_profiles").select("user_id, full_name, school").in("user_id", userIdBatch),
      db.from("platform_user_roles").select("user_id, role").in("user_id", userIdBatch),
      db.from("account_subscriptions").select("user_id, plan, status, expires_at").in("user_id", userIdBatch),
      db.from("account_deletion_requests").select("user_id, requested_at, purge_after").in("user_id", userIdBatch),
    ]);
    queryError(profilesResult, "profiles");
    queryError(platformRolesResult, "platform_roles");
    queryError(subscriptionsResult, "subscriptions");
    queryError(deletionsResult, "deletion_requests");
    profileRows.push(...((profilesResult.data ?? []) as ProfileRow[]));
    platformRoleRows.push(...((platformRolesResult.data ?? []) as PlatformRoleRow[]));
    subscriptionRows.push(...((subscriptionsResult.data ?? []) as SubscriptionRow[]));
    deletionRows.push(...((deletionsResult.data ?? []) as DeletionRequestRow[]));
  }

  const profiles = new Map(profileRows.map((row) => [row.user_id, row]));
  const platformRoles = new Map<string, PlatformRoleRow[]>();
  for (const row of platformRoleRows) {
    const roles = platformRoles.get(row.user_id) ?? [];
    roles.push(row);
    platformRoles.set(row.user_id, roles);
  }
  const subscriptions = new Map(subscriptionRows.map((row) => [row.user_id, row]));
  const deletions = new Map(deletionRows.map((row) => [row.user_id, row]));

  return users.map((user) => mapAuthAccount(
    user,
    profiles.get(user.id) ?? null,
    platformRoles.get(user.id) ?? [],
    subscriptions.get(user.id) ?? null,
    deletions.get(user.id) ?? null,
  ));
}

function isDependencyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const message = typeof candidate.message === "string" ? candidate.message : "";
  // GoTrue collapses the foreign-key violation into an opaque 500 before the
  // SQLSTATE ever reaches this process: the Admin API answers "Database error
  // deleting user" while only the auth container logs the real 23503. Without
  // this branch a blocked delete falls through to `internal_error` and the
  // Admin UI shows its useless "please try again" fallback.
  return candidate.code === "23503"
    || /foreign key|dependent|constraint/i.test(message)
    || /database error deleting user/i.test(message);
}

function isAuthEmailConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; status?: unknown; message?: unknown };
  return candidate.code === "email_exists"
    || candidate.code === "user_already_exists"
    || candidate.status === 422
    || (typeof candidate.message === "string" && /already registered|already exists|duplicate/i.test(candidate.message));
}

function displayNameFromEmail(email: string): string {
  return email.split("@", 1)[0]?.replace(/[._-]+/gu, " ").trim() || email;
}

function nextMonthlyExpiry(startedAt: Date, months = 1): string {
  const expiry = new Date(startedAt);
  expiry.setUTCMonth(expiry.getUTCMonth() + months);
  return expiry.toISOString();
}

/**
 * Provisions a real login from the Admin Console. Auth is created first, then
 * the personal workspace/profile, optional platform role, and billing
 * projection are written. Any downstream failure removes the new Auth user so
 * an incomplete account cannot remain visible or consume a seat.
 */
export async function createAdminAccount(db: SupabaseClient, actorId: string, input: unknown): Promise<AdminAccount> {
  const parsed = parseAdminAccountCreateInput(input);
  const displayName = displayNameFromEmail(parsed.email);
  const authResult = await db.auth.admin.createUser({
    email: parsed.email,
    password: parsed.password,
    email_confirm: true,
    user_metadata: { full_name: displayName },
  });
  if (authResult.error) {
    if (isAuthEmailConflict(authResult.error)) throw new AdminAccountServiceError("email_exists");
    throw authResult.error;
  }
  const user = authResult.data.user;
  if (!user) throw new Error("admin_account_create_missing_user");

  try {
    await ensureUserWorkspaceWith(db, user.id);
    const completedAt = new Date().toISOString();
    const profileResult = await db.from("teacher_profiles").upsert({
      user_id: user.id,
      full_name: displayName,
      onboarding_required: false,
      profile_completed_at: completedAt,
    }, { onConflict: "user_id" });
    queryError(profileResult, "profile_create");

    if (parsed.role !== "teacher") {
      const roleResult = await db.from("platform_user_roles").insert({ user_id: user.id, role: parsed.role });
      queryError(roleResult, "role_create");
    }

    const startedAt = new Date();
    const subscriptionResult = await db.from("account_subscriptions").upsert({
      user_id: user.id,
      plan: parsed.plan,
      status: "active",
      starts_at: startedAt.toISOString(),
      expires_at: parsed.plan === "free" ? null : nextMonthlyExpiry(startedAt, parsed.months),
      updated_by: actorId,
    }, { onConflict: "user_id" });
    queryError(subscriptionResult, "subscription_create");

    const account = await getAdminAccountForActor(db, user.id);
    if (!account) throw new AdminAccountServiceError("not_found");
    return account;
  } catch (error) {
    const cleanup = await db.auth.admin.deleteUser(user.id);
    if (cleanup.error) console.error("POST /api/admin/accounts cleanup failed", { code: cleanup.error.code });
    throw error;
  }
}

export async function updateAdminAccount(db: SupabaseClient, actorId: string, userId: string, input: unknown): Promise<AdminAccount> {
  const patch = parseAdminAccountPatch(input);
  const current = await getAdminAccountForActor(db, userId);
  if (!current) throw new AdminAccountServiceError("not_found");
  if (patch.accountStatus !== undefined && current.role === "Quản trị viên cao nhất") {
    throw new AdminAccountServiceError("primary_admin_protected");
  }
  if (patch.role !== undefined) {
    const roleResult = await db.rpc("admin_set_account_role", {
      p_actor_id: actorId,
      p_target_user_id: userId,
      p_role: patch.role,
    });
    if (roleResult.error) {
      const message = typeof roleResult.error.message === "string" ? roleResult.error.message : "";
      if (message.includes("admin_role_self_demote") || message.includes("admin_primary_admin_protected")) {
        throw new AdminAccountServiceError("self_role_change");
      }
      if (message.includes("admin_role_actor_forbidden") || message.includes("admin_role_last_admin") || message.includes("admin_role_target_busy")) {
        throw new AdminAccountServiceError("role_change_forbidden");
      }
      if (message.includes("admin_role_target_not_found")) throw new AdminAccountServiceError("not_found");
      throw roleResult.error;
    }
  }

  if (patch.fullName !== undefined || patch.school !== undefined) {
    const profileResult = await db.from("teacher_profiles").upsert({
      user_id: userId,
      full_name: patch.fullName ?? current.fullName,
      school: patch.school === undefined ? current.school : patch.school,
    }, { onConflict: "user_id" });
    queryError(profileResult, "profile_update");
  }

  if (patch.plan !== undefined || patch.subscriptionStatus !== undefined || patch.startsAt !== undefined || patch.expiresAt !== undefined) {
    const plan = patch.plan ?? current.plan;
    // Upgrading a free account starts a fresh plan today, not from whenever the
    // empty legacy row happened to be created.
    const startsAt = patch.startsAt
      ?? (current.plan === "free" && plan !== "free" ? null : current.startsAt)
      ?? new Date().toISOString();
    let expiresAt = patch.expiresAt === undefined ? current.expiresAt : patch.expiresAt;
    // The legacy→billing trigger turns an empty expiry into "start + 1 month"
    // on `subscriptions` but leaves `account_subscriptions` empty, which is how
    // the two tables drifted apart. Write that default explicitly instead.
    if (plan !== "free" && !expiresAt) expiresAt = nextMonthlyExpiry(new Date(startsAt));
    if (expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) throw new AdminAccountServiceError("invalid_input");
    const subscriptionResult = await db.from("account_subscriptions").upsert({
      user_id: userId,
      plan,
      status: patch.subscriptionStatus ?? current.subscriptionStatus,
      starts_at: startsAt,
      expires_at: expiresAt,
      updated_by: actorId,
    }, { onConflict: "user_id" });
    queryError(subscriptionResult, "subscription_update");
  }

  if (patch.accountStatus !== undefined) {
    const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: patch.accountStatus === "locked" ? "876000h" : "none" });
    if (error) throw error;
  }

  const updated = await getAdminAccountForActor(db, userId);
  if (!updated) throw new AdminAccountServiceError("not_found");
  return updated;
}

/**
 * Rows that exist only because the account exists: its entitlement, its orders,
 * its metering. They hold no teaching work, so deleting the account deletes
 * them too — otherwise `auth.users` stays referenced and the delete is
 * impossible for every account that was ever given a plan.
 *
 * Teaching content is deliberately absent from this list. Lesson plans,
 * worksheets, homeroom classes and uploaded materials must keep blocking the
 * delete so a single click can never destroy a teacher's work.
 */
const ACCOUNT_LIFECYCLE_ROWS: ReadonlyArray<{ table: string; columns: readonly string[] }> = [
  { table: "subscriptions", columns: ["owner_user_id"] },
  { table: "billing_orders", columns: ["user_id"] },
  { table: "billing_referral_rewards", columns: ["referrer_user_id", "referred_user_id"] },
  { table: "promo_redemptions", columns: ["user_id"] },
  { table: "quota_events", columns: ["user_id"] },
  // Metering, not work: every teacher who ever opened the assistant has these,
  // so leaving them in the blocking set made the delete impossible in practice.
  // ai_usage_events goes first — it points at generation_runs.
  { table: "ai_usage_events", columns: ["user_id"] },
  { table: "generation_runs", columns: ["user_id"] },
];

/** Content that legitimately blocks a delete, named the way an Admin reads it. */
const ACCOUNT_CONTENT_BLOCKERS: ReadonlyArray<{ table: string; column: string; label: string }> = [
  { table: "lesson_plans", column: "owner_user_id", label: "giáo án" },
  { table: "worksheets", column: "created_by_user_id", label: "phiếu học tập" },
  { table: "derivative_outputs", column: "created_by_user_id", label: "bản xuất/slide" },
  { table: "lesson_templates", column: "owner_user_id", label: "mẫu giáo án" },
  { table: "source_documents", column: "uploaded_by_user_id", label: "học liệu đã tải lên" },
  { table: "homeroom_classes", column: "homeroom_teacher_id", label: "lớp chủ nhiệm" },
];

/** A table absent from this deployment must not turn a delete into a 500. */
function isMissingRelation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return candidate.code === "42P01" || candidate.code === "PGRST205" || /does not exist|schema cache/i.test(message);
}

async function clearAccountLifecycleRows(db: SupabaseClient, userId: string): Promise<void> {
  for (const { table, columns } of ACCOUNT_LIFECYCLE_ROWS) {
    for (const column of columns) {
      const { error } = await db.from(table).delete().eq(column, userId);
      if (error && !isMissingRelation(error)) throw error;
    }
  }
}

/** Counts what still references the account so the Admin knows what to clear. */
async function describeAccountBlockers(db: SupabaseClient, userId: string): Promise<string | null> {
  const parts: string[] = [];
  for (const { table, column, label } of ACCOUNT_CONTENT_BLOCKERS) {
    const { count, error } = await db.from(table).select("*", { count: "exact", head: true }).eq(column, userId);
    if (error) continue;
    if (typeof count === "number" && count > 0) parts.push(`${count} ${label}`);
  }
  return parts.length ? parts.join(", ") : null;
}

/**
 * A 500 from the Auth admin delete endpoint means Postgres refused the row.
 *
 * The message cannot be relied on: GoTrue answers a foreign-key violation with
 * a body supabase-js fails to parse, so the client raises an
 * AuthRetryableFetchError with an EMPTY message and no code — the SQLSTATE
 * 23503 only ever appears in the auth container's own log. Matching on text
 * therefore misses the real production failure; the status is what survives.
 */
function isAuthDeleteRejection(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { status?: unknown }).status === 500;
}

export async function deleteAdminAccount(db: SupabaseClient, actorId: string, userId: string): Promise<void> {
  if (actorId === userId) throw new AdminAccountServiceError("self_delete");
  await clearAccountLifecycleRows(db, userId);
  const { error } = await db.auth.admin.deleteUser(userId);
  if (!error) return;
  if (isDependencyError(error) || isAuthDeleteRejection(error)) {
    // Keep the raw error in the log: it is the only thread back to the auth
    // container's SQLSTATE when the account list below comes back empty.
    console.warn("admin account delete rejected by auth", { userId, error });
    throw new AdminAccountServiceError("dependency_conflict", await describeAccountBlockers(db, userId));
  }
  throw error;
}
