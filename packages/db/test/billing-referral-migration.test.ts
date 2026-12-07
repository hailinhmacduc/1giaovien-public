import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migrationUrl = new URL("../migrations/0084_billing_referrals.sql", import.meta.url);

describe("billing referral migration", () => {
  it("keeps referral codes private and rewards only a paid order", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toContain("create table public.billing_referral_codes");
    expect(sql).toContain("create table public.billing_referral_rewards");
    expect(sql).toContain("referral_code_id");
    expect(sql).toContain("REFERRAL_REWARD_GRANTED");
    expect(sql).toContain("new.status = 'PAID'");
    expect(sql).toMatch(/from public\.billing_orders o[\s\S]*o\.status = 'PAID'/u);
    expect(sql).toMatch(/billing_referral_codes c[\s\S]*for update/u);
    expect(sql).toContain("create trigger billing_grant_referral_reward");
    expect(sql).toContain("unique (referrer_user_id, referred_user_id)");
    expect(sql).toMatch(/revoke all on public\.billing_referral_codes[\s\S]*from public, anon, authenticated/u);
    expect(sql).toMatch(/revoke all on public\.billing_referral_rewards[\s\S]*from public, anon, authenticated/u);
  });
});
