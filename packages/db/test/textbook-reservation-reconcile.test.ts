import { describe, expect, it, vi } from "vitest";

// @ts-ignore Plain ESM operational script.
import { reconcileExpiredTextbookReservations } from "../scripts/textbook-reservation-reconcile.mjs";

describe("textbook reservation reconciliation", () => {
  it("uses the database clock and locks exact expired reservations before abandonment", async () => {
    const queries: string[] = [];
    const database = { query: vi.fn(async (sql: string) => {
      queries.push(sql);
      return /returning file\.id/iu.test(sql) ? { rows: [{ id: "11111111-1111-4111-8111-111111111111" }] } : { rows: [] };
    }) };
    await expect(reconcileExpiredTextbookReservations(database, { apply: true, limit: 10 })).resolves.toEqual({
      candidates: ["11111111-1111-4111-8111-111111111111"],
      abandoned: ["11111111-1111-4111-8111-111111111111"],
    });
    expect(queries.join("\n")).toMatch(/clock_timestamp\(\)[\s\S]*for update skip locked[\s\S]*reservation_expired/iu);
  });
});
