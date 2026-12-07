import { addIsoDays, dayOfWeekOf, isoWeekNumber, weekDates } from "./week-dates.js";
import { coveredPeriods } from "./period-span.js";
import type {
  TimetableEntry, TimetableFilters, TimetableOverride, TimetablePeriod,
  WeekCell, WeekGrid, WeekSummary,
} from "./types.js";

export interface ResolveWeekInput {
  periods: TimetablePeriod[];
  entries: TimetableEntry[];
  overrides: TimetableOverride[];
  /** Monday of the week to render, `YYYY-MM-DD`. */
  weekStart: string;
  filters?: TimetableFilters;
}

/**
 * Expands recurring patterns over one week and applies per-occurrence overrides.
 *
 * Two rules here are easy to get wrong and produce a grid that looks right:
 *
 *  1. A `moved` override crosses the week boundary in BOTH directions. An
 *     occurrence moved out must vanish; one moved in from an adjacent week must
 *     appear. So the pass over patterns is not enough on its own — there is a
 *     second pass over moved-in overrides whose source date lies outside.
 *  2. Filters run on the RESOLVED cell. If an override changed the class from
 *     6A1 to 6A2, filtering by 6A2 must find it — which is why filtering cannot
 *     be pushed down into SQL.
 */
export function resolveWeek(input: ResolveWeekInput): WeekGrid {
  const { periods, entries, overrides, weekStart, filters = {} } = input;

  const days = weekDates(weekStart);
  const dayIndex = new Map(days.map((date, index) => [date, index]));
  const periodIds = new Set(periods.map((period) => period.id));
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const overrideByKey = new Map(
    overrides.map((override) => [`${override.entryId}|${override.occursOn}`, override]),
  );

  const cells: WeekCell[] = [];
  const emitted = new Set<string>();

  const emit = (entry: TimetableEntry, occursOn: string): void => {
    const key = `${entry.id}|${occursOn}`;
    if (emitted.has(key)) return;

    const override = overrideByKey.get(key) ?? null;
    if (override?.action === "cancelled") {
      emitted.add(key);
      return;
    }

    const renderedOn = override?.action === "moved" && override.movedToDate ? override.movedToDate : occursOn;
    const periodId = override?.action === "moved" && override.movedToPeriodId
      ? override.movedToPeriodId
      : entry.periodId;

    // Dời ra khỏi tuần đang xem, hoặc trỏ vào một tiết không còn tồn tại.
    if (!dayIndex.has(renderedOn) || !periodIds.has(periodId)) {
      emitted.add(key);
      return;
    }

    emitted.add(key);
    cells.push({
      entryId: entry.id,
      occursOn,
      renderedOn,
      dayOfWeek: dayOfWeekOf(renderedOn),
      periodId,
      periodSpan: coveredPeriods(periods, periodId, override?.periodSpan ?? entry.periodSpan).length,
      kind: override?.kind ?? entry.kind,
      title: override?.title ?? entry.title,
      subjectId: override?.subjectId ?? entry.subjectId,
      subjectLabel: override?.subjectLabel ?? entry.subjectLabel,
      classLabel: override?.classLabel ?? entry.classLabel,
      room: override?.room ?? entry.room,
      note: override?.note ?? entry.note,
      overrideId: override?.id ?? null,
      overrideAction: override?.action ?? null,
      // Nhiều hơn một buổi ⇒ sửa/xoá phải hỏi phạm vi.
      recurring: addIsoDays(occursOn, 7) <= entry.effectiveTo || addIsoDays(occursOn, -7) >= entry.effectiveFrom,
    });
  };

  // Lượt 1 — các buổi rơi vào chính tuần này.
  for (const entry of entries) {
    for (const date of days) {
      if (dayOfWeekOf(date) !== entry.dayOfWeek) continue;
      if (date < entry.effectiveFrom || date > entry.effectiveTo) continue;
      emit(entry, date);
    }
  }

  // Lượt 2 — các buổi DỜI VÀO tuần này từ tuần khác.
  for (const override of overrides) {
    if (override.action !== "moved") continue;
    if (!override.movedToDate || !dayIndex.has(override.movedToDate)) continue;
    if (dayIndex.has(override.occursOn)) continue; // đã xử lý ở lượt 1

    const entry = entryById.get(override.entryId);
    if (!entry) continue;
    // Ngoại lệ mồ côi: ngày gốc không khớp mẫu lặp thì không dựng lại buổi nào.
    if (dayOfWeekOf(override.occursOn) !== entry.dayOfWeek) continue;
    if (override.occursOn < entry.effectiveFrom || override.occursOn > entry.effectiveTo) continue;

    emit(entry, override.occursOn);
  }

  const visible = cells.filter((cell) => {
    if (filters.classLabel && cell.classLabel !== filters.classLabel) return false;
    if (filters.subjectLabel && cell.subjectLabel !== filters.subjectLabel) return false;
    return true;
  });

  const positionById = new Map(periods.map((period) => [period.id, period.position]));
  visible.sort((left, right) => {
    const byPeriod = (positionById.get(left.periodId) ?? 0) - (positionById.get(right.periodId) ?? 0);
    if (byPeriod !== 0) return byPeriod;
    return left.renderedOn.localeCompare(right.renderedOn);
  });

  return { weekStart, weekNumber: isoWeekNumber(weekStart), days, cells: visible, summary: summarise(visible) };
}

function summarise(cells: WeekCell[]): WeekSummary {
  const classes = new Set<string>();
  const subjects = new Set<string>();
  const teachingDays = new Set<string>();

  for (const cell of cells) {
    if (cell.classLabel) classes.add(cell.classLabel);
    if (cell.subjectLabel) subjects.add(cell.subjectLabel);
    teachingDays.add(cell.renderedOn);
  }

  const totalPeriods = cells.reduce((sum, cell) => sum + cell.periodSpan, 0);
  const average = teachingDays.size === 0 ? 0 : Math.round((totalPeriods / teachingDays.size) * 10) / 10;

  return {
    totalPeriods,
    classCount: classes.size,
    subjectCount: subjects.size,
    averagePerTeachingDay: average,
  };
}
