import {
  layoutDayColumn, TIMETABLE_DAY_LABELS,
  type TimetableKind, type TimetablePeriod, type TimetableTerm, type WeekCell, type WeekGrid,
} from "@soanday/domain";

/**
 * One lesson drawn inside a single grid cell of the exported PDF. A plain
 * projection of `WeekCell` down to the three fields the mockup shows —
 * title, class, room — leaving the pdf-lib specifics (fonts, positions,
 * wrapping) entirely to the renderer.
 */
export interface WeekPdfLesson {
  title: string;
  classLabel: string | null;
  room: string | null;
  /** Quyết định màu ô trong PDF, y như trên màn hình — xem `KIND_COLOURS` ở pdf-render. */
  kind: TimetableKind;
}

export interface WeekPdfRow {
  period: TimetablePeriod;
  /**
   * Index 0 = Thứ Hai … 6 = Chủ Nhật, matching `TIMETABLE_DAY_LABELS`. An
   * array per slot, not a single lesson, because `resolveWeek` does not
   * forbid two entries from landing on the same period/day (e.g. a data
   * entry mistake) — the renderer stacks them rather than one silently
   * overwriting the other.
   */
  days: WeekPdfLesson[][];
  /**
   * Cùng chỉ số với `days`: số hàng ô đó trải xuống. 1 = ô thường, 2+ = tiết
   * đôi bắt đầu ở hàng này, 0 = hàng này nằm dưới một tiết đôi của hàng trên
   * nên bộ vẽ bỏ qua. Cùng luật xếp khối với lưới trên màn hình (layoutDayColumn).
   */
  rowSpans: number[];
}

export interface WeekPdfContent {
  headingTitle: string;
  headingSubtitle: string;
  dayLabels: readonly string[];
  /**
   * "07/09" … cho từng cột, cùng thứ tự với `dayLabels`. Bản in cũ chỉ có tên
   * thứ, nên một tờ đã in ra không còn cho biết nó là tuần nào — phải lật lại
   * dòng tiêu đề mới đoán được.
   */
  dayDates: string[];
  rows: WeekPdfRow[];
}

export interface BuildWeekPdfContentInput {
  term: TimetableTerm;
  periods: TimetablePeriod[];
  grid: WeekGrid;
}

/** "2026-09-07" → "07/09/2026", matching the heading's need for a full year (unlike the
 *  grid's own day-column `dd/mm` label, which never needs one — a week never spans a year). */
function formatDmy(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
}

/**
 * Reshapes one resolved week's grid into the flat rows-of-days structure the
 * PDF renderer draws — no pdf-lib import here, so this stays cheap to unit
 * test and reusable if the renderer ever changes.
 */
export function buildWeekPdfContent(input: BuildWeekPdfContentInput): WeekPdfContent {
  const { term, periods, grid } = input;

  const sortedPeriods = [...periods].sort((left, right) => left.position - right.position);

  // grid.days always holds exactly the 7 days of the week (weekDates() in
  // packages/domain) — the fallback to weekStart only guards
  // noUncheckedIndexedAccess, it is never reached in practice.
  const weekEnd = grid.days[grid.days.length - 1] ?? grid.weekStart;

  // Một cột mỗi ngày, xếp theo ngày HIỂN THỊ — cùng thứ tự với `dayLabels`.
  const layouts = grid.days.map((date) =>
    layoutDayColumn(sortedPeriods, grid.cells.filter((cell: WeekCell) => cell.renderedOn === date)));

  const rows: WeekPdfRow[] = sortedPeriods.map((period) => ({
    period,
    days: layouts.map((layout) => (layout.blocks.get(period.id)?.cells ?? []).map((cell) => ({
      title: cell.title, classLabel: cell.classLabel, room: cell.room, kind: cell.kind,
    }))),
    rowSpans: layouts.map((layout) =>
      layout.covered.has(period.id) ? 0 : (layout.blocks.get(period.id)?.rowSpan ?? 1)),
  }));

  // The seeded term name already reads "Học kỳ I (2026 - 2027)", so appending the
  // school year unconditionally printed it twice. Append only when it is absent.
  const termLabel =
    term.schoolYear && !term.name.includes(term.schoolYear)
      ? `${term.name} (${term.schoolYear})`
      : term.name;

  return {
    headingTitle: `Thời khoá biểu — ${termLabel}`,
    headingSubtitle: `Tuần ${grid.weekNumber} · ${formatDmy(grid.weekStart)} – ${formatDmy(weekEnd)}`,
    dayLabels: TIMETABLE_DAY_LABELS,
    dayDates: grid.days.map((date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`),
    rows,
  };
}
