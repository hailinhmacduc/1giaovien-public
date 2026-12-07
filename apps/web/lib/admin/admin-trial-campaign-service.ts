import "server-only";

import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hashActivationCode, normalizeActivationCode } from "../licensing/account-entitlement.js";
import { decryptActivationCode, encryptActivationCode } from "./activation-code-secret.js";

export type AdminTrialCampaignStatus = "active" | "revoked" | "expired";
export type AdminTrialCampaignPlan = "lite" | "medium" | "pro" | "max";

export type AdminTrialCampaign = {
  id: string;
  name: string;
  plan: AdminTrialCampaignPlan;
  durationDays: number;
  codeCount: number;
  status: AdminTrialCampaignStatus;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  totalCount: number;
  availableCount: number;
  redeemedCount: number;
  revokedCount: number;
};

export type AdminTrialCampaignCode = {
  codeHash: string;
  codeLabel: string;
  /**
   * The plaintext code when the server can still read it back, so the console
   * can copy it in any session. Null for codes issued before codes were kept
   * encrypted, and whenever no encryption key is configured.
   */
  code: string | null;
  plan: AdminTrialCampaignPlan;
  durationDays: number;
  status: "available" | "redeemed" | "revoked";
  createdAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
  redeemedBy: string | null;
  redeemedByEmail: string | null;
};

export type AdminTrialCampaignCreateInput = {
  name: string;
  plan: AdminTrialCampaignPlan;
  durationDays: number;
  codeCount: number;
  expiresAt: string | null;
};

export type AdminTrialCampaignPatch = {
  name?: string;
  expiresAt?: string | null;
};

export class AdminTrialCampaignServiceError extends Error {
  constructor(readonly code: "invalid_input" | "not_found" | "already_redeemed" | "database" | "code_collision") {
    super(code);
    this.name = "AdminTrialCampaignServiceError";
  }
}

const PLANS: readonly AdminTrialCampaignPlan[] = ["lite", "medium", "pro", "max"];
const CAMPAIGN_STATUSES: readonly AdminTrialCampaignStatus[] = ["active", "revoked", "expired"];
const CODE_STATUSES = ["available", "redeemed", "revoked"] as const;
const CODE_STATUS_ORDER: Record<(typeof CODE_STATUSES)[number], number> = { available: 0, revoked: 1, redeemed: 2 };
const CAMPAIGN_COLUMNS = "id, name, plan, duration_days, code_count, status, created_at, created_by, expires_at, revoked_at, revoked_by";
const CODE_COLUMNS = "code_hash, code_secret, plan, duration_days, status, created_at, expires_at, redeemed_at, redeemed_by";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type CampaignRow = {
  id: string;
  name: string;
  plan: string;
  duration_days: number;
  code_count: number;
  status: string;
  created_at: string;
  created_by: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
};

type CodeRow = {
  code_hash: string;
  code_secret?: string | null;
  plan: string;
  duration_days: number;
  status: string;
  created_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  redeemed_by: string | null;
  campaign_id?: string | null;
};

type StatusCounts = Pick<AdminTrialCampaign, "totalCount" | "availableCount" | "redeemedCount" | "revokedCount">;

function isAllowed<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}

function parseUuid(value: unknown): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new AdminTrialCampaignServiceError("invalid_input");
  return value.toLowerCase();
}

function parseExpiry(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new AdminTrialCampaignServiceError("invalid_input");
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp) || timestamp <= Date.now()) throw new AdminTrialCampaignServiceError("invalid_input");
  return new Date(timestamp).toISOString();
}

function parseCampaignName(value: unknown): string {
  if (typeof value !== "string") throw new AdminTrialCampaignServiceError("invalid_input");
  const name = value.trim();
  if (name.length < 1 || name.length > 120) throw new AdminTrialCampaignServiceError("invalid_input");
  return name;
}

function parseInteger(value: unknown, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new AdminTrialCampaignServiceError("invalid_input");
  return parsed;
}

export function parseAdminTrialCampaignCreateInput(value: unknown): AdminTrialCampaignCreateInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminTrialCampaignServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["name", "plan", "durationDays", "codeCount", "expiresAt"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminTrialCampaignServiceError("invalid_input");
  const plan = source.plan;
  if (!isAllowed(plan, PLANS)) throw new AdminTrialCampaignServiceError("invalid_input");
  return {
    name: parseCampaignName(source.name),
    plan,
    durationDays: parseInteger(source.durationDays, 1, 3650),
    codeCount: parseInteger(source.codeCount, 1, 1000),
    expiresAt: parseExpiry(source.expiresAt),
  };
}

