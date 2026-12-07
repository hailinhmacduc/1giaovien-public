import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_PERIODS, ensureTimetableBootstrap } from "../lib/timetable/defaults.js";

type Row = Record<string, unknown>;
type FakeError = { code: string; message: string };

/**
 * Models the two-table bootstrap race: a teacher's first two page loads can
 * run concurrently, both see an empty select, and both try to insert.
 * Migration 0138's `timetable_terms_one_current_idx` (partial unique on
 * owner_user_id where is_current) and `timetable_periods_owner_position_key`
 * (owner_user_id, position) let only one insert win — the loser gets 23505.
 *
 * `termInsertError` / `periodsInsertError` configure the loser's insert
 * response. `winnerTerm` / `winnerPeriods` are what the concurrent winner's
 * commit left behind: the fake makes them visible to the very next select,
 * exactly like a real unique-violation retry would observe.
 */
class BootstrapHarness {
  terms: Row[];
  periods: Row[];
  insertCalls: string[] = [];
  selectCalls: string[] = [];

  termInsertError: FakeError | null = null;
  winnerTerm: Row | null = null;
  periodsInsertError: FakeError | null = null;
  winnerPeriods: Row[] = [];

  constructor(initial: { terms?: Row[]; periods?: Row[] } = {}) {
    this.terms = initial.terms ?? [];
    this.periods = initial.periods ?? [];
  }

  asClient(): SupabaseClient {
    return { from: (table: string) => this.from(table) } as unknown as SupabaseClient;
  }

  private from(table: string) {
    if (table === "timetable_terms") return this.termsTable();
    if (table === "timetable_periods") return this.periodsTable();
    throw new Error(`unexpected table ${table}`);
  }

  private termsTable() {
    return {
      select: (_columns: string) => ({
        eq: (_column: string, _userId: string) => ({
          order: (_column2: string, _options: unknown) => {
            this.selectCalls.push("timetable_terms");
            return Promise.resolve({ data: this.terms, error: null });
          },
        }),
      }),
      insert: (row: Row) => ({
        select: (_columns: string) => ({
          single: () => {
            this.insertCalls.push("timetable_terms");
            if (this.termInsertError) {
              const error = this.termInsertError;
              this.termInsertError = null;
              if (this.winnerTerm) this.terms = [this.winnerTerm];
              return Promise.resolve({ data: null, error });
            }
            const inserted = { id: "term-1", ...row };
            this.terms = [inserted];
            return Promise.resolve({ data: inserted, error: null });
          },
        }),
      }),
    };
  }

  private periodsTable() {
    return {
      select: (_columns: string) => ({
        eq: (_column: string, _userId: string) => ({
          order: (_column2: string, _options: unknown) => {
            this.selectCalls.push("timetable_periods");
            return Promise.resolve({ data: this.periods, error: null });
          },
        }),
      }),
      insert: (rows: Row[]) => ({
        select: (_columns: string) => {
          this.insertCalls.push("timetable_periods");
          if (this.periodsInsertError) {
            const error = this.periodsInsertError;
            this.periodsInsertError = null;
            if (this.winnerPeriods.length > 0) this.periods = this.winnerPeriods;
            return Promise.resolve({ data: null, error });
          }
          const inserted = rows.map((row, index) => ({ id: `period-${index + 1}`, ...row }));
          this.periods = inserted;
          return Promise.resolve({ data: inserted, error: null });
        },
      }),
    };
  }
}

const TODAY = "2026-09-08";

const EXPECTED_SEEDED_PERIODS = DEFAULT_PERIODS.map((period, index) => ({
  id: `period-${index + 1}`,
  ...period,
}));

