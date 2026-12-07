import "server-only";

import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hashActivationCode, normalizeActivationCode, normalizePromotionCode } from "../licensing/account-entitlement.js";
import { decryptActivationCode, encryptActivationCode } from "./activation-code-secret.js";

export type AdminPromotionPlan = "lite" | "medium" | "pro" | "max";
export type AdminPromotionCodeStatus = "active" | "disabled";

export type AdminPromotionCode = {
  id: string;
  codeHash: string;
  codeLabel: string;
  /** Plaintext for copying, or null when the code predates code_secret or the key is missing. */
  code: string | null;
  name: string;
  plan: AdminPromotionPlan;
  durationDays: number;
  status: AdminPromotionCodeStatus;
  startsAt: string;
  expiresAt: string | null;
  createdAt: string;
  createdBy: string | null;
  redeemedCount: number;
  /** null = không giới hạn số tài khoản dùng mã. */
  maxRedemptions: number | null;
};

export type AdminPromotionCodeCreateInput = {
  name: string;
  plan: AdminPromotionPlan;
  durationDays: number;
  startsAt?: string | null;
  expiresAt?: string | null;
  /** Admin-chosen code; null means generate a random one. */
  code?: string | null;
  maxRedemptions?: number | null;
};

export type AdminPromotionCodePatch = { status?: AdminPromotionCodeStatus; name?: string; expiresAt?: string | null; maxRedemptions?: number | null; regenerate?: true; code?: string | null };

export class AdminPromotionCodeServiceError extends Error {
  constructor(readonly code: "invalid_input" | "not_found" | "database" | "code_taken") { super(code); this.name = "AdminPromotionCodeServiceError"; }
}

const PLANS: readonly AdminPromotionPlan[] = ["lite", "medium", "pro", "max"];
const STATUSES: readonly AdminPromotionCodeStatus[] = ["active", "disabled"];
const CODE_COLUMNS = "id, code_hash, code_secret, name, plan, duration_days, status, starts_at, expires_at, created_at, created_by, max_redemptions";
type CodeRow = { id: string; code_hash: string; code_secret?: string | null; name: string; plan: string; duration_days: number; status: string; starts_at: string; expires_at: string | null; created_at: string; created_by: string | null; max_redemptions?: number | null };

function allowed<T extends string>(value: unknown, values: readonly T[]): value is T { return typeof value === "string" && values.includes(value as T); }
function integer(value: unknown, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new AdminPromotionCodeServiceError("invalid_input");
  return parsed;
}
function timestamp(value: unknown, allowNull = true): string | null {
  if (value === undefined || value === null || value === "") return allowNull ? null : new Date().toISOString();
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new AdminPromotionCodeServiceError("invalid_input");
  return new Date(value).toISOString();
}

function optionalCode(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const normalized = normalizePromotionCode(value);
  if (!normalized) throw new AdminPromotionCodeServiceError("invalid_input");
  return normalized;
}

function optionalLimit(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  return integer(value, 1, 1_000_000);
}

export function parseAdminPromotionCodeCreateInput(value: unknown): AdminPromotionCodeCreateInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminPromotionCodeServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some((key) => !new Set(["name", "plan", "durationDays", "startsAt", "expiresAt", "code", "maxRedemptions"]).has(key))) throw new AdminPromotionCodeServiceError("invalid_input");
  const name = typeof source.name === "string" ? source.name.trim() : "";
  if (name.length < 1 || name.length > 120 || !allowed(source.plan, PLANS)) throw new AdminPromotionCodeServiceError("invalid_input");
  const startsAt = timestamp(source.startsAt);
  const expiresAt = timestamp(source.expiresAt);
  if (startsAt && expiresAt && Date.parse(expiresAt) <= Date.parse(startsAt)) throw new AdminPromotionCodeServiceError("invalid_input");
  return { name, plan: source.plan, durationDays: integer(source.durationDays, 1, 3650), startsAt, expiresAt, code: optionalCode(source.code), maxRedemptions: optionalLimit(source.maxRedemptions) };
}

export function parseAdminPromotionCodePatch(value: unknown): AdminPromotionCodePatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminPromotionCodeServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  if (Object.keys(source).some((key) => !new Set(["status", "name", "expiresAt", "regenerate", "code", "maxRedemptions"]).has(key))) throw new AdminPromotionCodeServiceError("invalid_input");
  const patch: AdminPromotionCodePatch = {};
  if (source.status !== undefined) { if (!allowed(source.status, STATUSES)) throw new AdminPromotionCodeServiceError("invalid_input"); patch.status = source.status; }
  if (source.name !== undefined) { if (typeof source.name !== "string" || source.name.trim().length < 1 || source.name.trim().length > 120) throw new AdminPromotionCodeServiceError("invalid_input"); patch.name = source.name.trim(); }
  if (source.expiresAt !== undefined) patch.expiresAt = timestamp(source.expiresAt);
  if (source.regenerate !== undefined) { if (source.regenerate !== true) throw new AdminPromotionCodeServiceError("invalid_input"); patch.regenerate = true; }
  if (source.code !== undefined) { if (!patch.regenerate) throw new AdminPromotionCodeServiceError("invalid_input"); patch.code = optionalCode(source.code); }
  if (source.maxRedemptions !== undefined) patch.maxRedemptions = optionalLimit(source.maxRedemptions);
  if (Object.keys(patch).length === 0) throw new AdminPromotionCodeServiceError("invalid_input");
  return patch;
}

