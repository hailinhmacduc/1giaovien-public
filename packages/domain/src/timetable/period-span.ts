import type { TimetablePeriod, WeekCell } from "./types.js";

/**
 * Tiết đôi, tiết ba: một tiết học kéo dài qua nhiều tiết LIỀN NHAU.
 *
 * Luật duy nhất: khối không bao giờ vắt qua ranh giới buổi. Tiết 5 sáng và
 * tiết 1 chiều nằm cạnh nhau trong danh sách nhưng cách nhau cả giờ nghỉ trưa,
 * nên "2 tiết từ tiết 5 sáng" là 1 tiết — không phải một khối nuốt luôn tiết
 * chiều. Mọi nơi (lưới, PDF, lịch ICS, bản tin Zalo) đều đi qua hàm ở đây nên
 * không bề mặt nào cắt khối theo luật riêng.
 */

/** Trần của `timetable_entries_period_span_check` trong cơ sở dữ liệu. */
export const MAX_PERIOD_SPAN = 10;

function byPosition(periods: TimetablePeriod[]): TimetablePeriod[] {
  return [...periods].sort((left, right) => left.position - right.position);
}

/**
 * Các tiết mà một khối bắt đầu ở `startPeriodId`, dài `span` tiết, thực sự phủ
 * lên — đã cắt ở cuối buổi. Rỗng khi tiết bắt đầu không còn tồn tại.
 */
export function coveredPeriods(periods: TimetablePeriod[], startPeriodId: string, span: number): TimetablePeriod[] {
  const sorted = byPosition(periods);
  const startIndex = sorted.findIndex((period) => period.id === startPeriodId);
  const start = sorted[startIndex];
  if (!start) return [];

  const covered: TimetablePeriod[] = [start];
  const wanted = Math.max(1, Math.min(MAX_PERIOD_SPAN, Math.floor(span)));
  for (let index = startIndex + 1; covered.length < wanted; index += 1) {
    const next = sorted[index];
    if (!next || next.session !== start.session) break;
    covered.push(next);
  }
  return covered;
}

/** Khối dài nhất có thể bắt đầu ở `startPeriodId`: số tiết còn lại trong buổi đó. */
export function maxPeriodSpanFrom(periods: TimetablePeriod[], startPeriodId: string): number {
  return coveredPeriods(periods, startPeriodId, MAX_PERIOD_SPAN).length || 1;
}

/**
 * "Tiết 2–3" cho một khối, "Tiết 2" cho một tiết đơn. Nhãn do giáo viên đặt
 * nên không chắc có dạng "Tiết N": khi hai nhãn không chung tiền tố thì ghép
 * nguyên cả hai.
 */
export function periodRangeLabel(covered: TimetablePeriod[]): string {
  const first = covered[0];
  const last = covered[covered.length - 1];
  if (!first || !last) return "";
  if (first === last) return first.label;

  const firstMatch = /^(.*?)(\d+)$/.exec(first.label);
  const lastMatch = /^(.*?)(\d+)$/.exec(last.label);
  if (firstMatch && lastMatch && firstMatch[1] === lastMatch[1]) {
    return `${first.label}–${lastMatch[2]}`;
  }
  return `${first.label} – ${last.label}`;
}

/** Buổi của tiết bắt đầu, và vị trí của nó trong buổi — để hộp thoại giải thích vì sao chỉ chọn được bấy nhiêu tiết. */
export interface SessionContext {
  /** Mọi tiết của buổi đó, theo thứ tự. */
  sessionPeriods: TimetablePeriod[];
  /** Các tiết còn lại tính từ tiết bắt đầu (kể cả nó) — trần của số tiết. */
  remaining: TimetablePeriod[];
}

export function sessionContextOf(periods: TimetablePeriod[], startPeriodId: string): SessionContext | null {
  const sorted = byPosition(periods);
  const start = sorted.find((period) => period.id === startPeriodId);
  if (!start) return null;
  const sessionPeriods = sorted.filter((period) => period.session === start.session);
  return { sessionPeriods, remaining: coveredPeriods(sorted, startPeriodId, MAX_PERIOD_SPAN) };
}

