import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("reusable promotion-code migration contract", () => {
  it("keeps reusable code metadata and one-redemption-per-account ledger server-owned", async () => {
    const migration = await readFile(new URL("../migrations/0175_reusable_promotion_codes.sql", import.meta.url), "utf8");
    expect(migration).toContain("create table public.account_promotion_codes");
    expect(migration).toContain("create table public.account_promotion_grants");
    expect(migration).toContain("create table public.account_promotion_redemptions");
    expect(migration).toContain("unique (code_id, user_id)");
    expect(migration).toContain("create or replace function public.redeem_account_promotion_code");
    expect(migration).toContain("promotion_account_not_activated");
    expect(migration).toContain("promotion_code_already_used");
    expect(migration).toContain("revoke all on table public.account_promotion_codes from public, anon, authenticated");
  });
});
