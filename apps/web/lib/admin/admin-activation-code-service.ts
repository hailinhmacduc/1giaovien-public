import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export type AdminActivationCodeStatus = "available" | "redeemed" | "revoked";
export type AdminActivationPlan = "lite" | "medium" | "pro" | "max";

export type AdminActivationCode = {
  /** The SHA-256 identifier is safe to use for guarded admin mutations, but is never a plaintext code. */
  codeHash: string;
  /** A deliberately masked label; the original activation string cannot be recovered from Postgres. */
  codeLabel: string;
  plan: AdminActivationPlan;
  durationDays: number;
  status: AdminActivationCodeStatus;
  createdAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
  redeemedBy: string | null;
  redeemedByEmail: string | null;
  redeemedCount: number;
};

export type AdminActivationCodePatch = {
  plan?: AdminActivationPlan;
  durationDays?: number;
  expiresAt?: string | null;
  status?: Extract<AdminActivationCodeStatus, "available" | "revoked">;
};

export class AdminActivationCodeServiceError extends Error {
  constructor(readonly code: "invalid_input" | "not_found" | "already_redeemed") {
    super(code);
    this.name = "AdminActivationCodeServiceError";
  }
}

const PLANS: readonly AdminActivationPlan[] = ["lite", "medium", "pro", "max"];
const MUTABLE_STATUSES: readonly AdminActivationCodePatch["status"][] = ["available", "revoked"];
const CODE_COLUMNS = "code_hash, plan, duration_days, status, created_at, expires_at, redeemed_at, redeemed_by";

type ActivationCodeRow = {
  code_hash: string;
  plan: string;
  duration_days: number;
  status: string;
  created_at: string;
  expires_at: string | null;
  redeemed_at: string | null;
  redeemed_by: string | null;
};

function isAllowed<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}

function validateHash(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/iu.test(value)) throw new AdminActivationCodeServiceError("invalid_input");
  return value.toLowerCase();
}

function parseExpiry(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new AdminActivationCodeServiceError("invalid_input");
  return new Date(value).toISOString();
}

/** Restricts code management to non-secret entitlement metadata. */
export function parseAdminActivationCodePatch(value: unknown): AdminActivationCodePatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AdminActivationCodeServiceError("invalid_input");
  const source = value as Record<string, unknown>;
  const allowedKeys = new Set(["plan", "durationDays", "expiresAt", "status"]);
  if (Object.keys(source).some((key) => !allowedKeys.has(key))) throw new AdminActivationCodeServiceError("invalid_input");

  if (source.plan !== undefined && !isAllowed(source.plan, PLANS)) throw new AdminActivationCodeServiceError("invalid_input");
  const durationDays = source.durationDays === undefined ? undefined : Number(source.durationDays);
  if (durationDays !== undefined && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650)) throw new AdminActivationCodeServiceError("invalid_input");
  const expiresAt = parseExpiry(source.expiresAt);
  if (source.status !== undefined && !isAllowed(source.status, MUTABLE_STATUSES as readonly string[])) throw new AdminActivationCodeServiceError("invalid_input");

  const patch: AdminActivationCodePatch = {};
  if (source.plan !== undefined) patch.plan = source.plan as AdminActivationPlan;
  if (durationDays !== undefined) patch.durationDays = durationDays;
  if (expiresAt !== undefined) patch.expiresAt = expiresAt;
  if (source.status !== undefined) patch.status = source.status as AdminActivationCodePatch["status"];
  if (Object.keys(patch).length === 0) throw new AdminActivationCodeServiceError("invalid_input");
  return patch;
}