/** Một tiết đang có mặt ở một tiết mà khối định chọn sẽ phủ lên. */
export interface PeriodSpanClash {
  period: TimetablePeriod;
  cell: WeekCell;
}

/**
 * Những tiết học CÙNG NGÀY mà một khối `span` tiết bắt đầu ở `startPeriodId`
 * sẽ đè lên. Dữ liệu cho phép chồng (lưới xếp chung một ô), nhưng giáo viên
 * nên biết TRƯỚC khi lưu chứ không phải phát hiện sau trên lưới.
 *
 * `otherCells` phải là các tiết trên đúng ngày đó và KHÔNG gồm chính tiết đang
 * sửa — nơi gọi lọc sẵn.
 */
export function periodSpanClashes(
  periods: TimetablePeriod[], startPeriodId: string, span: number, otherCells: WeekCell[],
): PeriodSpanClash[] {
  const wanted = coveredPeriods(periods, startPeriodId, span);
  const wantedIds = new Set(wanted.map((period) => period.id));
  const clashes: PeriodSpanClash[] = [];
  for (const cell of otherCells) {
    for (const period of coveredPeriods(periods, cell.periodId, cell.periodSpan)) {
      if (wantedIds.has(period.id)) clashes.push({ period, cell });
    }
  }
  const order = new Map(wanted.map((period, index) => [period.id, index]));
  return clashes.sort((left, right) => (order.get(left.period.id) ?? 0) - (order.get(right.period.id) ?? 0));
}

/** Một ô vẽ trên lưới: bắt đầu ở một tiết, trải `rowSpan` hàng, chứa ≥ 1 tiết học. */
export interface DayColumnBlock {
  startPeriodId: string;
  rowSpan: number;
  cells: WeekCell[];
}

export interface DayColumnLayout {
  /** Khoá theo tiết BẮT ĐẦU của khối. */
  blocks: Map<string, DayColumnBlock>;
  /** Các tiết nằm dưới một khối bắt đầu ở tiết trước — lưới không vẽ ô riêng cho chúng. */
  covered: Set<string>;
}

/**
 * Xếp các tiết học của MỘT ngày thành những khối không chồng lên nhau.
 *
 * Dữ liệu không cấm chồng lấn: một tiết đôi 2–3 và một tiết đơn ở tiết 3 cùng
 * ngày vẫn lưu được (nhập nhầm, hoặc dời một buổi vào chỗ đã có). Một bảng
 * HTML thì không thể có hai ô cùng chiếm một chỗ, và bỏ âm thầm một tiết là
 * thứ tệ nhất có thể xảy ra. Nên tiết nào bắt đầu bên trong một khối đang mở
 * được gộp VÀO khối đó (xếp chồng như hai tiết cùng một ô vẫn làm), và khối
 * dài ra nếu tiết mới kết thúc muộn hơn.
 */
export function layoutDayColumn(periods: TimetablePeriod[], cells: WeekCell[]): DayColumnLayout {
  const sorted = byPosition(periods);
  const indexById = new Map(sorted.map((period, index) => [period.id, index]));

  const starting = new Map<number, WeekCell[]>();
  for (const cell of cells) {
    const index = indexById.get(cell.periodId);
    if (index === undefined) continue;
    const list = starting.get(index);
    if (list) list.push(cell); else starting.set(index, [cell]);
  }

  const blocks = new Map<string, DayColumnBlock>();
  const covered = new Set<string>();
  let open: { block: DayColumnBlock; startIndex: number; endIndex: number } | null = null;

  sorted.forEach((period, index) => {
    if (open && index > open.endIndex) open = null;

    for (const cell of starting.get(index) ?? []) {
      const endIndex = index + coveredPeriods(sorted, period.id, cell.periodSpan).length - 1;
      if (open) {
        open.block.cells.push(cell);
        if (endIndex > open.endIndex) {
          open.endIndex = endIndex;
          open.block.rowSpan = endIndex - open.startIndex + 1;
        }
      } else {
        const block: DayColumnBlock = { startPeriodId: period.id, rowSpan: endIndex - index + 1, cells: [cell] };
        open = { block, startIndex: index, endIndex };
        blocks.set(period.id, block);
      }
    }

    if (open && index > open.startIndex) covered.add(period.id);
  });

  return { blocks, covered };
}