export function parseAdminTrialCampaignPatch(value: unknown): AdminTrialCampaignPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminTrialCampaignServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["name", "expiresAt"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminTrialCampaignServiceError("invalid_input");
  const patch: AdminTrialCampaignPatch = {};
  if (source.name !== undefined) patch.name = parseCampaignName(source.name);
  if (source.expiresAt !== undefined) patch.expiresAt = parseExpiry(source.expiresAt);
  if (Object.keys(patch).length === 0) throw new AdminTrialCampaignServiceError("invalid_input");
  return patch;
}

function rowToCampaign(row: CampaignRow, counts: StatusCounts): AdminTrialCampaign {
  const plan = isAllowed(row.plan, PLANS) ? row.plan : "lite";
  const storedStatus = isAllowed(row.status, CAMPAIGN_STATUSES) ? row.status : "expired";
  // Expiry is intentionally derived at read time so the dashboard does not
  // show an active campaign after its cutoff even before a scheduled job runs.
  const status = storedStatus === "active" && row.expires_at && Date.parse(row.expires_at) <= Date.now() ? "expired" : storedStatus;
  return {
    id: row.id,
    name: row.name,
    plan,
    durationDays: row.duration_days,
    codeCount: row.code_count,
    status,
    createdAt: row.created_at,
    createdBy: row.created_by,
    expiresAt: row.expires_at ?? null,
    revokedAt: row.revoked_at ?? null,
    revokedBy: row.revoked_by ?? null,
    ...counts,
  };
}

function rowToCode(row: CodeRow, redeemedByEmail: string | null): AdminTrialCampaignCode {
  const codeHash = row.code_hash.toLowerCase();
  const status = isAllowed(row.status, CODE_STATUSES) ? row.status : "revoked";
  const plan = isAllowed(row.plan, PLANS) ? row.plan : "lite";
  return {
    codeHash,
    codeLabel: `Mã ••••${codeHash.slice(-8)}`,
    code: decryptActivationCode(row.code_secret),
    plan,
    durationDays: row.duration_days,
    status,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? null,
    redeemedAt: row.redeemed_at ?? null,
    redeemedBy: row.redeemed_by ?? null,
    redeemedByEmail,
  };
}

function countsFromStatuses(statuses: string[]): StatusCounts {
  const counts: StatusCounts = { totalCount: statuses.length, availableCount: 0, redeemedCount: 0, revokedCount: 0 };
  for (const status of statuses) {
    if (status === "available") counts.availableCount += 1;
    else if (status === "redeemed") counts.redeemedCount += 1;
    else if (status === "revoked") counts.revokedCount += 1;
  }
  return counts;
}

function queryError(result: { error: unknown }, resource: string): void {
  if (result.error) throw new Error(`admin_trial_campaign_${resource}_failed`);
}

async function campaignStatusCounts(db: SupabaseClient, ids: string[]): Promise<Map<string, StatusCounts>> {
  const counts = new Map<string, StatusCounts>();
  for (const id of ids) counts.set(id, countsFromStatuses([]));
  if (ids.length === 0) return counts;
  const result = await db.from("account_activation_codes").select("campaign_id, status").in("campaign_id", ids);
  queryError(result, "count");
  const grouped = new Map<string, string[]>();
  for (const row of (result.data ?? []) as Array<{ campaign_id: string | null; status: string }>) {
    if (!row.campaign_id) continue;
    const statuses = grouped.get(row.campaign_id) ?? [];
    statuses.push(row.status);
    grouped.set(row.campaign_id, statuses);
  }
  for (const id of ids) counts.set(id, countsFromStatuses(grouped.get(id) ?? []));
  return counts;
}

async function resolveRedeemedEmails(db: SupabaseClient, rows: CodeRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row.redeemed_by).filter((id): id is string => Boolean(id)))];
  const admin = db.auth?.admin;
  if (ids.length === 0 || !admin?.getUserById) return new Map();
  const entries = await Promise.all(ids.map(async (id) => {
    try {
      const result = await admin.getUserById(id);
      const email = result.data?.user?.email;
      return email ? [id, email] as const : null;
    } catch {
      return null;
    }
  }));
  return new Map(entries.filter((entry): entry is readonly [string, string] => entry !== null));
}

