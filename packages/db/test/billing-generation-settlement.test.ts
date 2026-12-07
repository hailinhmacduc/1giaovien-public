import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../migrations/0086_lesson_generation_quota_settlement.sql", import.meta.url),
  "utf8",
);

describe("lesson generation quota settlement migration", () => {
  it("uses the run identity and preserves completed reservations", () => {
    expect(migration).toMatch(/billing_refund_lesson_generation_quota\(\s*p_generation_run_id uuid\s*\)/u);
    expect(migration).toMatch(/generation_run\.status = 'completed'/u);
    expect(migration).toMatch(/generation_run\.idempotency_key/u);
    expect(migration).toMatch(/e\.event_type = 'CONSUME'/u);
    expect(migration).toMatch(/refund_key := 'refund:' \|\| original\.idempotency_key/u);
  });

  it("keeps the settlement RPC outside client roles", () => {
    expect(migration).toMatch(/revoke all on function public\.billing_refund_lesson_generation_quota\(uuid\)\s+from public, anon, authenticated/u);
    expect(migration).toMatch(/grant execute on function public\.billing_refund_lesson_generation_quota\(uuid\)\s+to service_role, postgres/u);
  });
});
