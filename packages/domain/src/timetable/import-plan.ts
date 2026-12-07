import { TIMETABLE_DAY_LABELS, TIMETABLE_KIND_LABELS, TIMETABLE_KIND_ORDER } from "./kinds.js";
import type { TimetableKind, TimetablePeriod, TimetableSession } from "./types.js";

/** One row of the uploaded sheet, every cell still a raw string. */
export interface ImportRawRow {
  /** Số dòng trong sheet (1-based, tính cả dòng tiêu đề) — dùng cho thông báo lỗi. */
  rowNumber: number;
  day: string;
  period: string;
  kind: string;
  title: string;
  subjectLabel: string;
  classLabel: string;
  room: string;
  note: string;
}

export type ImportRowStatus = "new" | "conflict" | "error";

export interface ImportResolvedRow {
  dayOfWeek: number;          // 2..8 (8 = Chủ Nhật)
  dayLabel: string;           // "Thứ Hai"
  periodId: string;
  periodLabel: string;        // "Tiết 1"
  kind: TimetableKind;
  title: string;
  subjectLabel: string | null;
  classLabel: string | null;
  room: string | null;
  note: string | null;
}

export interface ImportConflictEntry {
  entryId: string;
  title: string;
  classLabel: string | null;
}

export interface ImportPlanRow {
  rowNumber: number;
  status: ImportRowStatus;
  resolved: ImportResolvedRow | null;      // null khi status === "error"
  /**
   * Mọi tiết đang chiếm sẵn ô này; rỗng khi không trùng.
   *
   * Là MẢNG chứ không phải một phần tử, vì lược đồ cho phép nhiều tiết cùng
   * một ô (lưới tuần vẫn vẽ chồng chúng lên nhau). Chỉ giữ tiết đầu tiên thì
   * bảng xem trước giấu mất phần còn lại, và "Đè lên" sẽ đè hụt — ô kết thúc
   * với một tiết cũ còn sót lại nằm cạnh tiết vừa nhập.
   */
  conflictsWith: ImportConflictEntry[];
  /** Chỉ có khi status === "error"; thông báo tiếng Việt, đọc được cho giáo viên. */
  errors: string[];
}

export interface ImportPlan {
  rows: ImportPlanRow[];
  summary: { total: number; newCount: number; conflictCount: number; errorCount: number };
}

/** A slot the teacher's term already occupies, as far as the importer cares. */
export interface ExistingSlot {
  entryId: string;
  dayOfWeek: number;
  periodId: string;
  title: string;
  classLabel: string | null;
}

/** Trim, then collapse runs of whitespace — a teacher's "Thứ  Hai" is "Thứ Hai". */
function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Chiều dài tối đa của từng cột, khớp với ràng buộc `check` của
 * `timetable_entries` (migration 0138). Kiểm ở đây chứ không chỉ ở tầng ghi:
 * một ô quá dài phải hiện thành lỗi của đúng dòng đó ngay ở bước xem trước,
 * thay vì làm hỏng cả lệnh ghi sau khi vài dòng đầu đã vào cơ sở dữ liệu.
 */
const MAX_LENGTHS = { title: 120, subjectLabel: 120, classLabel: 60, room: 60, note: 1000 } as const;

/**
 * Cách viết Chủ Nhật giáo viên hay gõ mà KHÔNG trùng nhãn "Chủ Nhật" hay số 8
 * (hai dạng đó đã được `parseDayOfWeek` nhận theo luật chung).
 */
const SUNDAY_SPELLINGS = new Set(["cn", "chủ nhật", "chu nhat", "chủ nhựt"]);

const KIND_BY_LABEL = new Map<string, TimetableKind>(
  TIMETABLE_KIND_ORDER.map((kind) => [TIMETABLE_KIND_LABELS[kind].toLowerCase(), kind]),
);

const VALID_KIND_LIST = TIMETABLE_KIND_ORDER.map((kind) => TIMETABLE_KIND_LABELS[kind]).join(", ");

/** `"Thứ Hai"`/`"2"` → 2, `"CN"`/`"8"` → 8. Returns null for anything that is not a day of the week. */
function parseDayOfWeek(value: string): number | null {
  const lower = value.toLowerCase();
  if (SUNDAY_SPELLINGS.has(lower)) return 8;
  const byLabel = TIMETABLE_DAY_LABELS.findIndex((label) => label.toLowerCase() === lower);
  if (byLabel >= 0) return byLabel + 2;
  if (/^\d+$/.test(value)) {
    const numeric = Number(value);
    if (numeric >= 2 && numeric <= 8) return numeric;
  }
  return null;
}

