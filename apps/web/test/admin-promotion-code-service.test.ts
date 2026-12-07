import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { createAdminPromotionCode, listAdminPromotionCodes, parseAdminPromotionCodePatch, updateAdminPromotionCode } from "../lib/admin/admin-promotion-code-service.js";
import { resetActivationCodeSecretKeyCache } from "../lib/admin/activation-code-secret.js";
import { hashActivationCode } from "../lib/licensing/account-entitlement.js";

const KEY = "a".repeat(64);
const baseRow = { id: "code-1", code_hash: "f".repeat(64), code_secret: null as string | null, name: "1GVZALO", plan: "pro", duration_days: 30, status: "active", starts_at: "2026-09-01T00:00:00.000Z", expires_at: null, created_at: "2026-09-01T00:00:00.000Z", created_by: null };

function setKey(value: string | undefined) {
  if (value === undefined) delete process.env.ACTIVATION_CODE_SECRET_KEY;
  else process.env.ACTIVATION_CODE_SECRET_KEY = value;
  resetActivationCodeSecretKeyCache();
}

function createDb(row: typeof baseRow) {
  const insert = vi.fn((values: Record<string, unknown>) => ({ select: () => ({ single: async () => ({ data: { ...row, ...values }, error: null }) }) }));
  const update = vi.fn((values: Record<string, unknown>) => ({ eq: () => ({ select: () => ({ single: async () => ({ data: { ...row, ...values }, error: null }) }) }) }));
  const from = vi.fn((table: string) => table === "account_promotion_codes"
    ? { insert, update, select: () => ({ order: async () => ({ data: [row], error: null }) }) }
    : { select: () => ({ in: async () => ({ data: [{ code_id: row.id }], error: null }), eq: async () => ({ data: [{ id: "r-1" }], error: null }) }) });
  return { db: { from } as unknown as SupabaseClient, insert, update };
}

beforeEach(() => setKey(KEY));
afterEach(() => setKey(undefined));

describe("admin promotion codes stay copyable", () => {
  it("stores an encrypted copy on create and reads it back when listing", async () => {
    const { db, insert } = createDb(baseRow);
    const created = await createAdminPromotionCode(db, "admin-1", { name: "Tặng Pro", plan: "pro", durationDays: 30 });
    const stored = insert.mock.calls[0]![0] as { code_hash: string; code_secret: string };
    expect(stored.code_hash).toBe(hashActivationCode(created.code));
    expect(stored.code_secret).toMatch(/^v1\./u);
    expect(stored.code_secret).not.toContain(created.code);
    expect(created.promotionCode.code).toBe(created.code);

    const listed = await listAdminPromotionCodes(createDb({ ...baseRow, code_secret: stored.code_secret }).db);
    expect(listed[0]!.code).toBe(created.code);
  });

  it("reports hash-only codes as not copyable", async () => {
    const listed = await listAdminPromotionCodes(createDb(baseRow).db);
    expect(listed[0]).toMatchObject({ code: null, redeemedCount: 1 });
  });

  it("regenerates a hash-only code in place with a new hash and secret", async () => {
    const { db, update } = createDb(baseRow);
    const updated = await updateAdminPromotionCode(db, "code-1", { regenerate: true });
    const values = update.mock.calls[0]![0] as { code_hash: string; code_secret: string };
    expect(updated.code).toMatch(/^1GV-PROMO-/u);
    expect(values.code_hash).toBe(hashActivationCode(updated.code!));
    expect(values.code_hash).not.toBe(baseRow.code_hash);
    expect(values.code_secret).toMatch(/^v1\./u);
    expect(updated.redeemedCount).toBe(1);
  });

  it("still returns the regenerated code once when no key is configured", async () => {
    setKey(undefined);
    const { db, update } = createDb(baseRow);
    const updated = await updateAdminPromotionCode(db, "code-1", { regenerate: true });
    expect((update.mock.calls[0]![0] as { code_secret: unknown }).code_secret).toBeNull();
    expect(updated.code).toMatch(/^1GV-PROMO-/u);
  });

  it("stores an Admin-chosen code and usage limit", async () => {
    const { db, insert } = createDb(baseRow);
    const created = await createAdminPromotionCode(db, "admin-1", { name: "Tặng Pro", plan: "pro", durationDays: 30, code: "1gvzalo2026", maxRedemptions: 50 });
    const stored = insert.mock.calls[0]![0] as { code_hash: string; max_redemptions: number };
    expect(created.code).toBe("1GVZALO2026");
    expect(stored.code_hash).toBe(hashActivationCode("1GVZALO2026"));
    expect(stored.max_redemptions).toBe(50);
  });

  it("regenerates to an Admin-chosen code", async () => {
    const { db, update } = createDb(baseRow);
    const updated = await updateAdminPromotionCode(db, "code-1", { regenerate: true, code: "1GVZALO2026" });
    expect(updated.code).toBe("1GVZALO2026");
    expect((update.mock.calls[0]![0] as { code_hash: string }).code_hash).toBe(hashActivationCode("1GVZALO2026"));
  });

  it("rejects a malformed chosen code and reports a taken one", async () => {
    const { db } = createDb(baseRow);
    await expect(createAdminPromotionCode(db, "admin-1", { name: "x", plan: "pro", durationDays: 30, code: "AB!" })).rejects.toMatchObject({ code: "invalid_input" });
    const taken = { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "23505" } }) }) }) }) } as unknown as SupabaseClient;
    await expect(createAdminPromotionCode(taken, "admin-1", { name: "x", plan: "pro", durationDays: 30, code: "1GVZALO" })).rejects.toMatchObject({ code: "code_taken" });
  });

  it("only accepts regenerate: true", () => {
    expect(() => parseAdminPromotionCodePatch({ regenerate: "yes" })).toThrow();
    expect(parseAdminPromotionCodePatch({ regenerate: true })).toEqual({ regenerate: true });
    expect(() => parseAdminPromotionCodePatch({ code: "1GVZALO" })).toThrow();
    expect(parseAdminPromotionCodePatch({ maxRedemptions: 50 })).toEqual({ maxRedemptions: 50 });
  });
});