describe("ensureTimetableBootstrap", () => {
  it("first visit, no race: seeds a term and the eight default periods", async () => {
    const harness = new BootstrapHarness();
    const result = await ensureTimetableBootstrap(harness.asClient(), "teacher-1", TODAY);

    expect(result.terms).toEqual([{
      id: "term-1",
      name: "Học kỳ I (2026 - 2027)",
      schoolYear: "2026 - 2027",
      startDate: "2026-09-01",
      endDate: "2027-01-15",
      isCurrent: true,
    }]);
    expect(result.periods).toEqual(EXPECTED_SEEDED_PERIODS);
    expect(harness.insertCalls).toEqual(["timetable_terms", "timetable_periods"]);
  });

  it("term insert loses the race: recovers by re-reading instead of throwing", async () => {
    const seededPeriods = EXPECTED_SEEDED_PERIODS;
    const harness = new BootstrapHarness({ periods: seededPeriods });
    harness.termInsertError = { code: "23505", message: "duplicate key value violates unique constraint timetable_terms_one_current_idx" };
    harness.winnerTerm = {
      id: "term-winner",
      owner_user_id: "teacher-1",
      name: "Học kỳ I (2026 - 2027)",
      school_year: "2026 - 2027",
      start_date: "2026-09-01",
      end_date: "2027-01-15",
      is_current: true,
    };

    const result = await ensureTimetableBootstrap(harness.asClient(), "teacher-1", TODAY);

    expect(result.terms).toEqual([{
      id: "term-winner",
      name: "Học kỳ I (2026 - 2027)",
      schoolYear: "2026 - 2027",
      startDate: "2026-09-01",
      endDate: "2027-01-15",
      isCurrent: true,
    }]);
    // Chỉ một lần insert (thua cuộc đua); select terms chạy 2 lần — đọc đầu
    // (rỗng) và đọc lại sau khi insert vấp 23505.
    expect(harness.insertCalls).toEqual(["timetable_terms"]);
    expect(harness.selectCalls.filter((table) => table === "timetable_terms")).toHaveLength(2);
  });

  it("periods insert loses the race: recovers by re-reading instead of throwing", async () => {
    const existingTerm: Row = {
      id: "term-existing",
      owner_user_id: "teacher-1",
      name: "Học kỳ I (2026 - 2027)",
      school_year: "2026 - 2027",
      start_date: "2026-09-01",
      end_date: "2027-01-15",
      is_current: true,
    };
    const harness = new BootstrapHarness({ terms: [existingTerm] });
    harness.periodsInsertError = { code: "23505", message: "duplicate key value violates unique constraint timetable_periods_owner_position_key" };
    harness.winnerPeriods = DEFAULT_PERIODS.map((period, index) => ({
      id: `period-winner-${index + 1}`,
      owner_user_id: "teacher-1",
      position: period.position,
      label: period.label,
      start_time: period.startTime,
      end_time: period.endTime,
    }));

    const result = await ensureTimetableBootstrap(harness.asClient(), "teacher-1", TODAY);

    expect(result.periods).toEqual(
      DEFAULT_PERIODS.map((period, index) => ({ id: `period-winner-${index + 1}`, ...period })),
    );
    expect(harness.insertCalls).toEqual(["timetable_periods"]);
    expect(harness.selectCalls.filter((table) => table === "timetable_periods")).toHaveLength(2);
  });

  it("a non-23505 insert error still propagates", async () => {
    const harness = new BootstrapHarness();
    harness.termInsertError = { code: "42501", message: "permission denied for table timetable_terms" };

    await expect(ensureTimetableBootstrap(harness.asClient(), "teacher-1", TODAY))
      .rejects.toMatchObject({ code: "42501" });
    // Không phải 23505 nên không có chuyện đọc lại — chỉ một lần select ban đầu.
    expect(harness.selectCalls.filter((table) => table === "timetable_terms")).toHaveLength(1);
  });

  it("already bootstrapped: no insert is attempted at all", async () => {
    const harness = new BootstrapHarness({
      terms: [{
        id: "term-existing", owner_user_id: "teacher-1", name: "Học kỳ I (2026 - 2027)",
        school_year: "2026 - 2027", start_date: "2026-09-01", end_date: "2027-01-15", is_current: true,
      }],
      periods: EXPECTED_SEEDED_PERIODS,
    });

    const result = await ensureTimetableBootstrap(harness.asClient(), "teacher-1", TODAY);

    expect(result.terms).toHaveLength(1);
    expect(result.periods).toHaveLength(8);
    expect(harness.insertCalls).toEqual([]);
  });
});