function rowToCode(row: CodeRow, redeemedCount: number): AdminPromotionCode {
  const codeHash = row.code_hash.toLowerCase();
  return {
    id: row.id,
    codeHash,
    codeLabel: `Mã ••••${codeHash.slice(-8)}`,
    code: decryptActivationCode(row.code_secret),
    name: row.name,
    plan: allowed(row.plan, PLANS) ? row.plan : "lite",
    durationDays: row.duration_days,
    status: allowed(row.status, STATUSES) ? row.status : "disabled",
    startsAt: row.starts_at,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    createdBy: row.created_by ?? null,
    redeemedCount,
    maxRedemptions: row.max_redemptions ?? null,
  };
}

function queryError(result: { error: unknown }, action: string): void {
  if (!result.error) return;
  // A chosen code that is already in use surfaces as a unique violation on
  // code_hash; the Admin needs to hear "pick another", not "database error".
  const candidate = result.error as { code?: unknown };
  void action;
  throw new AdminPromotionCodeServiceError(candidate?.code === "23505" ? "code_taken" : "database");
}

export async function listAdminPromotionCodes(db: SupabaseClient): Promise<AdminPromotionCode[]> {
  if (typeof db.from !== "function") return [];
  let result;
  try {
    result = await db.from("account_promotion_codes").select(CODE_COLUMNS).order("created_at", { ascending: false });
  } catch (error) {
    const candidate = error as { code?: string; message?: string };
    if (candidate.code === "42P01" || candidate.code === "PGRST205" || /account_promotion_codes/iu.test(candidate.message ?? "")) return [];
    throw error;
  }
  queryError(result, "list");
  const rows = (result.data ?? []) as CodeRow[];
  const counts = new Map<string, number>();
  if (rows.length > 0) {
    const redemptions = await db.from("account_promotion_redemptions").select("code_id").in("code_id", rows.map((row) => row.id));
    queryError(redemptions, "count");
    for (const row of (redemptions.data ?? []) as Array<{ code_id: string }>) counts.set(row.code_id, (counts.get(row.code_id) ?? 0) + 1);
  }
  return rows.map((row) => rowToCode(row, counts.get(row.id) ?? 0));
}

function issuePromotionCode(chosen?: string | null): { code: string; codeHash: string; codeSecret: string | null } {
  const code = chosen ?? normalizeActivationCode(`1GV-PROMO-${randomBytes(9).toString("hex").toUpperCase()}`);
  if (!code) throw new AdminPromotionCodeServiceError("database");
  return { code, codeHash: hashActivationCode(code), codeSecret: encryptActivationCode(code) };
}

export async function createAdminPromotionCode(db: SupabaseClient, actorId: string, input: unknown): Promise<{ promotionCode: AdminPromotionCode; code: string }> {
  const parsed = parseAdminPromotionCodeCreateInput(input);
  const { code, codeHash, codeSecret } = issuePromotionCode(parsed.code);
  const result = await db.from("account_promotion_codes").insert({ code_hash: codeHash, code_secret: codeSecret, name: parsed.name, plan: parsed.plan, duration_days: parsed.durationDays, starts_at: parsed.startsAt ?? new Date().toISOString(), expires_at: parsed.expiresAt, max_redemptions: parsed.maxRedemptions ?? null, created_by: actorId }).select(CODE_COLUMNS).single();
  queryError(result, "create");
  if (!result.data) throw new AdminPromotionCodeServiceError("database");
  return { promotionCode: rowToCode(result.data as CodeRow, 0), code };
}

export async function updateAdminPromotionCode(db: SupabaseClient, id: string, input: unknown): Promise<AdminPromotionCode> {
  if (typeof id !== "string" || !id.trim()) throw new AdminPromotionCodeServiceError("invalid_input");
  const patch = parseAdminPromotionCodePatch(input);
  const values: Record<string, unknown> = {};
  if (patch.status !== undefined) values.status = patch.status;
  if (patch.name !== undefined) values.name = patch.name;
  if (patch.expiresAt !== undefined) values.expires_at = patch.expiresAt;
  // Regenerating swaps in a fresh code while keeping the row, so accounts that
  // already redeemed the old code still cannot redeem the new one. It is the
  // only way to recover a copyable code for rows created hash-only.
  if (patch.maxRedemptions !== undefined) values.max_redemptions = patch.maxRedemptions;
  const issued = patch.regenerate ? issuePromotionCode(patch.code ?? null) : null;
  if (issued) { values.code_hash = issued.codeHash; values.code_secret = issued.codeSecret; }
  const result = await db.from("account_promotion_codes").update(values).eq("id", id).select(CODE_COLUMNS).single();
  queryError(result, "update");
  if (!result.data) throw new AdminPromotionCodeServiceError("not_found");
  const redemptions = await db.from("account_promotion_redemptions").select("id").eq("code_id", id);
  queryError(redemptions, "count");
  const updated = rowToCode(result.data as CodeRow, (redemptions.data ?? []).length);
  // Without a configured key the new code is not stored reversibly; still hand
  // it back once so the Admin who asked for it can copy it.
  return issued ? { ...updated, code: updated.code ?? issued.code } : updated;
}
