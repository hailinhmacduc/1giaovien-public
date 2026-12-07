import { addIsoDays, isoWeekStart, lastDateOfMonth, weekDates } from "./week-dates.js";
import { resolveOccurrenceRange } from "./range.js";
import type { MonthDayCell, MonthGrid, MonthWeekRow, TimetableEntry, TimetableFilters, TimetableOverride, TimetablePeriod, WeekCell } from "./types.js";

export interface ResolveMonthInput {
  periods: TimetablePeriod[];
  entries: TimetableEntry[];
  overrides: TimetableOverride[];
  /** `YYYY-MM`. */
  month: string;
  filters?: TimetableFilters;
}

/**
 * Expands a calendar month into seven-column (Thứ Hai … Chủ Nhật) week rows,
 * reusing `resolveWeek` through the shared `resolveOccurrenceRange` walker —
 * the same walker `buildTimetableIcs` uses for a term. No occurrence rule is
 * re-implemented here.
 *
 * A month's grid always starts on the Monday of the week containing the 1st
 * and ends with the week containing the last day, so the first
 * and/or last row commonly spill into the adjacent month — those days are
 * still returned (`inMonth: false`) so the grid has no holes; the caller
 * renders them muted.
 */
export function resolveMonth(input: ResolveMonthInput): MonthGrid {
  const { periods, entries, overrides, month, filters } = input;

  const firstOfMonth = `${month}-01`;
  const lastOfMonth = lastDateOfMonth(month);
  const firstWeekStart = isoWeekStart(firstOfMonth);
  const lastWeekStart = isoWeekStart(lastOfMonth);

  const cells = resolveOccurrenceRange({
    periods, entries, overrides, rangeStart: firstWeekStart, rangeEnd: lastWeekStart, filters,
  });

  const byDate = new Map<string, WeekCell[]>();
  for (const cell of cells) {
    const list = byDate.get(cell.renderedOn);
    if (list) list.push(cell); else byDate.set(cell.renderedOn, [cell]);
  }
  // Explicit re-sort per day rather than trusting insertion order from the
  // range walker: readable and correct regardless of how that walker orders
  // its own output.
  const positionById = new Map(periods.map((period) => [period.id, period.position]));
  for (const list of byDate.values()) {
    list.sort((left, right) => (positionById.get(left.periodId) ?? 0) - (positionById.get(right.periodId) ?? 0));
  }

  const weeks: MonthWeekRow[] = [];
  let weekStart = firstWeekStart;
  while (weekStart <= lastWeekStart) {
    const days: MonthDayCell[] = weekDates(weekStart).map((date) => ({
      date,
      inMonth: date.slice(0, 7) === month,
      cells: byDate.get(date) ?? [],
    }));
    weeks.push({ weekStart, days });
    weekStart = addIsoDays(weekStart, 7);
  }

  return { month, weeks };
}
