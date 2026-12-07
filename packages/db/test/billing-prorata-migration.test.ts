import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const migrationUrl = new URL("../migrations/0124_prorata_plan_changes.sql", import.meta.url);

describe("billing prorata migration", () => {
  it("persists the paid value that funds a prepaid period", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toContain("add column if not exists paid_amount bigint");
    expect(sql).toContain("billing_order_id uuid");
    expect(sql).toContain("update public.subscription_periods");
  });

  it("converts unused source value into target-plan time inside activation", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toMatch(/remaining_seconds[\s\S]*source_paid_amount[\s\S]*target_cycle_seconds/u);
    expect(sql).toMatch(/target_period_end[\s\S]*credit_seconds[\s\S]*interval '1 second'/u);
    expect(sql).toMatch(/target_cycle_end[\s\S]*interval '1 year'/u);
    expect(sql).toContain("else effective_paid_at + interval '1 month'");
  });

  it("keeps lower-plan changes scheduled and records paid periods when applied", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    expect(sql).toMatch(/start_next_period[\s\S]*target_rank > old_rank/u);
    expect(sql).toMatch(/scheduled_source = 'PAYMENT'/u);
    expect(sql).toMatch(/billing_order_id = row_item\.scheduled_order_id/u);
  });
});