function rowToCode(row: ActivationCodeRow, redeemedByEmail: string | null = null): AdminActivationCode {
  const codeHash = row.code_hash.toLowerCase();
  const status = isAllowed(row.status, ["available", "redeemed", "revoked"] as const) ? row.status : "revoked";
  const plan = isAllowed(row.plan, PLANS) ? row.plan : "lite";
  const redeemedBy = row.redeemed_by ?? null;
  return {
    codeHash,
    codeLabel: `Mã ••••${codeHash.slice(-8)}`,
    plan,
    durationDays: row.duration_days,
    status,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? null,
    redeemedAt: row.redeemed_at ?? null,
    redeemedBy,
    redeemedByEmail,
    // The current database contract is single-use: one code can link to at most one Auth user.
    redeemedCount: redeemedBy ? 1 : 0,
  };
}

async function resolveRedeemedEmails(db: SupabaseClient, rows: ActivationCodeRow[]): Promise<Map<string, string>> {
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

async function rowToCodeWithEmail(db: SupabaseClient, row: ActivationCodeRow): Promise<AdminActivationCode> {
  const emails = await resolveRedeemedEmails(db, [row]);
  return rowToCode(row, row.redeemed_by ? emails.get(row.redeemed_by) ?? null : null);
}

function queryError(result: { error: unknown }, resource: string): void {
  if (result.error) throw new Error(`admin_activation_code_${resource}_failed`);
}

export async function listAdminActivationCodes(db: SupabaseClient): Promise<AdminActivationCode[]> {
  // Campaign-issued codes are managed in the campaign drawer. Keeping them
  // out of this legacy single-code list prevents a 1,000-code trial batch from
  // flooding the Accounts page while preserving the standalone paid-code flow.
  const result = await db.from("account_activation_codes").select(CODE_COLUMNS).is("campaign_id", null).order("created_at", { ascending: false });
  queryError(result, "list");
  const rows = (result.data ?? []) as ActivationCodeRow[];
  const emails = await resolveRedeemedEmails(db, rows);
  return rows.map((row) => rowToCode(row, row.redeemed_by ? emails.get(row.redeemed_by) ?? null : null));
}

async function findAdminActivationCode(db: SupabaseClient, codeHash: string): Promise<ActivationCodeRow> {
  const result = await db.from("account_activation_codes").select(CODE_COLUMNS).eq("code_hash", validateHash(codeHash)).maybeSingle();
  queryError(result, "read");
  if (!result.data) throw new AdminActivationCodeServiceError("not_found");
  return result.data as ActivationCodeRow;
}

export async function updateAdminActivationCode(db: SupabaseClient, codeHash: string, input: unknown): Promise<AdminActivationCode> {
  const normalizedHash = validateHash(codeHash);
  const patch = parseAdminActivationCodePatch(input);
  const current = await findAdminActivationCode(db, normalizedHash);
  if (current.status === "redeemed" && patch.status !== undefined) throw new AdminActivationCodeServiceError("already_redeemed");

  const values: Record<string, unknown> = {};
  if (patch.plan !== undefined) values.plan = patch.plan;
  if (patch.durationDays !== undefined) values.duration_days = patch.durationDays;
  if (patch.expiresAt !== undefined) values.expires_at = patch.expiresAt;
  if (patch.status !== undefined) values.status = patch.status;
  const result = await db.from("account_activation_codes").update(values).eq("code_hash", normalizedHash).select(CODE_COLUMNS).single();
  queryError(result, "update");
  if (!result.data) throw new AdminActivationCodeServiceError("not_found");
  return rowToCodeWithEmail(db, result.data as ActivationCodeRow);
}

/** Revokes an available code. Redeemed rows are retained unchanged as audit history. */
export async function revokeAdminActivationCode(db: SupabaseClient, codeHash: string): Promise<AdminActivationCode> {
  const normalizedHash = validateHash(codeHash);
  const current = await findAdminActivationCode(db, normalizedHash);
  if (current.status === "redeemed" || current.status === "revoked") return rowToCodeWithEmail(db, current);
  const result = await db.from("account_activation_codes").update({ status: "revoked" }).eq("code_hash", normalizedHash).select(CODE_COLUMNS).single();
  queryError(result, "revoke");
  if (!result.data) throw new AdminActivationCodeServiceError("not_found");
  return rowToCodeWithEmail(db, result.data as ActivationCodeRow);
}
