/**
 * Khung đánh giá theo cấp học.
 *
 * Tiểu học và trung học dùng hai khung mức độ KHÁC NHAU, do hai thông tư khác
 * nhau quy định. Đây là bất biến pháp lý, không phải tuỳ chọn của giáo viên:
 * mọi nơi cần biết "đề này có mấy mức" đều phải hỏi hàm ở đây thay vì tự đoán.
 *
 * - Tiểu học: Thông tư 27/2020/TT-BGDĐT — 3 mức.
 * - THCS, THPT: Thông tư 22/2021/TT-BGDĐT — 4 mức.
 */

export type EducationLevelCode = "primary" | "lower_secondary" | "upper_secondary";

/** 3 mức của Thông tư 27/2020 (tiểu học). */
export type PrimaryCognitiveLevel = "M1" | "M2" | "M3";

/** 4 mức của Thông tư 22/2021 (THCS, THPT). */
export type SecondaryCognitiveLevel = "NB" | "TH" | "VD" | "VDC";

export type CognitiveLevel = PrimaryCognitiveLevel | SecondaryCognitiveLevel;

const PRIMARY_LEVELS: readonly PrimaryCognitiveLevel[] = ["M1", "M2", "M3"];
const SECONDARY_LEVELS: readonly SecondaryCognitiveLevel[] = ["NB", "TH", "VD", "VDC"];

/** Các mức độ hợp lệ của một cấp học, theo đúng thứ tự từ dễ đến khó. */
export function cognitiveLevelsFor(level: EducationLevelCode): CognitiveLevel[] {
  return level === "primary" ? [...PRIMARY_LEVELS] : [...SECONDARY_LEVELS];
}

/** Văn bản làm căn cứ, để hiển thị cho giáo viên biết đề đang bám theo gì. */
export function legalBasisFor(level: EducationLevelCode): string {
  return level === "primary"
    ? "Thông tư 27/2020/TT-BGDĐT"
    : "Thông tư 22/2021/TT-BGDĐT";
}

/**
 * `regular` = đánh giá thường xuyên (bài 15 phút, kiểm tra miệng…).
 * `midterm` / `final` = đánh giá định kì giữa kì và cuối kì.
 */
export type AssessmentType = "regular" | "midterm" | "final";

/**
 * Chỉ bài đánh giá định kì mới bắt buộc nộp ma trận và bản đặc tả kèm đề.
 * Bài thường xuyên vẫn lập ma trận được nếu giáo viên muốn, nhưng không bị chặn.
 */
export function requiresBlueprint(type: AssessmentType): boolean {
  return type !== "regular";
}

export interface DurationPolicy {
  minMinutes: number;
  maxMinutes: number;
  recommendedMinutes: number;
}

/**
 * Thời gian làm bài.
 *
 * Trung học theo Thông tư 22/2021 Điều 7: môn từ 70 tiết/năm trở xuống làm 45
 * phút; môn trên 70 tiết/năm làm 60 đến 90 phút.
 *
 * Tiểu học: Thông tư 27/2020 không ấn định số phút. Ràng buộc thật là bài kiểm
 * tra phải gọn trong một tiết, nên ở đây chốt trần 40 phút theo thực tế xếp
 * thời khoá biểu, không viện dẫn thông tư cho con số này.
 */
export function durationPolicyFor(input: {
  educationLevel: EducationLevelCode;
  periodsPerYear: number;
}): DurationPolicy {
  if (input.educationLevel === "primary") {
    return { minMinutes: 35, maxMinutes: 40, recommendedMinutes: 40 };
  }
  return input.periodsPerYear <= 70
    ? { minMinutes: 45, maxMinutes: 45, recommendedMinutes: 45 }
    : { minMinutes: 60, maxMinutes: 90, recommendedMinutes: 90 };
}
