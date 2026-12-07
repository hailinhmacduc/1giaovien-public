import { describe, expect, it } from "vitest";
import {
  classifyLearningResult,
  suggestConductResult,
  type SubjectResultInput,
} from "../src/homeroom/classification.js";

/** 8 môn tính điểm cùng một ĐTB + 1 môn nhận xét Đạt — đủ để vượt ngưỡng "ít nhất 6 môn". */
function subjects(average: number, overrides: Partial<Record<number, number>> = {}): SubjectResultInput[] {
  const numeric: SubjectResultInput[] = Array.from({ length: 8 }, (_, i) => ({
    subjectId: `mon-${i}`,
    mode: "NUMERIC",
    average: overrides[i] ?? average,
    remark: null,
  }));
  return [...numeric, { subjectId: "gdtc", mode: "REMARK_ONLY", average: null, remark: "PASS" }];
}

describe("classifyLearningResult — Điều 9 Thông tư 22", () => {
  it("Tốt: mọi môn ≥ 6,5 và ít nhất 6 môn ≥ 8,0", () => {
    expect(classifyLearningResult(subjects(8.2))).toBe("TOT");
    // 6 môn ≥ 8,0, hai môn còn lại vẫn ≥ 6,5 ⇒ vẫn Tốt.
    expect(classifyLearningResult(subjects(8.2, { 6: 6.8, 7: 7.4 }))).toBe("TOT");
  });

  it("Khá khi chỉ có 5 môn đạt 8,0 dù mọi môn đều ≥ 6,5", () => {
    expect(classifyLearningResult(subjects(8.2, { 5: 7.0, 6: 7.0, 7: 7.0 }))).toBe("KHA");
  });

  it("một môn tụt xuống 6,0 kéo Tốt thành Khá", () => {
    expect(classifyLearningResult(subjects(8.5, { 7: 6.0 }))).toBe("KHA");
  });

  it("Đạt khi mọi môn ≥ 3,5 và ít nhất 6 môn ≥ 5,0", () => {
    expect(classifyLearningResult(subjects(5.4))).toBe("DAT");
    expect(classifyLearningResult(subjects(5.4, { 7: 3.6 }))).toBe("DAT");
  });

  it("Chưa đạt khi có môn dưới 3,5", () => {
    expect(classifyLearningResult(subjects(5.4, { 7: 3.0 }))).toBe("CHUA_DAT");
  });

  it("Chưa đạt khi chưa đủ 6 môn ≥ 5,0", () => {
    expect(classifyLearningResult(subjects(4.0, { 0: 6.0, 1: 6.0, 2: 6.0, 3: 6.0, 4: 6.0 }))).toBe("CHUA_DAT");
  });

  it("một môn nhận xét Chưa đạt vẫn có thể là Đạt, hai môn thì không", () => {
    const base = subjects(7.0);
    const one: SubjectResultInput[] = [...base, { subjectId: "am-nhac", mode: "REMARK_ONLY", average: null, remark: "NOT_PASS" }];
    expect(classifyLearningResult(one)).toBe("DAT");
    const two: SubjectResultInput[] = [...one, { subjectId: "mi-thuat", mode: "REMARK_ONLY", average: null, remark: "NOT_PASS" }];
    expect(classifyLearningResult(two)).toBe("CHUA_DAT");
  });

  it("lớp chưa có môn tính điểm nào thì chưa xếp được, không phải Chưa đạt", () => {
    // Đầu năm giáo viên có thể mới mở bảng điểm mấy môn nhận xét. Điều 9 xếp
    // loại dựa trên ĐTB các môn tính điểm, không có môn nào thì chưa đủ căn cứ
    // — trả "Chưa đạt" cho cả lớp là kết luận sai và gây hoảng.
    expect(classifyLearningResult([
      { subjectId: "gdtc", mode: "REMARK_ONLY", average: null, remark: "PASS" },
      { subjectId: "am-nhac", mode: "REMARK_ONLY", average: null, remark: "PASS" },
    ])).toBeNull();
  });

  it("thiếu dữ liệu thì trả null, không đoán thay giáo viên", () => {
    expect(classifyLearningResult([])).toBeNull();
    expect(classifyLearningResult(subjects(8.0, { 3: Number.NaN }).map((s, i) => (i === 3 ? { ...s, average: null } : s)))).toBeNull();
    const missingRemark = [...subjects(8.0).slice(0, 8), { subjectId: "gdtc", mode: "REMARK_ONLY" as const, average: null, remark: null }];
    expect(classifyLearningResult(missingRemark)).toBeNull();
  });
});

describe("suggestConductResult — gợi ý, GVCN chốt", () => {
  it("không vi phạm, không nghỉ không phép ⇒ đề xuất Tốt", () => {
    const result = suggestConductResult({ violations: 0, achievements: 2, unexcusedAbsences: 0, lateArrivals: 0 });
    expect(result.suggested).toBe("TOT");
    expect(result.reason).toContain("2");
  });

  it("vài lần đi muộn kéo xuống Khá", () => {
    expect(suggestConductResult({ violations: 0, achievements: 0, unexcusedAbsences: 0, lateArrivals: 3 }).suggested).toBe("KHA");
    expect(suggestConductResult({ violations: 1, achievements: 0, unexcusedAbsences: 0, lateArrivals: 0 }).suggested).toBe("KHA");
  });

  it("vi phạm lặp lại hoặc nghỉ không phép nhiều ⇒ Đạt", () => {
    expect(suggestConductResult({ violations: 3, achievements: 0, unexcusedAbsences: 0, lateArrivals: 0 }).suggested).toBe("DAT");
    expect(suggestConductResult({ violations: 0, achievements: 0, unexcusedAbsences: 3, lateArrivals: 0 }).suggested).toBe("DAT");
  });

  it("vi phạm/nghỉ học ở mức cao ⇒ Chưa đạt, kèm căn cứ", () => {
    const result = suggestConductResult({ violations: 6, achievements: 1, unexcusedAbsences: 0, lateArrivals: 0 });
    expect(result.suggested).toBe("CHUA_DAT");
    expect(result.reason).toContain("6");
  });
});
