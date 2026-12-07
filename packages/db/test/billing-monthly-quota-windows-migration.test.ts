import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migrationUrl = new URL("../migrations/0154_billing_monthly_quota_windows.sql", import.meta.url);

describe("billing monthly quota windows migration", () => {
  it("splits every subscription into anchored monthly windows, not only ANNUAL ones", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).not.toMatch(/for month_offset in 0\.\.11/u);
    expect(sql).toMatch(/billing_month_anchor\(sub\.current_period_start, month_count \+ 1\)\s*<= sub\.current_period_end \+ interval '1 day'/u);
    // The leftover shorter than a month is folded into the last window.
    expect(sql).toMatch(/when month_offset = month_count - 1 then sub\.current_period_end/u);
  });

  it("reopens windows of the current schedule and closes stale ones", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toMatch(/on conflict \(subscription_id, period_start\) do update\s+set period_end = excluded\.period_end, status = 'ACTIVE'/u);
    expect(sql).toMatch(/set status = 'CLOSED'[\s\S]*period_start <> all \(window_starts\)/u);
  });

  it("keeps cycle, price, source and scheduled changes when an Admin only moves dates", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toContain("billing_cycle = case when s.plan_id = excluded.plan_id then s.billing_cycle else excluded.billing_cycle end");
    expect(sql).toContain("price_id = case when s.plan_id = excluded.plan_id then s.price_id else excluded.price_id end");
    expect(sql).toContain("activation_source = case when s.plan_id = excluded.plan_id then s.activation_source else 'MANUAL' end");
    expect(sql).toMatch(/scheduled_plan_id = case when s\.plan_id = excluded\.plan_id or s\.scheduled_order_id is not null/u);
  });

  it("backfills running subscriptions", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toMatch(/select public\.billing_initialize_subscription_period\(s\.id\)[\s\S]*status in \('ACTIVE', 'PAST_DUE'\)/u);
  });
});