function pagination(options: { page?: number; pageSize?: number } | undefined, defaultPageSize: number): { page: number; pageSize: number } {
  const page = Number.isInteger(options?.page) ? Math.max(1, options?.page ?? 1) : 1;
  const pageSize = Number.isInteger(options?.pageSize) ? Math.min(100, Math.max(1, options?.pageSize ?? defaultPageSize)) : defaultPageSize;
  return { page, pageSize };
}

function normalizeQuery(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 80) : "";
}

export async function createAdminTrialCampaign(db: SupabaseClient, actorId: string, input: AdminTrialCampaignCreateInput): Promise<{ campaign: AdminTrialCampaign; codes: Array<{ code: string; codeHash: string }> }> {
  const createdBy = parseUuid(actorId);
  const parsed = parseAdminTrialCampaignCreateInput(input);
  const codes: Array<{ code: string; codeHash: string }> = [];
  const hashes = new Set<string>();
  for (let attempt = 0; codes.length < parsed.codeCount && attempt < parsed.codeCount * 4; attempt += 1) {
    const normalized = normalizeActivationCode(`1GV-${parsed.plan.toUpperCase()}-${randomBytes(9).toString("hex").toUpperCase()}`);
    if (!normalized) continue;
    const codeHash = hashActivationCode(normalized);
    if (hashes.has(codeHash)) continue;
    hashes.add(codeHash);
    codes.push({ code: normalized, codeHash });
  }
  if (codes.length !== parsed.codeCount) throw new AdminTrialCampaignServiceError("code_collision");
  const result = await db.rpc("create_trial_activation_campaign", {
    p_created_by: createdBy,
    p_name: parsed.name,
    p_plan: parsed.plan,
    p_duration_days: parsed.durationDays,
    p_code_count: parsed.codeCount,
    p_expires_at: parsed.expiresAt,
    p_code_hashes: codes.map((code) => code.codeHash),
    p_code_secrets: codes.map((code) => encryptActivationCode(code.code)),
  });
  if (result.error) {
    if ((result.error as { code?: string }).code === "23505") throw new AdminTrialCampaignServiceError("code_collision");
    throw new AdminTrialCampaignServiceError("database");
  }
  const row = result.data as CampaignRow | null;
  if (!row?.id) throw new AdminTrialCampaignServiceError("database");
  return {
    campaign: rowToCampaign(row, { totalCount: parsed.codeCount, availableCount: parsed.codeCount, redeemedCount: 0, revokedCount: 0 }),
    codes,
  };
}

