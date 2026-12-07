import { addIsoDays, isoWeekStart } from "./week-dates.js";
import { resolveWeek } from "./resolve-week.js";
import type { TimetableEntry, TimetableFilters, TimetableOverride, TimetablePeriod, WeekCell } from "./types.js";

export interface ResolveOccurrenceRangeInput {
  periods: TimetablePeriod[];
  entries: TimetableEntry[];
  overrides: TimetableOverride[];
  /** Inclusive date bounds, `YYYY-MM-DD`. Walked Monday by Monday, not day by day. */
  rangeStart: string;
  rangeEnd: string;
  filters?: TimetableFilters;
}

/**
 * Walks every week whose Monday falls in `[isoWeekStart(rangeStart), rangeEnd]`
 * through `resolveWeek` and returns the union of resolved cells, deduplicated
 * by entry + occurrence date.
 *
 * This is the one place term-wide / month-wide occurrence expansion happens —
 * both `buildTimetableIcs` (walking a whole term) and `resolveMonth` (walking
 * the weeks a month touches) call this rather than re-walking weeks
 * themselves, so there is exactly one implementation of "expand a date range
 * week by week through resolveWeek", not one per caller. See `resolveWeek`'s
 * own doc comment for why expansion goes through it at all rather than
 * building RRULE/EXDATE-equivalent logic by hand.
 *
 * The dedup matters at a range's own edges: a `moved` override can place an
 * occurrence in the week immediately outside `[rangeStart, rangeEnd]` while
 * its origin week (inside the range) still runs `resolveWeek`, and vice
 * versa — resolveWeek's own two-pass logic (see its comment) already keeps a
 * single occurrence from appearing twice inside one week, but this walker's
 * dedup guards the same occurrence from ever being counted twice across two
 * *different* week calls.
 */
export function resolveOccurrenceRange(input: ResolveOccurrenceRangeInput): WeekCell[] {
  const { periods, entries, overrides, rangeStart, rangeEnd, filters } = input;

  const cells: WeekCell[] = [];
  const seen = new Set<string>();
  let weekStart = isoWeekStart(rangeStart);
  while (weekStart <= rangeEnd) {
    const grid = resolveWeek({ periods, entries, overrides, weekStart, filters });
    for (const cell of grid.cells) {
      const key = `${cell.entryId}|${cell.occursOn}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cells.push(cell);
    }
    weekStart = addIsoDays(weekStart, 7);
  }

  return cells;
}
