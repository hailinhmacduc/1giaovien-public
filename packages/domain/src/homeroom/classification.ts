import type { AssessmentMode } from "./gradebook-policy.js";

/**
 * Xếp loại cuối kỳ / cuối năm theo Thông tư 22/2021/TT-BGDĐT (THCS, THPT).
 *
 * Hai kết quả tách bạch:
 *   • Kết quả học tập (Điều 9) suy ra được từ ĐTB các môn ⇒ tính bằng máy.
 *   • Kết quả rèn luyện (Điều 8) là đánh giá của GVCN dựa trên yêu cầu cần đạt
 *     về phẩm chất và nhận xét của giáo viên bộ môn ⇒ máy CHỈ gợi ý kèm căn cứ,
 *     người chốt luôn là GVCN.
 */

export type ClassificationLevel = "TOT" | "KHA" | "DAT" | "CHUA_DAT";

export const CLASSIFICATION_LABELS: Record<ClassificationLevel, string> = {
  TOT: "Tốt",
  KHA: "Khá",
  DAT: "Đạt",
  CHUA_DAT: "Chưa đạt",
};

export interface SubjectResultInput {
  subjectId: string;
  mode: AssessmentMode;
  /** ĐTB môn học kỳ hoặc cả năm; `null` = chưa đủ dữ liệu. */
  average: number | null;
  /** Kết quả môn chỉ nhận xét; `null` = chưa đánh giá. */
  remark: "PASS" | "NOT_PASS" | null;
}

/** Điều 9 yêu cầu "ít nhất 6 môn học" vượt ngưỡng cao của mỗi mức. */
const REQUIRED_HIGH_SUBJECTS = 6;

/**
 * Kết quả học tập theo Điều 9 Thông tư 22.
 *
 * Trả `null` khi còn bất kỳ môn nào thiếu dữ liệu — thà để trống còn hơn xếp
 * loại một học sinh trên bảng điểm chưa nhập xong.
 */
export function classifyLearningResult(subjects: SubjectResultInput[]): ClassificationLevel | null {
  if (subjects.length === 0) return null;

  const remarkOnly = subjects.filter((subject) => subject.mode === "REMARK_ONLY");
  const numeric = subjects.filter((subject) => subject.mode === "NUMERIC");
  if (remarkOnly.some((subject) => subject.remark === null)) return null;
  if (numeric.some((subject) => subject.average === null || !Number.isFinite(subject.average))) return null;
  // Không có môn tính điểm nào thì chưa đủ căn cứ theo Điều 9. Nếu bỏ qua, mọi
  // ngưỡng "ít nhất 6 môn" đều trượt và cả lớp bị xếp Chưa đạt — sai và gây
  // hoảng, trong khi thực tế chỉ là đầu năm chưa mở bảng điểm môn tính điểm.
  if (numeric.length === 0) return null;

  const notPassCount = remarkOnly.filter((subject) => subject.remark === "NOT_PASS").length;
  const averages = numeric.map((subject) => subject.average as number);
  const countAtLeast = (threshold: number) => averages.filter((average) => average >= threshold).length;
  const allAtLeast = (threshold: number) => averages.every((average) => average >= threshold);

  if (notPassCount === 0 && allAtLeast(6.5) && countAtLeast(8.0) >= REQUIRED_HIGH_SUBJECTS) return "TOT";
  if (notPassCount === 0 && allAtLeast(5.0) && countAtLeast(6.5) >= REQUIRED_HIGH_SUBJECTS) return "KHA";
  if (notPassCount <= 1 && allAtLeast(3.5) && countAtLeast(5.0) >= REQUIRED_HIGH_SUBJECTS) return "DAT";
  return "CHUA_DAT";
}

/**
 * Số liệu đã ghi nhận trong sổ: sự kiện theo `DEFAULT_EVENT_TYPES` và điểm danh
 * theo `AttendanceStatus`. Sổ không lưu "mức độ" vi phạm, nên ở đây chỉ có số
 * lần — thêm thang mức độ giả sẽ là bịa dữ liệu.
 */
export interface ConductSignals {
  violations: number;
  achievements: number;
  unexcusedAbsences: number;
  lateArrivals: number;
}

export interface ConductSuggestion {
  suggested: ClassificationLevel;
  /** Câu căn cứ hiển thị cạnh ô chọn để GVCN đối chiếu rồi tự chốt. */
  reason: string;
}

/**
 * **Gợi ý** kết quả rèn luyện từ dữ liệu đã ghi nhận. Ngưỡng ở đây là quy ước
 * của phần mềm chứ không phải quy định của Thông tư 22 — Điều 8 giao quyền
 * đánh giá cho GVCN, nên mọi mức trả về đều phải sửa được trên giao diện.
 */
export function suggestConductResult(signals: ConductSignals): ConductSuggestion {
  const { violations, achievements, unexcusedAbsences, lateArrivals } = signals;

  if (violations >= 5 || unexcusedAbsences >= 5) {
    return {
      suggested: "CHUA_DAT",
      reason: `Ghi nhận ${violations} vi phạm và ${unexcusedAbsences} buổi nghỉ không phép trong kỳ.`,
    };
  }
  if (violations >= 3 || unexcusedAbsences >= 3) {
    return {
      suggested: "DAT",
      reason: `Vi phạm lặp lại: ${violations} lần, nghỉ không phép ${unexcusedAbsences} buổi.`,
    };
  }
  if (violations >= 1 || unexcusedAbsences >= 1 || lateArrivals >= 3) {
    return {
      suggested: "KHA",
      reason: `Còn thiếu sót về nề nếp: ${violations} vi phạm, ${unexcusedAbsences} buổi nghỉ không phép, ${lateArrivals} lần đi muộn.`,
    };
  }
  return {
    suggested: "TOT",
    reason: achievements > 0
      ? `Không có vi phạm nào được ghi nhận, có ${achievements} thành tích trong kỳ.`
      : "Không có vi phạm nào được ghi nhận trong kỳ.",
  };
}
