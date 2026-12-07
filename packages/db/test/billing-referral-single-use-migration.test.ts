import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migrationUrl = new URL("../migrations/0123_referral_single_use_per_account.sql", import.meta.url);

describe("single-use referral migration", () => {
  it("enforces one referred account and serializes reward grants by referred account", async () => {
    const sql = await readFile(migrationUrl, "utf8");

    expect(sql).toMatch(/create unique index(?: if not exists)?\s+billing_referral_rewards_referred_user_unique\s+on public\.billing_referral_rewards \(referred_user_id\)/iu);
    expect(sql).toMatch(/from auth\.users\s+where id = order_user_id\s+for update/iu);
    expect(sql).toMatch(/r\.referred_user_id\s*=\s*order_user_id/iu);
    expect(sql).toContain("create or replace function public.billing_grant_referral_reward");
  });
});
