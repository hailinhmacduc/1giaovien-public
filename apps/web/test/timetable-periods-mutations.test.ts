import { beforeEach, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { countEntriesInPositions, replacePeriods } from "../lib/timetable/mutations.js";

type Row = Record<string, unknown>;

/**
 * `timetable_entries.period_id` is `ON DELETE CASCADE` off `timetable_periods`,
 * so `replacePeriods` and `countEntriesInPositions` exist specifically to stop
 * a period edit from cascade-deleting a teacher's whole timetable. This harness
 * models just enough of the two tables to exercise that: `timetable_periods`
 * (id, position) drives the update/insert/delete split, `timetable_entries`
 * (id, period_id) backs the entry count.
 *
 * Every call — `.eq()`, `.in()` — records itself into `filters` before the
 * chain resolves, so a test can assert exactly which columns a write was
 * scoped by (never an unfiltered delete, always `owner_user_id`, …).
 */
class PeriodsMutationsHarness {
  periods: Row[];
  entries: Row[];
  calls: Array<{ table: string; verb: string; payload?: unknown; filters: Row }> = [];

  constructor(init: { periods?: Row[]; entries?: Row[] } = {}) {
    this.periods = init.periods ?? [];
    this.entries = init.entries ?? [];
  }

  asClient(): SupabaseClient {
    return { from: (table: string) => this.from(table) } as unknown as SupabaseClient;
  }

  private from(table: string) {
    if (table === "timetable_periods") return this.periodsTable();
    if (table === "timetable_entries") return this.entriesTable();
    throw new Error(`unexpected table ${table}`);
  }

  /** A single chainable, thenable query. `.eq`/`.in` accumulate filters and
   *  return the same chain; `.then` records the call and resolves via `compute`. */
  private query(table: string, verb: string, payload: unknown, compute: (filters: Row) => Row) {
    const filters: Row = {};
    const chain: Row = {
      eq: (column: string, value: unknown) => { filters[column] = value; return chain; },
      in: (column: string, value: unknown) => { filters[`${column}__in`] = value; return chain; },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        this.calls.push({ table, verb, payload, filters: { ...filters } });
        return Promise.resolve(compute(filters)).then(resolve, reject);
      },
    };
    return chain;
  }

  private periodsTable() {
    return {
      select: (_columns: string) => this.query("timetable_periods", "select", undefined, (filters) => {
        const inPositions = filters["position__in"] as number[] | undefined;
        const rows = inPositions
          ? this.periods.filter((row) => inPositions.includes(Number(row.position)))
          : this.periods;
        return { data: rows, error: null };
      }),
      update: (payload: Row) => this.query("timetable_periods", "update", payload, () => ({ error: null })),
      insert: (payload: Row) => this.query("timetable_periods", "insert", payload, () => ({ error: null })),
      delete: () => this.query("timetable_periods", "delete", undefined, () => ({ error: null })),
    };
  }

  private entriesTable() {
    return {
      select: (_columns: string, _options?: unknown) => this.query("timetable_entries", "select", undefined, (filters) => {
        const inIds = filters["period_id__in"] as string[] | undefined;
        const count = inIds
          ? this.entries.filter((row) => inIds.includes(String(row.period_id))).length
          : this.entries.length;
        return { data: [], error: null, count };
      }),
    };
  }
}

function callsOf(harness: PeriodsMutationsHarness, table: string, verb: string) {
  return harness.calls.filter((call) => call.table === table && call.verb === verb);
}

const BASE_PERIOD = { session: "morning" as const, label: "Tiết", startTime: "07:00", endTime: "07:45" };

describe("replacePeriods", () => {
  let harness: PeriodsMutationsHarness;
  beforeEach(() => { harness = new PeriodsMutationsHarness(); });

  it("editing a period's label or time updates in place and issues no delete at all", async () => {
    harness.periods = [{ id: "pid-1", position: 1 }];

    const result = await replacePeriods(harness.asClient(), "u1", [
      { position: 1, session: "morning", label: "Tiết Một (sửa)", startTime: "07:05", endTime: "07:50" },
    ]);

    expect(callsOf(harness, "timetable_periods", "update")).toHaveLength(1);
    expect(callsOf(harness, "timetable_periods", "update")[0]).toMatchObject({
      payload: { label: "Tiết Một (sửa)", start_time: "07:05", end_time: "07:50" },
      filters: { owner_user_id: "u1", id: "pid-1" },
    });
    expect(callsOf(harness, "timetable_periods", "insert")).toHaveLength(0);
    expect(callsOf(harness, "timetable_periods", "delete")).toHaveLength(0);
    expect(result.removedPositions).toEqual([]);
  });

  it("adding a position inserts only that one and updates the rest", async () => {
    harness.periods = [{ id: "pid-1", position: 1 }, { id: "pid-2", position: 2 }];

    const result = await replacePeriods(harness.asClient(), "u1", [
      { position: 1, ...BASE_PERIOD },
      { position: 2, ...BASE_PERIOD },
      { position: 3, ...BASE_PERIOD },
    ]);

    expect(callsOf(harness, "timetable_periods", "update")).toHaveLength(2);
    const inserts = callsOf(harness, "timetable_periods", "insert");
    expect(inserts).toHaveLength(1);
    expect(inserts[0]?.payload).toMatchObject({ owner_user_id: "u1", position: 3 });
    expect(callsOf(harness, "timetable_periods", "delete")).toHaveLength(0);
    expect(result.removedPositions).toEqual([]);
  });

  it("removing a position deletes only that position, never unfiltered", async () => {
    harness.periods = [{ id: "pid-1", position: 1 }, { id: "pid-2", position: 2 }];

    const result = await replacePeriods(harness.asClient(), "u1", [{ position: 1, ...BASE_PERIOD }]);

    const deletes = callsOf(harness, "timetable_periods", "delete");
    expect(deletes).toHaveLength(1);
    // The scoping columns must both be present — an unfiltered delete would
    // cascade every entry attached to every one of this teacher's periods.
    expect(deletes[0]?.filters).toEqual({ owner_user_id: "u1", "position__in": [2] });
    expect(result.removedPositions).toEqual([2]);
  });
});

describe("countEntriesInPositions", () => {
  it("returns 0 for an empty list without querying", async () => {
    const harness = new PeriodsMutationsHarness();
    const count = await countEntriesInPositions(harness.asClient(), "u1", []);
    expect(count).toBe(0);
    expect(harness.calls).toHaveLength(0);
  });

  it("otherwise reads .count from the matching entries", async () => {
    const harness = new PeriodsMutationsHarness({
      periods: [{ id: "pid-9", position: 5 }],
      entries: [
        { id: "en1", period_id: "pid-9" },
        { id: "en2", period_id: "pid-9" },
        { id: "en3", period_id: "pid-other" },
      ],
    });

    const count = await countEntriesInPositions(harness.asClient(), "u1", [5]);

    expect(count).toBe(2);
  });

  it("returns 0 when no period exists at the given positions, without querying entries", async () => {
    const harness = new PeriodsMutationsHarness({ periods: [] });
    const count = await countEntriesInPositions(harness.asClient(), "u1", [9]);
    expect(count).toBe(0);
    expect(callsOf(harness, "timetable_entries", "select")).toHaveLength(0);
  });
});
