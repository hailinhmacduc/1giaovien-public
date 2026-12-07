import { beforeEach, describe, expect, it, vi } from "vitest";
import { planEntryDelete, planEntryEdit, type TimetableEntry } from "@soanday/domain";
import { applyEntryWritePlan } from "../lib/timetable/mutations.js";

const ENTRY: TimetableEntry = {
  id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1", periodSpan: 1,
  kind: "lesson", title: "Toán", subjectId: null, subjectLabel: "Toán",
  classLabel: "6A1", room: "101", note: null,
  effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
};

/** Records every call so the test can assert the exact write sequence. */
function fakeDb() {
  const calls: Array<{ table: string; verb: string; payload: unknown; filters: Record<string, unknown> }> = [];

  const builder = (table: string, verb: string, payload: unknown) => {
    const filters: Record<string, unknown> = {};
    const chain: Record<string, unknown> = {
      eq(column: string, value: unknown) { filters[column] = value; return chain; },
      gte(column: string, value: unknown) { filters[`${column}>=`] = value; return chain; },
      select() { return chain; },
      single: async () => ({ data: { id: "e2" }, error: null }),
      then(resolve: (value: { data: null; error: null }) => unknown) {
        calls.push({ table, verb, payload, filters });
        return Promise.resolve({ data: null, error: null }).then(resolve);
      },
    };
    // `insert(...).select(...).single()` must also record the call.
    const original = chain.single as () => Promise<unknown>;
    chain.single = async () => { calls.push({ table, verb, payload, filters }); return original(); };
    return chain;
  };

  const db = {
    from(table: string) {
      return {
        update: (payload: unknown) => builder(table, "update", payload),
        insert: (payload: unknown) => builder(table, "insert", payload),
        delete: () => builder(table, "delete", null),
        upsert: (payload: unknown) => builder(table, "upsert", payload),
      };
    },
  };

  return { db: db as never, calls };
}

/** Indexed access under noUncheckedIndexedAccess. Throws by index so a missing
 *  write names itself instead of surfacing as toMatchObject-on-undefined. */
function call(harness: ReturnType<typeof fakeDb>, index: number) {
  const entry = harness.calls[index];
  if (!entry) throw new Error(`expected a write at index ${index}, saw ${harness.calls.length}`);
  return entry;
}

describe("entry write plans reach the database", () => {
  let harness: ReturnType<typeof fakeDb>;
  beforeEach(() => { harness = fakeDb(); });

  it("scope=one writes exactly one override and touches no entry", async () => {
    const ops = planEntryEdit({ entry: ENTRY, scope: "one", date: "2026-10-05", patch: { room: "205" } });
    await applyEntryWritePlan(harness.db, "u1", ENTRY, ops);

    expect(harness.calls).toHaveLength(1);
    expect(call(harness, 0).table).toBe("timetable_overrides");
    expect(call(harness, 0).verb).toBe("upsert");
    expect(call(harness, 0).payload).toMatchObject({
      entry_id: "e1", occurs_on: "2026-10-05", action: "modified", room: "205", owner_user_id: "u1",
    });
  });

  it("tiết đôi: 'chỉ buổi này' ghi số tiết lên ngoại lệ, 'từ buổi này' mang số tiết sang mẫu mới", async () => {
    await applyEntryWritePlan(harness.db, "u1", ENTRY,
      planEntryEdit({ entry: ENTRY, scope: "one", date: "2026-10-05", patch: { periodSpan: 2 } }));
    expect(call(harness, 0).payload).toMatchObject({ action: "modified", period_span: 2 });

    const doubled: TimetableEntry = { ...ENTRY, periodSpan: 2 };
    const future = fakeDb();
    await applyEntryWritePlan(future.db, "u1", doubled,
      planEntryEdit({ entry: doubled, scope: "future", date: "2026-10-05", patch: { room: "205" } }));
    // Mẫu tách ra phải giữ nguyên tiết đôi, không lặng lẽ về tiết đơn.
    expect(future.calls[1]?.payload).toMatchObject({ period_span: 2, room: "205" });
  });

  it("scope=future truncates, inserts, then reassigns — in that order", async () => {
    const ops = planEntryEdit({ entry: ENTRY, scope: "future", date: "2026-10-05", patch: { room: "205" } });
    await applyEntryWritePlan(harness.db, "u1", ENTRY, ops);

    expect(harness.calls.map((entry) => `${entry.table}:${entry.verb}`)).toEqual([
      "timetable_entries:update",
      "timetable_entries:insert",
      "timetable_overrides:update",
    ]);
    expect(call(harness, 0).payload).toMatchObject({ effective_to: "2026-10-04" });
    expect(call(harness, 1).payload).toMatchObject({ effective_from: "2026-10-05", room: "205", title: "Toán" });
    expect(call(harness, 2).payload).toMatchObject({ entry_id: "e2" });
    expect(call(harness, 2).filters).toMatchObject({ "occurs_on>=": "2026-10-05" });
  });

  it("a cancelled override never carries a move target", async () => {
    const ops = planEntryDelete({ entry: ENTRY, scope: "one", date: "2026-10-05" });
    await applyEntryWritePlan(harness.db, "u1", ENTRY, ops);
    expect(call(harness, 0).payload).toMatchObject({
      action: "cancelled", moved_to_date: null, moved_to_period_id: null,
    });
  });

  it("scope=all deletes the pattern outright", async () => {
    const ops = planEntryDelete({ entry: ENTRY, scope: "all", date: "2026-10-05" });
    await applyEntryWritePlan(harness.db, "u1", ENTRY, ops);
    expect(harness.calls).toHaveLength(1);
    expect(call(harness, 0)).toMatchObject({ table: "timetable_entries", verb: "delete" });
  });
});
