import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import {
  AdminTrialCampaignServiceError,
  createAdminTrialCampaign,
  deleteAdminTrialCampaign,
  getAdminTrialCampaign,
  listAdminTrialCampaigns,
  parseAdminTrialCampaignCreateInput,
  revokeAdminTrialCampaign,
} from "../lib/admin/admin-trial-campaign-service.js";
import { decryptActivationCode, encryptActivationCode, resetActivationCodeSecretKeyCache } from "../lib/admin/activation-code-secret.js";

const actorId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const campaignRow = {
  id: campaignId,
  name: "Dùng thử tháng 9",
  plan: "lite",
  duration_days: 30,
  code_count: 3,
  status: "active",
  created_at: "2026-08-30T00:00:00.000Z",
  created_by: actorId,
  expires_at: null,
  revoked_at: null,
  revoked_by: null,
};

function createDb() {
  const rpc = vi.fn().mockResolvedValue({ data: campaignRow, error: null });
  const from = vi.fn((table: string) => {
    if (table === "trial_campaigns") {
      return {
        select: vi.fn(() => ({
          order: vi.fn(() => ({ range: vi.fn().mockResolvedValue({ data: [campaignRow], error: null, count: 1 }) })),
          eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({ data: campaignRow, error: null }) })),
        })),
        update: vi.fn(() => ({ eq: vi.fn(() => ({ select: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: campaignRow, error: null }) })) })) })),
      };
    }
    return {
      select: vi.fn(() => ({
        in: vi.fn().mockResolvedValue({ data: [{ campaign_id: campaignId, status: "available" }, { campaign_id: campaignId, status: "redeemed" }, { campaign_id: campaignId, status: "revoked" }], error: null }),
        eq: vi.fn(() => ({ order: vi.fn(() => ({ range: vi.fn().mockResolvedValue({ data: [], error: null, count: 0 }) })) })),
      })),
    };
  });
  return { db: { from, rpc, auth: { admin: { getUserById: vi.fn() } } } as unknown as SupabaseClient, from, rpc };
}

function withSecretKey(value: string | undefined): void {
  if (value === undefined) delete process.env.ACTIVATION_CODE_SECRET_KEY;
  else process.env.ACTIVATION_CODE_SECRET_KEY = value;
  resetActivationCodeSecretKeyCache();
}

/** Detail reads walk select -> eq -> order, unlike the paginated list mock. */
function createDetailDb(codeRows: Array<Record<string, unknown>>) {
  const from = vi.fn((table: string) => {
    if (table === "trial_campaigns") {
      return { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn().mockResolvedValue({ data: campaignRow, error: null }) })) })) };
    }
    return { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn().mockResolvedValue({ data: codeRows, error: null }) })) })) };
  });
  return { from, auth: { admin: { getUserById: vi.fn() } } } as unknown as SupabaseClient;
}

afterEach(() => withSecretKey(undefined));

