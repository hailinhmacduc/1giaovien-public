import { describe, expect, it } from "vitest";
import { parseFeedbackInput } from "../lib/feedback/feedback-contract.js";

const BODY = "Em bấm Tạo giáo án bằng AI thì quay vòng mãi, thử ba lần vẫn vậy.";

describe("parseFeedbackInput", () => {
  it("giữ mức độ và chỗ gặp cho báo lỗi", () => {
    const parsed = parseFeedbackInput({
      kind: "bug",
      severity: "blocking",
      area: "Soạn giáo án",
      title: "Không tạo được giáo án",
      body: BODY,
      contact: "0900 000 000",
      pagePath: "/lessons/new",
    });

    expect(parsed).toMatchObject({
      ok: true,
      value: { kind: "bug", severity: "blocking", area: "Soạn giáo án", ideaKind: null, contact: "0900 000 000" },
    });
  });

  it("đòi mức độ khi báo lỗi, vì thiếu nó thì không xếp được ưu tiên", () => {
    expect(parseFeedbackInput({ kind: "bug", title: "Lỗi", body: BODY })).toEqual({ ok: false, error: "invalid_severity" });
  });

  it("đề xuất không mang chỗ gặp lẫn mức độ, kể cả khi biểu mẫu gửi thừa", () => {
    // Giáo viên chọn Báo lỗi trước, điền mức độ, rồi đổi sang Đề xuất mới gửi.
    const parsed = parseFeedbackInput({
      kind: "idea",
      ideaKind: "improve_existing",
      severity: "blocking",
      area: "Soạn giáo án",
      title: "In nhiều giáo án một lượt",
      body: BODY,
    });

    expect(parsed).toMatchObject({ ok: true, value: { severity: null, area: null, ideaKind: "improve_existing" } });
  });

  it("góp ý khác chỉ còn nội dung: tiêu đề và liên hệ bị bỏ, không phải lỗi", () => {
    const parsed = parseFeedbackInput({ kind: "other", title: "thừa", contact: "0900000000", body: BODY });
    expect(parsed).toMatchObject({ ok: true, value: { title: null, contact: null, severity: null, ideaKind: null } });
  });

  it("chặn nội dung quá ngắn và thiếu tiêu đề ở loại cần tiêu đề", () => {
    expect(parseFeedbackInput({ kind: "other", body: "ngắn quá" })).toEqual({ ok: false, error: "body_too_short" });
    expect(parseFeedbackInput({ kind: "bug", severity: "minor", body: BODY })).toEqual({ ok: false, error: "title_required" });
    expect(parseFeedbackInput({ kind: "khac", body: BODY })).toEqual({ ok: false, error: "invalid_kind" });
  });
});
