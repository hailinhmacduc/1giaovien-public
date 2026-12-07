import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));

import { getOrCreateReferralCode, getReferralCodeForAppShell } from "../lib/billing/service.js";

type ReferralError = { code: string; message: string };
type ReferralRow = { referrer_user_id: string; code: string };
type WriteRecord = {
  method: "insert" | "upsert";
  row: ReferralRow;
  options?: { onConflict?: string; ignoreDuplicates?: boolean };
};

class ReferralDbHarness {
  readonly rowsByUser = new Map<string, string>();
  readonly ownersByCode = new Map<string, string>();
  readonly reads: string[] = [];
  readonly writes: WriteRecord[] = [];
  hiddenReadsAfterConflict = 0;
  hideExistingReads = 0;
  failGeneratedCodeOnce = false;
  selectError: ReferralError | null = null;

  private visibilityLagArmed = false;

  asClient(): SupabaseClient {
    return { from: (table: string) => this.from(table) } as unknown as SupabaseClient;
  }

  private from(table: string) {
    if (table !== "billing_referral_codes") throw new Error(`Unexpected table ${table}`);
    return {
      select: (_columns: string) => ({
        eq: (_column: string, userId: string) => ({
          maybeSingle: () => this.read(userId),
        }),
      }),
      insert: (row: ReferralRow) => ({
        select: (_columns: string) => ({ single: () => this.write("insert", row) }),
      }),
      upsert: (row: ReferralRow, options?: WriteRecord["options"]) => ({
        select: (_columns: string) => ({ maybeSingle: () => this.write("upsert", row, options) }),
      }),
    };
  }

  private async read(userId: string) {
    this.reads.push(userId);
    if (this.selectError) return { data: null, error: this.selectError };
    if (this.hideExistingReads > 0) {
      this.hideExistingReads -= 1;
      return { data: null, error: null };
    }
    if (this.hiddenReadsAfterConflict > 0 && this.visibilityLagArmed) {
      this.hiddenReadsAfterConflict -= 1;
      return { data: null, error: null };
    }
    const code = this.rowsByUser.get(userId);
    return { data: code ? { code } : null, error: null };
  }

  private async write(method: WriteRecord["method"], row: ReferralRow, options?: WriteRecord["options"]) {
    this.writes.push({ method, row, ...(options ? { options } : {}) });

    if (this.failGeneratedCodeOnce) {
      this.failGeneratedCodeOnce = false;
      return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint billing_referral_codes_code_key" } };
    }

    const existingCode = this.rowsByUser.get(row.referrer_user_id);
    if (existingCode) {
      if (!this.visibilityLagArmed) this.visibilityLagArmed = true;
      if (method === "upsert" && !(options?.onConflict === "referrer_user_id" && options.ignoreDuplicates === true)) {
        this.ownersByCode.delete(existingCode);
        this.rowsByUser.set(row.referrer_user_id, row.code);
        this.ownersByCode.set(row.code, row.referrer_user_id);
        return { data: { code: row.code }, error: null };
      }
      if (method === "upsert") return { data: null, error: null };
      return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint billing_referral_codes_referrer_user_id_key" } };
    }

    if (this.ownersByCode.has(row.code)) {
      return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint billing_referral_codes_code_key" } };
    }

    this.rowsByUser.set(row.referrer_user_id, row.code);
    this.ownersByCode.set(row.code, row.referrer_user_id);
    return { data: { code: row.code }, error: null };
  }
}