/** Từ khoá buổi mà giáo viên thực sự gõ trong file Excel. */
const SESSION_WORDS: ReadonlyArray<{ session: TimetableSession; words: string[] }> = [
  { session: "morning", words: ["buoi sang", "sang", "s"] },
  { session: "afternoon", words: ["buoi chieu", "chieu", "c"] },
  { session: "evening", words: ["buoi toi", "toi", "t"] },
];

/** Bỏ dấu để "Chiều", "chieu", "CHIỀU" đều khớp như nhau. */
function deaccent(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLowerCase();
}

/**
 * Tách buổi ra khỏi ô nếu có: "Chiều tiết 2", "tiết 2 chiều", "C - Tiết 2".
 * Trả về buổi đọc được và phần còn lại của chuỗi.
 */
function splitSession(value: string): { session: TimetableSession | null; rest: string } {
  const flat = deaccent(value).replace(/[·\-–—:]+/g, " ").replace(/\s+/g, " ").trim();
  for (const { session, words } of SESSION_WORDS) {
    for (const word of words) {
      // Chỉ nhận khi từ khoá đứng RIÊNG ở đầu hoặc cuối. Thiếu ranh giới từ thì
      // "s" sẽ khớp vào giữa những chữ khác và mọi ô đều hoá buổi sáng.
      const head = new RegExp(`^${word}\\b`);
      const tail = new RegExp(`\\b${word}$`);
      if (head.test(flat)) return { session, rest: flat.replace(head, "").trim() };
      if (tail.test(flat)) return { session, rest: flat.replace(tail, "").trim() };
    }
  }
  return { session: null, rest: flat };
}

export interface PeriodMatch {
  period: TimetablePeriod | null;
  /** Đặt khi ô khớp NHIỀU tiết ở các buổi khác nhau — phải hỏi lại, không đoán. */
  ambiguous: boolean;
}

/**
 * Khớp một ô "tiết" của file Excel với bộ tiết của giáo viên.
 *
 * CẠM BẪY đã sửa: số tiết nay đánh lại từ 1 ở MỖI BUỔI, nên "Tiết 2" tồn tại ở
 * cả sáng, chiều và tối. Bản cũ dùng `find` nên luôn lấy cái đầu tiên — tức âm
 * thầm nhập cả buổi chiều vào buổi sáng, không một dòng cảnh báo. Nay khi ô
 * không nói rõ buổi mà có nhiều ứng viên thì trả `ambiguous` để người nhập tự
 * quyết, thay vì đoán hộ họ.
 *
 * `"2"` vẫn khớp theo `position` (thứ tự trong cả ngày) như trước — đó là cách
 * duy nhất chỉ đích danh một tiết mà không phải nói buổi.
 */
function parsePeriod(value: string, periods: TimetablePeriod[]): PeriodMatch {
  const { session, rest } = splitSession(value);
  const pool = session ? periods.filter((period) => period.session === session) : periods;

  const matches = pool.filter((period) => deaccent(normalize(period.label)) === rest);
  if (matches.length === 1) return { period: matches[0] ?? null, ambiguous: false };
  if (matches.length > 1) return { period: null, ambiguous: true };

  if (/^\d+$/.test(value)) {
    return { period: periods.find((period) => period.position === Number(value)) ?? null, ambiguous: false };
  }
  return { period: null, ambiguous: false };
}

/**
 * The single decision surface of the Excel importer.
 *
 * Pure on purpose: the preview step and the commit step both call this exact
 * function, so what a teacher is shown is by construction what gets written.
 * The commit route re-runs it on the raw rows rather than trusting the plan
 * the browser posts back — see `apps/web/app/api/timetable/import/commit`.
 */
