import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
vi.mock("server-only", () => ({}));
import {
  AdminActivationCodeServiceError,
  listAdminActivationCodes,
  parseAdminActivationCodePatch,
  revokeAdminActivationCode,
  updateAdminActivationCode,
} from "../lib/admin/admin-activation-code-service.js";

function makeDb(rows: unknown[], updateRow?: unknown) {
  const select = vi.fn(() => ({
    is: vi.fn((column: string, value: unknown) => ({
      order: vi.fn().mockResolvedValue({
        data: rows.filter((row) => typeof row !== "object" || row === null || (row as Record<string, unknown>)[column] === value),
        error: null,
      }),
    })),
    order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    eq: vi.fn(() => ({
      maybeSingle: vi.fn().mockResolvedValue({ data: rows[0] ?? null, error: null }),
      select: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: updateRow ?? rows[0] ?? null, error: null }) })),
    })),
  }));
  const from = vi.fn(() => ({ select, update: vi.fn(() => ({ eq: vi.fn(() => ({ select: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: updateRow ?? rows[0] ?? null, error: null }) })) })) })) }));
  return { db: { from } as unknown as SupabaseClient, from, select };
}

const row = {
  code_hash: "a".repeat(64),
  plan: "pro",
  duration_days: 30,
  status: "available",
  created_at: "2026-08-30T00:00:00.000Z",
  expires_at: null,
  redeemed_at: null,
  redeemed_by: null,
  campaign_id: null,
};

describe("admin activation code service", () => {
  it("lists masked code identities and derives the single-use redemption count", async () => {
    const redeemed = { ...row, code_hash: "b".repeat(64), status: "redeemed", redeemed_at: "2026-08-30T01:00:00.000Z", redeemed_by: "11111111-1111-4111-8111-111111111111" };
    const campaignCode = { ...row, code_hash: "c".repeat(64), campaign_id: "22222222-2222-4222-8222-222222222222" };
    const { db } = makeDb([row, redeemed, campaignCode]);

    await expect(listAdminActivationCodes(db)).resolves.toEqual([
      expect.objectContaining({ codeHash: row.code_hash, codeLabel: "Mã ••••aaaaaaaa", redeemedCount: 0, status: "available" }),
      expect.objectContaining({ codeHash: redeemed.code_hash, codeLabel: "Mã ••••bbbbbbbb", redeemedCount: 1, redeemedBy: redeemed.redeemed_by }),
    ]);
  });

  it("resolves the real Auth account email for a redeemed code", async () => {
    const redeemedBy = "11111111-1111-4111-8111-111111111111";
    const redeemed = { ...row, status: "redeemed", redeemed_at: "2026-08-30T01:00:00.000Z", redeemed_by: redeemedBy };
    const base = makeDb([redeemed]);
    const getUserById = vi.fn().mockResolvedValue({ data: { user: { id: redeemedBy, email: "teacher@example.test" } }, error: null });
    const db = { ...base.db, auth: { admin: { getUserById } } } as unknown as SupabaseClient;

    await expect(listAdminActivationCodes(db)).resolves.toEqual([expect.objectContaining({ redeemedBy, redeemedByEmail: "teacher@example.test" })]);
    expect(getUserById).toHaveBeenCalledWith(redeemedBy);
  });

  it("allows only entitlement metadata and status changes", () => {
    expect(parseAdminActivationCodePatch({ plan: "medium", durationDays: 90, status: "revoked", expiresAt: null })).toEqual({ plan: "medium", durationDays: 90, status: "revoked", expiresAt: null });
    expect(() => parseAdminActivationCodePatch({ code: "plaintext" })).toThrowError(new AdminActivationCodeServiceError("invalid_input"));
    expect(() => parseAdminActivationCodePatch({ status: "redeemed" })).toThrowError(new AdminActivationCodeServiceError("invalid_input"));
  });

  it("updates an existing code without ever accepting a plaintext code", async () => {
    const updated = { ...row, plan: "max", duration_days: 365 };
    const { db, from } = makeDb([row], updated);

    await expect(updateAdminActivationCode(db, row.code_hash, { plan: "max", durationDays: 365 })).resolves.toEqual(expect.objectContaining({ plan: "max", durationDays: 365 }));
    expect(from).toHaveBeenCalledWith("account_activation_codes");
  });

  it("revokes instead of hard deleting so redemption history remains auditable", async () => {
    const revoked = { ...row, status: "revoked" };
    const { db } = makeDb([row], revoked);
    await expect(revokeAdminActivationCode(db, row.code_hash)).resolves.toEqual(expect.objectContaining({ status: "revoked" }));
  });
});