describe("admin trial campaign service", () => {
  it("validates the campaign input and quantity limit", () => {
    expect(parseAdminTrialCampaignCreateInput({ name: "  Dùng thử  ", plan: "lite", durationDays: 30, codeCount: 100, expiresAt: null })).toEqual({ name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 100, expiresAt: null });
    expect(() => parseAdminTrialCampaignCreateInput({ name: "", plan: "lite", durationDays: 30, codeCount: 1 })).toThrowError(new AdminTrialCampaignServiceError("invalid_input"));
    expect(() => parseAdminTrialCampaignCreateInput({ name: "Trial", plan: "lite", durationDays: 30, codeCount: 1001 })).toThrowError(new AdminTrialCampaignServiceError("invalid_input"));
  });

  it("creates unique hashes atomically and returns plaintext only from the create result", async () => {
    const { db, rpc } = createDb();
    const result = await createAdminTrialCampaign(db, actorId, { name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 3, expiresAt: null });

    expect(rpc).toHaveBeenCalledWith("create_trial_activation_campaign", expect.objectContaining({ p_created_by: actorId, p_code_count: 3, p_plan: "lite", p_code_hashes: expect.arrayContaining([expect.stringMatching(/^[a-f0-9]{64}$/)]) }));
    expect(result.codes).toHaveLength(3);
    expect(new Set(result.codes.map((code) => code.codeHash)).size).toBe(3);
    expect(result.codes.every((code) => /^1GV-LITE-[A-F0-9]{18}$/u.test(code.code))).toBe(true);
    expect(result.campaign.availableCount).toBe(3);
    expect(JSON.stringify(result.campaign)).not.toContain("1GV-");
  });

  it("maps aggregate counts and revokes through the atomic campaign RPC", async () => {
    const { db, rpc } = createDb();
    await expect(listAdminTrialCampaigns(db, { page: 1, pageSize: 20 })).resolves.toMatchObject({ campaigns: [expect.objectContaining({ totalCount: 3, availableCount: 1, redeemedCount: 1, revokedCount: 1 })], total: 1 });
    await expect(revokeAdminTrialCampaign(db, actorId, campaignId)).resolves.toEqual(expect.objectContaining({ id: campaignId, status: "active" }));
    expect(rpc).toHaveBeenCalledWith("revoke_trial_activation_campaign", { p_campaign_id: campaignId, p_actor_id: actorId });
  });

  it("stores an encrypted copy of every code so it stays copyable after the create session", async () => {
    withSecretKey("a".repeat(64));
    const { db, rpc } = createDb();
    const result = await createAdminTrialCampaign(db, actorId, { name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 3, expiresAt: null });

    const secrets = rpc.mock.calls[0]![1]!.p_code_secrets as Array<string | null>;
    expect(secrets).toHaveLength(3);
    // Positional pairing matters: the migration inserts secret N against hash N.
    expect(secrets.map((secret) => decryptActivationCode(secret))).toEqual(result.codes.map((code) => code.code));
    expect(secrets.every((secret) => !secret?.includes("1GV-"))).toBe(true);
  });

  it("sends null secrets and keeps creating codes when no encryption key is configured", async () => {
    withSecretKey(undefined);
    const { db, rpc } = createDb();
    const result = await createAdminTrialCampaign(db, actorId, { name: "Dùng thử", plan: "lite", durationDays: 30, codeCount: 2, expiresAt: null });

    expect(result.codes).toHaveLength(2);
    expect(rpc.mock.calls[0]![1]!.p_code_secrets).toEqual([null, null]);
  });

  it("decrypts stored codes on read and leaves legacy hash-only codes uncopyable", async () => {
    withSecretKey("a".repeat(64));
    const stored = "1GV-LITE-ABCDEF0900000000";
    const db = createDetailDb([
      { code_hash: "a".repeat(64), code_secret: encryptActivationCode(stored), plan: "lite", duration_days: 30, status: "available", created_at: "2026-08-30T00:00:00.000Z", expires_at: null, redeemed_at: null, redeemed_by: null },
      { code_hash: "b".repeat(64), code_secret: null, plan: "lite", duration_days: 30, status: "available", created_at: "2026-08-30T00:00:00.000Z", expires_at: null, redeemed_at: null, redeemed_by: null },
    ]);

    const detail = await getAdminTrialCampaign(db, campaignId);
    expect(detail.codes.map((code) => code.code)).toEqual([stored, null]);
    // The masked label is what the console shows; the plaintext rides alongside.
    expect(detail.codes[0]!.codeLabel).toBe(`Mã ••••${"a".repeat(8)}`);
    await expect(getAdminTrialCampaign(db, campaignId, { q: "ABCDEF0900000000" })).resolves.toMatchObject({ total: 1 });
  });

  it("lists unused codes first so redeemed ones fall to the last pages", async () => {
    const row = (hash: string, status: string, createdAt: string) => ({ code_hash: hash.repeat(64), code_secret: null, plan: "lite", duration_days: 30, status, created_at: createdAt, expires_at: null, redeemed_at: status === "redeemed" ? createdAt : null, redeemed_by: null });
    const db = createDetailDb([
      row("a", "redeemed", "2026-09-05T00:00:00.000Z"),
      row("b", "available", "2026-09-04T00:00:00.000Z"),
      row("c", "revoked", "2026-09-03T00:00:00.000Z"),
      row("d", "available", "2026-09-02T00:00:00.000Z"),
    ]);

    const detail = await getAdminTrialCampaign(db, campaignId);
    expect(detail.codes.map((code) => code.status)).toEqual(["available", "available", "revoked", "redeemed"]);
    // Newest-first still holds inside a status group.
    expect(detail.codes.slice(0, 2).map((code) => code.createdAt)).toEqual(["2026-09-04T00:00:00.000Z", "2026-09-02T00:00:00.000Z"]);
    // Paging must not leak a redeemed code onto the first page.
    await expect(getAdminTrialCampaign(db, campaignId, { page: 1, pageSize: 2 })).resolves.toMatchObject({ codes: [expect.objectContaining({ status: "available" }), expect.objectContaining({ status: "available" })] });
  });

  it("hard-deletes through the RPC and keeps redeemed codes for the audit trail", async () => {
    const { db, rpc } = createDb();
    rpc.mockResolvedValueOnce({ data: [{ deleted_code_count: 5, kept_code_count: 2 }], error: null });
    await expect(deleteAdminTrialCampaign(db, campaignId)).resolves.toEqual({ id: campaignId, deletedCodeCount: 5, keptCodeCount: 2 });
    expect(rpc).toHaveBeenCalledWith("delete_trial_activation_campaign", { p_campaign_id: campaignId });

    rpc.mockResolvedValueOnce({ data: null, error: { code: "P0001" } });
    await expect(deleteAdminTrialCampaign(db, campaignId)).rejects.toThrowError(new AdminTrialCampaignServiceError("not_found"));
    await expect(deleteAdminTrialCampaign(db, "not-a-uuid")).rejects.toThrowError(new AdminTrialCampaignServiceError("invalid_input"));
  });
});