describe("getOrCreateReferralCode", () => {
  it("collapses concurrent same-user calls into one create operation and one database write", async () => {
    const harness = new ReferralDbHarness();
    const db = harness.asClient();

    const codes = await Promise.all(Array.from(
      { length: 12 },
      () => getOrCreateReferralCode(db, "teacher-n"),
    ));

    expect(codes[0]).toMatch(/^1GV-[A-Z0-9]{10}$/u);
    expect(codes.every((code) => code === codes[0])).toBe(true);
    expect(new Set(harness.rowsByUser.values())).toEqual(new Set([codes[0] as string]));
    expect(harness.writes).toHaveLength(1);
    expect(harness.reads).toEqual(["teacher-n"]);
  });

  it("removes a resolved single-flight entry so the next call starts a fresh stable-code read", async () => {
    const harness = new ReferralDbHarness();
    const db = harness.asClient();

    const first = await getOrCreateReferralCode(db, "teacher-resolve");
    const second = await getOrCreateReferralCode(db, "teacher-resolve");

    expect(second).toBe(first);
    expect(harness.reads).toEqual(["teacher-resolve", "teacher-resolve"]);
    expect(harness.writes).toHaveLength(1);
  });

  it("keeps concurrent users in separate single-flight operations and results", async () => {
    const harness = new ReferralDbHarness();
    const db = harness.asClient();

    const [first, second] = await Promise.all([
      getOrCreateReferralCode(db, "teacher-a"),
      getOrCreateReferralCode(db, "teacher-b"),
    ]);

    expect(first).toMatch(/^1GV-[A-Z0-9]{10}$/u);
    expect(second).toMatch(/^1GV-[A-Z0-9]{10}$/u);
    expect(second).not.toBe(first);
    expect(harness.reads).toEqual(["teacher-a", "teacher-b"]);
    expect(harness.writes.map((write) => write.row.referrer_user_id).sort()).toEqual(["teacher-a", "teacher-b"]);
    expect(harness.rowsByUser).toEqual(new Map([
      ["teacher-a", first as string],
      ["teacher-b", second as string],
    ]));
  });

  it("keeps an existing account code through a conflict and delayed winner visibility", async () => {
    const harness = new ReferralDbHarness();
    harness.rowsByUser.set("teacher-1", "1GV-EXISTING01");
    harness.ownersByCode.set("1GV-EXISTING01", "teacher-1");
    harness.hideExistingReads = 1;
    harness.hiddenReadsAfterConflict = 3;

    await expect(getOrCreateReferralCode(harness.asClient(), "teacher-1")).resolves.toBe("1GV-EXISTING01");
    expect(harness.rowsByUser.get("teacher-1")).toBe("1GV-EXISTING01");
    expect(harness.writes).toHaveLength(1);
    expect(harness.writes[0]).toMatchObject({
      method: "upsert",
      options: { onConflict: "referrer_user_id", ignoreDuplicates: true },
    });
  });

  it("retries a genuine generated-code collision for a different referrer", async () => {
    const harness = new ReferralDbHarness();
    harness.failGeneratedCodeOnce = true;

    const code = await getOrCreateReferralCode(harness.asClient(), "teacher-1");

    expect(code).toMatch(/^1GV-[A-Z0-9]{10}$/u);
    expect(harness.writes).toHaveLength(2);
    expect(harness.writes[0]?.row.code).not.toBe(harness.writes[1]?.row.code);
  });

  it("returns null when the additive referral table is not migrated yet", async () => {
    const harness = new ReferralDbHarness();
    harness.selectError = { code: "42P01", message: 'relation "billing_referral_codes" does not exist' };

    await expect(getOrCreateReferralCode(harness.asClient(), "teacher-1")).resolves.toBeNull();
    expect(harness.writes).toHaveLength(0);
  });

  it("removes a rejected single-flight entry so a later operation can retry successfully", async () => {
    const harness = new ReferralDbHarness();
    const error = { code: "57014", message: "statement timeout" };
    harness.selectError = error;
    const db = harness.asClient();

    await expect(getOrCreateReferralCode(db, "teacher-reject")).rejects.toBe(error);
    harness.selectError = null;
    await expect(getOrCreateReferralCode(db, "teacher-reject")).resolves.toMatch(/^1GV-[A-Z0-9]{10}$/u);

    expect(harness.reads).toEqual(["teacher-reject", "teacher-reject"]);
    expect(harness.writes).toHaveLength(1);
  });

  it("keeps the authenticated app shell usable when referral code creation is unavailable", async () => {
    const harness = new ReferralDbHarness();
    harness.selectError = { code: "57014", message: "statement timeout" };
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(getReferralCodeForAppShell(harness.asClient(), "teacher-shell")).resolves.toBeNull();

    expect(errorLog).toHaveBeenCalledWith(
      "App shell referral code unavailable",
      { code: "57014" },
    );
    errorLog.mockRestore();
  });
});
