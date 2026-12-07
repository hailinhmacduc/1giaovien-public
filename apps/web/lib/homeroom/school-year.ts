/**
 * School-year + term helpers. A Vietnamese school year spans two calendar
 * years (e.g. "2026-2027") and starts in August. These are pure so both the
 * server and client can agree on the "current" year without a round-trip.
 */

export type Term = "HK1" | "HK2" | "CN";

export const TERMS: Array<{ value: Term; label: string }> = [
  { value: "HK1", label: "Học kỳ 1" },
  { value: "HK2", label: "Học kỳ 2" },
  { value: "CN", label: "Cả năm" },
];

/** Current school year string given a reference date (defaults to now). */
export function currentSchoolYear(ref: Date = new Date()): string {
  const year = ref.getFullYear();
  const month = ref.getMonth(); // 0-based; August = 7
  // Before August the school year started the previous calendar year.
  const startYear = month >= 7 ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

/** A short list of selectable school years around the current one. */
export function schoolYearOptions(ref: Date = new Date()): string[] {
  const current = currentSchoolYear(ref);
  const start = Number(current.slice(0, 4));
  return [start + 1, start, start - 1, start - 2].map((y) => `${y}-${y + 1}`);
}

/**
 * Học kỳ đang diễn ra, theo đúng mốc lịch mà `termDateRange` dùng: từ tháng 8
 * tới hết tháng 12 là học kỳ 1, còn lại là học kỳ 2.
 *
 * Dùng làm mặc định cho những màn chốt theo kỳ. Mặc định "Cả năm" nghe thì an
 * toàn nhưng tháng 9 mở Xếp loại ra là cả lớp "chưa đủ dữ liệu" — vì cả năm cần
 * cả hai học kỳ, mà học kỳ 2 thì chưa xảy ra. Người dùng không đọc ra được điều
 * đó từ màn hình; họ chỉ thấy phần mềm không tính được gì.
 */
export function currentTerm(ref: Date = new Date()): Term {
  return ref.getMonth() >= 7 ? "HK1" : "HK2";
}

export function termLabel(term: string | null | undefined): string {
  return TERMS.find((t) => t.value === term)?.label ?? term ?? "Cả năm";
}

/**
 * Khoảng ngày của một học kỳ, dùng để đếm sự kiện/điểm danh khi gợi ý xếp loại
 * rèn luyện.
 *
 * Đây là **xấp xỉ**: mỗi sở/trường chốt ngày kết thúc học kỳ 1 khác nhau (đầu
 * tháng 1), nên ở đây lấy mốc lịch 01/8–31/12 và 01/01–31/7. Con số rút ra chỉ
 * là căn cứ tham khảo cho GVCN, không phải dữ liệu pháp lý.
 */
export function termDateRange(schoolYear: string, term: Term): { from: string; to: string } {
  const start = Number(schoolYear.slice(0, 4));
  const end = Number.isFinite(start) ? start + 1 : new Date().getFullYear();
  if (term === "HK1") return { from: `${start}-08-01`, to: `${start}-12-31` };
  if (term === "HK2") return { from: `${end}-01-01`, to: `${end}-07-31` };
  return { from: `${start}-08-01`, to: `${end}-07-31` };
}