export function planTimetableImport(input: {
  rows: ImportRawRow[];
  periods: TimetablePeriod[];
  existing: ExistingSlot[];
}): ImportPlan {
  // Một ô có thể chứa nhiều tiết, nên đây là bản đồ ô → DANH SÁCH tiết, giữ
  // nguyên thứ tự đầu vào để bảng xem trước và lệnh xoá đều xác định.
  const existingBySlot = new Map<string, ExistingSlot[]>();
  for (const slot of input.existing) {
    const key = `${slot.dayOfWeek}|${slot.periodId}`;
    const bucket = existingBySlot.get(key);
    if (bucket) bucket.push(slot); else existingBySlot.set(key, [slot]);
  }

  /** Slot → the row number that already claimed it, for the in-file duplicate check. */
  const claimedBy = new Map<string, number>();
  const rows: ImportPlanRow[] = [];

  for (const rawRow of input.rows) {
    const day = normalize(rawRow.day);
    const period = normalize(rawRow.period);
    const kind = normalize(rawRow.kind);
    const title = rawRow.title.trim();
    const subjectLabel = orNull(rawRow.subjectLabel);
    const classLabel = orNull(rawRow.classLabel);
    const room = orNull(rawRow.room);
    const note = orNull(rawRow.note);

    // Dòng trống hoàn toàn là chuyện bình thường ở cuối file mẫu — bỏ qua im
    // lặng, không đưa vào kế hoạch và không tính vào tổng.
    const blank = !day && !period && !kind && !title && !subjectLabel && !classLabel && !room && !note;
    if (blank) continue;

    const errors: string[] = [];

    let dayOfWeek: number | null = null;
    if (!day) {
      errors.push("Thiếu thứ.");
    } else {
      dayOfWeek = parseDayOfWeek(day);
      if (dayOfWeek === null) {
        errors.push(`Thứ không hợp lệ: ${day}. Nhận Thứ Hai…Chủ Nhật, CN hoặc số 2…8.`);
      }
    }

    let matchedPeriod: TimetablePeriod | null = null;
    if (!period) {
      errors.push("Thiếu tiết.");
    } else {
      const match = parsePeriod(period, input.periods);
      matchedPeriod = match.period;
      if (match.ambiguous) {
        // Nói rõ phải làm gì. Nhập sai buổi mà không ai biết còn tệ hơn nhiều
        // so với việc bắt sửa lại một ô.
        errors.push(`"${period}" có ở nhiều buổi. Ghi rõ buổi, ví dụ "Chiều ${period}".`);
      } else if (!matchedPeriod) {
        errors.push(`Không có tiết "${period}" trong bộ tiết của bạn.`);
      }
    }

    let resolvedKind: TimetableKind = "lesson";
    if (kind) {
      const matchedKind = KIND_BY_LABEL.get(kind.toLowerCase());
      if (matchedKind) resolvedKind = matchedKind;
      else errors.push(`Loại không hợp lệ: ${kind}. Nhận: ${VALID_KIND_LIST}.`);
    }

    if (!title) errors.push("Thiếu tên tiết.");
    else if (title.length > MAX_LENGTHS.title) {
      errors.push(`Tên tiết quá dài (tối đa ${MAX_LENGTHS.title} ký tự).`);
    }
    if (subjectLabel && subjectLabel.length > MAX_LENGTHS.subjectLabel) {
      errors.push(`Môn quá dài (tối đa ${MAX_LENGTHS.subjectLabel} ký tự).`);
    }
    if (classLabel && classLabel.length > MAX_LENGTHS.classLabel) {
      errors.push(`Lớp quá dài (tối đa ${MAX_LENGTHS.classLabel} ký tự).`);
    }
    if (room && room.length > MAX_LENGTHS.room) {
      errors.push(`Phòng quá dài (tối đa ${MAX_LENGTHS.room} ký tự).`);
    }
    if (note && note.length > MAX_LENGTHS.note) {
      errors.push(`Ghi chú quá dài (tối đa ${MAX_LENGTHS.note} ký tự).`);
    }

    // Ô trùng trong chính file chỉ tính khi cả hai dòng đều đọc được ô — một
    // dòng hỏng sẽ không được ghi, nên nó không giữ chỗ của ai cả.
    const slotKey = dayOfWeek !== null && matchedPeriod ? `${dayOfWeek}|${matchedPeriod.id}` : null;
    if (slotKey && errors.length === 0) {
      const claimer = claimedBy.get(slotKey);
      if (claimer !== undefined) errors.push(`Trùng ô với dòng ${claimer} trong file.`);
    }

    if (errors.length > 0 || dayOfWeek === null || !matchedPeriod) {
      rows.push({ rowNumber: rawRow.rowNumber, status: "error", resolved: null, conflictsWith: [], errors });
      continue;
    }

    claimedBy.set(`${dayOfWeek}|${matchedPeriod.id}`, rawRow.rowNumber);

    const resolved: ImportResolvedRow = {
      dayOfWeek,
      dayLabel: TIMETABLE_DAY_LABELS[dayOfWeek - 2] ?? "",
      periodId: matchedPeriod.id,
      periodLabel: matchedPeriod.label,
      kind: resolvedKind,
      title,
      subjectLabel, classLabel, room, note,
    };

    const clashes = existingBySlot.get(`${dayOfWeek}|${matchedPeriod.id}`) ?? [];
    if (clashes.length > 0) {
      rows.push({
        rowNumber: rawRow.rowNumber,
        status: "conflict",
        resolved,
        conflictsWith: clashes.map((slot) => ({
          entryId: slot.entryId, title: slot.title, classLabel: slot.classLabel,
        })),
        errors: [],
      });
      continue;
    }

    rows.push({ rowNumber: rawRow.rowNumber, status: "new", resolved, conflictsWith: [], errors: [] });
  }

  return {
    rows,
    summary: {
      total: rows.length,
      newCount: rows.filter((row) => row.status === "new").length,
      conflictCount: rows.filter((row) => row.status === "conflict").length,
      errorCount: rows.filter((row) => row.status === "error").length,
    },
  };
}
