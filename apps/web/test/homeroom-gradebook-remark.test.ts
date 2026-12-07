import { describe, expect, it } from "vitest";
import { resolveRemarkOnlyResult } from "../lib/homeroom/gradebook.js";

describe("kết quả môn chỉ nhận xét", () => {
  it('môn chưa có ô đánh giá nào là "chưa đánh giá", không phải Đạt', () => {
    // Lỗi thật gặp trên prod: lần đầu mở lớp, 4 môn nhận xét chưa kịp có cột
    // nào nên `[].some(...)` = false và môn bị báo PASS — học sinh được ghi Đạt
    // một môn chưa hề chấm, rồi xếp loại TT22 ăn theo con số sai đó.
    expect(resolveRemarkOnlyResult([])).toEqual({ provisional: true, result: "NOT_ASSESSED" });
  });

  it("còn ô nào trống hoặc chưa đánh giá thì cả môn là chưa đánh giá", () => {
    expect(resolveRemarkOnlyResult(["PASS", undefined])).toEqual({ provisional: true, result: "NOT_ASSESSED" });
    expect(resolveRemarkOnlyResult(["PASS", null])).toEqual({ provisional: true, result: "NOT_ASSESSED" });
    expect(resolveRemarkOnlyResult(["PASS", "NOT_ASSESSED"])).toEqual({ provisional: true, result: "NOT_ASSESSED" });
  });

  it("đủ ô và không có ô nào Chưa đạt thì môn Đạt", () => {
    expect(resolveRemarkOnlyResult(["PASS", "PASS"])).toEqual({ provisional: false, result: "PASS" });
  });

  it("một ô Chưa đạt là cả môn Chưa đạt", () => {
    expect(resolveRemarkOnlyResult(["PASS", "NOT_PASS"])).toEqual({ provisional: false, result: "NOT_PASS" });
  });
});
