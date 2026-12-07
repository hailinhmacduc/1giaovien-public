import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdminActivationCodeIssuerApiAccess, getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import {
  AdminActivationCodeServiceError,
  listAdminActivationCodes,
  parseAdminActivationCodePatch,
  revokeAdminActivationCode,
  updateAdminActivationCode,
} from "../../../../lib/admin/admin-activation-code-service.js";
import { hashActivationCode, normalizeActivationCode } from "../../../../lib/licensing/account-entitlement.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";

type PaidPlan = "lite" | "medium" | "pro" | "max";
const PAID_PLANS: readonly PaidPlan[] = ["lite", "medium", "pro", "max"];

function isPaidPlan(value: unknown): value is PaidPlan {
  return typeof value === "string" && PAID_PLANS.includes(value as PaidPlan);
}

function parseExpiry(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp) || timestamp <= Date.now()) return undefined;
  return new Date(timestamp).toISOString();
}

function newPlaintextCode(plan: PaidPlan): string {
  return `1GV-${plan.toUpperCase()}-${randomBytes(9).toString("hex").toUpperCase()}`;
}

function serviceErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof AdminActivationCodeServiceError)) return null;
  if (error.code === "invalid_input") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  if (error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (error.code === "already_redeemed") return NextResponse.json({ error: "already_redeemed" }, { status: 409 });
  return null;
}

async function authorizeAdmin(mode: "read" | "manage") {
  const session = await createServerSupabase();
  const authorization = mode === "read"
    ? await getAdminPanelApiAccess(session)
    : await getAdminManagementApiAccess(session);
  if ("error" in authorization) return { response: NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 }) } as const;
  return { access: authorization.access, service: createServiceSupabase() } as const;
}

export async function GET() {
  const authorization = await authorizeAdmin("read");
  if ("response" in authorization) return authorization.response;
  try {
    return NextResponse.json({ activationCodes: await listAdminActivationCodes(authorization.service) });
  } catch (error) {
    console.error("GET /api/admin/activation-codes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await createServerSupabase();
  const authorization = await getAdminActivationCodeIssuerApiAccess(session);
  if ("error" in authorization) return NextResponse.json({ error: authorization.error }, { status: authorization.error === "unauthorized" ? 401 : 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const plan = source.plan;
  const durationDays = source.durationDays === undefined ? 30 : Number(source.durationDays);
  const codeExpiresAt = parseExpiry(source.codeExpiresAt);
  if (!isPaidPlan(plan) || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650 || codeExpiresAt === undefined) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const service = createServiceSupabase();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = newPlaintextCode(plan);
    const normalizedCode = normalizeActivationCode(code);
    if (!normalizedCode) continue;
    const result = await service.from("account_activation_codes").insert({
      code_hash: hashActivationCode(normalizedCode),
      plan,
      duration_days: durationDays,
      expires_at: codeExpiresAt,
    }).select("code_hash, plan, duration_days, expires_at, created_at").single();
    if (!result.error) {
      // This is the only response that contains the plaintext code. It is
      // intentionally never persisted, logged, or returned by a GET route.
      return NextResponse.json({ code, codeHash: result.data?.code_hash ?? null, plan, durationDays, codeExpiresAt: result.data?.expires_at ?? codeExpiresAt, createdAt: result.data?.created_at ?? null }, { status: 201 });
    }
    if (result.error.code !== "23505") {
      console.error("POST /api/admin/activation-codes insert failed", { code: result.error.code });
      return NextResponse.json({ error: "internal_error" }, { status: 500 });
    }
  }
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function PATCH(request: Request) {
  const authorization = await authorizeAdmin("manage");
  if ("response" in authorization) return authorization.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const codeHash = source.codeHash;
  const { codeHash: _ignored, ...patchSource } = source;
  if (typeof codeHash !== "string") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const patch = parseAdminActivationCodePatch(patchSource);
    const activationCode = await updateAdminActivationCode(authorization.service, codeHash, patch);
    return NextResponse.json({ activationCode });
  } catch (error) {
    const known = serviceErrorResponse(error);
    if (known) return known;
    console.error("PATCH /api/admin/activation-codes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const authorization = await authorizeAdmin("manage");
  if ("response" in authorization) return authorization.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  if (typeof source.codeHash !== "string") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    const activationCode = await revokeAdminActivationCode(authorization.service, source.codeHash);
    return NextResponse.json({ activationCode });
  } catch (error) {
    const known = serviceErrorResponse(error);
    if (known) return known;
    console.error("DELETE /api/admin/activation-codes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
