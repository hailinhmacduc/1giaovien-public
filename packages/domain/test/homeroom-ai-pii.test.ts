import { describe, expect, it } from "vitest";
import {
  createNameMask,
  HOMEROOM_PII_NAMES_KEY,
  splitHomeroomPiiNames,
  withHomeroomPiiNames,
} from "../src/homeroom/ai-pii.js";

/**
 * Hợp đồng ẩn danh hoá cho mọi lời gọi AI của Sổ chủ nhiệm: tên thật của học
 * sinh / phụ huynh không bao giờ nằm trong payload gửi sang mô hình bên thứ ba,
 * nhưng bản nháp trả về cho giáo viên phải có lại tên thật.
 */

describe("createNameMask", () => {
  it("thay tên thật bằng bí danh trong chuỗi, mảng và object lồng nhau", () => {
    const mask = createNameMask(["Nguyễn Văn An", "Trần Thị Bình"]);
    const context = {
      student_display_name: "Nguyễn Văn An",
      events: ["Nguyễn Văn An đạt giải nhì", { note: "Trần Thị Bình nghỉ 2 buổi" }],
      count: 3,
    };
    const masked = mask.mask(context);

    expect(JSON.stringify(masked)).not.toContain("Nguyễn Văn An");
    expect(JSON.stringify(masked)).not.toContain("Trần Thị Bình");
    expect(masked.student_display_name).toBe("HS-1");
    expect(masked.count).toBe(3);
  });

  it("không làm thay đổi object gốc", () => {
    const mask = createNameMask(["Lê Minh Châu"]);
    const context = { name: "Lê Minh Châu" };
    mask.mask(context);
    expect(context.name).toBe("Lê Minh Châu");
  });

  it("trả lại tên thật trong bản nháp AI", () => {
    const mask = createNameMask(["Nguyễn Văn An"]);
    const draft = { comment: "Em HS-1 có tiến bộ rõ rệt.", strengths: ["HS-1 chăm chỉ"] };
    expect(mask.unmask(draft)).toEqual({
      comment: "Em Nguyễn Văn An có tiến bộ rõ rệt.",
      strengths: ["Nguyễn Văn An chăm chỉ"],
    });
  });

  it("mask rồi unmask trả về đúng văn bản ban đầu", () => {
    const mask = createNameMask(["Nguyễn Văn An", "Nguyễn Văn Anh", "Bình"]);
    const text = "Nguyễn Văn Anh và Nguyễn Văn An cùng tổ với Bình.";
    expect(mask.unmask(mask.mask(text))).toBe(text);
  });

  it("thay tên dài trước để tên ngắn không cắt mất tên dài", () => {
    const mask = createNameMask(["Nguyễn", "Nguyễn Văn An"]);
    expect(mask.mask("Nguyễn Văn An")).toBe("HS-1");
  });

  it("không nhầm HS-1 với HS-10 khi hoàn nguyên", () => {
    const names = Array.from({ length: 12 }, (_, index) => `Học sinh số ${index + 1}`);
    const mask = createNameMask(names);
    expect(mask.unmask(mask.mask("Học sinh số 1 và Học sinh số 10"))).toBe("Học sinh số 1 và Học sinh số 10");
  });

  it("bỏ qua tên rỗng, null và quá ngắn", () => {
    const mask = createNameMask([null, undefined, "", "  ", "A"]);
    expect(mask.hasNames).toBe(false);
    expect(mask.mask("A đi học")).toBe("A đi học");
  });
});

describe("pii_names trong ngữ cảnh job", () => {
  it("gắn rồi bóc lại đúng danh sách tên", () => {
    const context = withHomeroomPiiNames({ student_display_name: "Trần Bình" }, ["Trần Bình", "", null]);
    expect(context[HOMEROOM_PII_NAMES_KEY]).toEqual(["Trần Bình"]);

    const split = splitHomeroomPiiNames(context);
    expect(split.names).toEqual(["Trần Bình"]);
    expect(split.context).toEqual({ student_display_name: "Trần Bình" });
  });

  it("không thêm khoá khi không có tên nào", () => {
    const context = withHomeroomPiiNames({ a: 1 }, [null, "  "]);
    expect(HOMEROOM_PII_NAMES_KEY in context).toBe(false);
  });

  it("bóc được ngữ cảnh chưa từng có pii_names", () => {
    expect(splitHomeroomPiiNames({ a: 1 })).toEqual({ names: [], context: { a: 1 } });
  });

  it("danh sách tên tuyệt đối không còn trong ngữ cảnh đi tới mô hình", () => {
    const context = withHomeroomPiiNames({ student_display_name: "Đỗ Thu Hà" }, ["Đỗ Thu Hà"]);
    const { names, context: forModel } = splitHomeroomPiiNames(context);
    const mask = createNameMask(names);
    expect(JSON.stringify(mask.mask(forModel))).not.toContain("Đỗ Thu Hà");
    expect(JSON.stringify(mask.mask(forModel))).not.toContain(HOMEROOM_PII_NAMES_KEY);
  });
});