export async function listAdminTrialCampaigns(db: SupabaseClient, options: { page?: number; pageSize?: number; q?: string } = {}): Promise<{ campaigns: AdminTrialCampaign[]; page: number; pageSize: number; total: number }> {
  const { page, pageSize } = pagination(options, 20);
  const queryText = normalizeQuery(options.q);
  let query = db.from("trial_campaigns").select(CAMPAIGN_COLUMNS, { count: "exact" });
  if (queryText) query = query.ilike("name", `%${queryText.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
  const result = await query.order("created_at", { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  queryError(result, "list");
  const rows = (result.data ?? []) as CampaignRow[];
  const counts = await campaignStatusCounts(db, rows.map((row) => row.id));
  return {
    campaigns: rows.map((row) => rowToCampaign(row, counts.get(row.id) ?? countsFromStatuses([]))),
    page,
    pageSize,
    total: result.count ?? rows.length,
  };
}

async function findCampaign(db: SupabaseClient, campaignId: string): Promise<CampaignRow> {
  const id = parseUuid(campaignId);
  const result = await db.from("trial_campaigns").select(CAMPAIGN_COLUMNS).eq("id", id).maybeSingle();
  queryError(result, "read");
  if (!result.data) throw new AdminTrialCampaignServiceError("not_found");
  return result.data as CampaignRow;
}

async function campaignCodes(db: SupabaseClient, campaignId: string): Promise<AdminTrialCampaignCode[]> {
  const result = await db.from("account_activation_codes").select(CODE_COLUMNS).eq("campaign_id", parseUuid(campaignId)).order("created_at", { ascending: false });
  queryError(result, "codes");
  const rows = (result.data ?? []) as CodeRow[];
  const emails = await resolveRedeemedEmails(db, rows);
  const codes = rows.map((row) => rowToCode(row, row.redeemed_by ? emails.get(row.redeemed_by) ?? null : null));
  // Codes an admin can still hand out come first; used and revoked ones sink to
  // the last pages. Sorting here rather than in the console keeps the order
  // correct across the server-side pagination in getAdminTrialCampaign.
  return codes.sort((left, right) => CODE_STATUS_ORDER[left.status] - CODE_STATUS_ORDER[right.status]);
}

export async function getAdminTrialCampaign(db: SupabaseClient, campaignId: string, options: { page?: number; pageSize?: number; q?: string } = {}): Promise<{ campaign: AdminTrialCampaign; codes: AdminTrialCampaignCode[]; page: number; pageSize: number; total: number }> {
  const row = await findCampaign(db, campaignId);
  const allCodes = await campaignCodes(db, row.id);
  const counts = countsFromStatuses(allCodes.map((code) => code.status));
  const queryText = normalizeQuery(options.q).toLowerCase();
  const filtered = queryText
    ? allCodes.filter((code) => code.codeLabel.toLowerCase().includes(queryText) || code.code?.toLowerCase().includes(queryText) || code.redeemedByEmail?.toLowerCase().includes(queryText))
    : allCodes;
  const { page, pageSize } = pagination(options, 25);
  const start = (page - 1) * pageSize;
  return { campaign: rowToCampaign(row, counts), codes: filtered.slice(start, start + pageSize), page, pageSize, total: filtered.length };
}

export async function updateAdminTrialCampaign(db: SupabaseClient, campaignId: string, input: unknown): Promise<AdminTrialCampaign> {
  const row = await findCampaign(db, campaignId);
  const patch = parseAdminTrialCampaignPatch(input);
  const codes = await campaignCodes(db, row.id);
  if (codes.some((code) => code.status === "redeemed")) throw new AdminTrialCampaignServiceError("already_redeemed");
  const values: Record<string, unknown> = {};
  if (patch.name !== undefined) values.name = patch.name;
  if (patch.expiresAt !== undefined) values.expires_at = patch.expiresAt;
  const result = await db.from("trial_campaigns").update(values).eq("id", row.id).select(CAMPAIGN_COLUMNS).single();
  queryError(result, "update");
  if (!result.data) throw new AdminTrialCampaignServiceError("not_found");
  const updated = result.data as CampaignRow;
  const counts = countsFromStatuses(codes.map((code) => code.status));
  return rowToCampaign(updated, counts);
}

export async function deleteAdminTrialCampaign(db: SupabaseClient, campaignId: string): Promise<{ id: string; deletedCodeCount: number; keptCodeCount: number }> {
  const id = parseUuid(campaignId);
  const result = await db.rpc("delete_trial_activation_campaign", { p_campaign_id: id });
  if (result.error) {
    const code = (result.error as { code?: string }).code;
    if (code === "P0001") throw new AdminTrialCampaignServiceError("not_found");
    throw new AdminTrialCampaignServiceError("database");
  }
  // The RPC returns a one-row table, which PostgREST surfaces as an array.
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as
    | { deleted_code_count?: number; kept_code_count?: number }
    | null;
  return {
    id,
    deletedCodeCount: Number(row?.deleted_code_count ?? 0),
    keptCodeCount: Number(row?.kept_code_count ?? 0),
  };
}

export async function revokeAdminTrialCampaign(db: SupabaseClient, actorId: string, campaignId: string): Promise<AdminTrialCampaign> {
  const actor = parseUuid(actorId);
  const id = parseUuid(campaignId);
  const result = await db.rpc("revoke_trial_activation_campaign", { p_campaign_id: id, p_actor_id: actor });
  if (result.error) {
    const code = (result.error as { code?: string }).code;
    if (code === "P0001") throw new AdminTrialCampaignServiceError("not_found");
    throw new AdminTrialCampaignServiceError("database");
  }
  const row = result.data as CampaignRow | null;
  if (!row?.id) throw new AdminTrialCampaignServiceError("not_found");
  const statusRows = await db.from("account_activation_codes").select("campaign_id, status").eq("campaign_id", id);
  queryError(statusRows, "count");
  const counts = countsFromStatuses(((statusRows.data ?? []) as Array<{ status: string }>).map((item) => item.status));
  return rowToCampaign(row, counts);
}
