import { describe, expect, it } from "vitest";
import { analyzeGroundedClaimEvidence as analyzeGroundedClaimEvidenceFromAiContracts } from "@soanday/ai-contracts";
import {
  analyzeGroundedClaimEvidence,
  hydrateGroundedCitations,
  parseTextbookScopeV1,
  toModelGroundingCatalog,
  validateGroundedRefs,
} from "../src/textbooks/grounding.js";

const scope = {
  gradeId: 12,
  subjectId: "11111111-1111-4111-8111-111111111111",
  editionId: "22222222-2222-4222-8222-222222222222",
  textbookLessonId: "33333333-3333-4333-8333-333333333333",
} as const;

const pack = {
  schemaVersion: "grounding-pack-v1",
  scope,
  textbookLabel: "Toán 12 tập 1 – Kết nối tri thức",
  lessonTitle: "Bài 1. Tích phân",
  pageStart: 34,
  pageEnd: 52,
  evidence: [
    {
      ref: "T1",
      kind: "text",
      sourceId: "44444444-4444-4444-8444-444444444444",
      chunkId: "55555555-5555-4555-8555-555555555555",
      assetId: null,
      editionId: scope.editionId,
      pageStart: 34,
      pageEnd: 35,
      contentHash: "a".repeat(64),
      headingPath: ["Chương IV", "Bài 1"],
      text: "Tích phân xác định được trình bày ở trang 34.",
      label: null,
      caption: null,
    },
    {
      ref: "V1",
      kind: "diagram",
      sourceId: "66666666-6666-4666-8666-666666666666",
      chunkId: null,
      assetId: "77777777-7777-4777-8777-777777777777",
      editionId: scope.editionId,
      pageStart: 36,
      pageEnd: 36,
      contentHash: "b".repeat(64),
      headingPath: ["Chương IV", "Bài 1"],
      text: "Sơ đồ minh hoạ diện tích hình phẳng.",
      label: "Hình 4.1",
      caption: "Diện tích hình phẳng giới hạn bởi đồ thị.",
    },
  ],
} as const;

describe("textbook grounding contract", () => {
  it("keeps the domain claim analyzer as the exact shared ai-contracts implementation", () => {
    expect(analyzeGroundedClaimEvidence).toBe(analyzeGroundedClaimEvidenceFromAiContracts);
  });
  it("hydrates T1 only from frozen evidence", () => {
    expect(hydrateGroundedCitations([{ ref: "T1" }], pack)).toEqual([
      {
        ref: "T1",
        sourceId: pack.evidence[0].sourceId,
        chunkId: pack.evidence[0].chunkId,
        pageStart: 34,
        pageEnd: 35,
      },
    ]);
  });

  it("rejects an unknown model token without expanding evidence", () => {
    expect(() => validateGroundedRefs(["T9"], pack)).toThrow("unknown_grounding_ref");
    expect(pack.evidence.map((item) => item.ref)).toEqual(["T1", "V1"]);
  });

  it("does not expose trusted identifiers in the model-facing catalog", () => {
    expect(toModelGroundingCatalog(pack)).toEqual({
      textbookLabel: pack.textbookLabel,
      lessonTitle: pack.lessonTitle,
      pageStart: 34,
      pageEnd: 52,
      evidence: [
        {
          ref: "T1",
          kind: "text",
          pageStart: 34,
          pageEnd: 35,
          headingPath: ["Chương IV", "Bài 1"],
          text: "Tích phân xác định được trình bày ở trang 34.",
          label: null,
          caption: null,
        },
        {
          ref: "V1",
          kind: "diagram",
          pageStart: 36,
          pageEnd: 36,
          headingPath: ["Chương IV", "Bài 1"],
          text: "Sơ đồ minh hoạ diện tích hình phẳng.",
          label: "Hình 4.1",
          caption: "Diện tích hình phẳng giới hạn bởi đồ thị.",
        },
      ],
    });
  });

  it("rejects extra client-controlled scope fields", () => {
    expect(() => parseTextbookScopeV1({ ...scope, pageStart: 1 })).toThrow("invalid_textbook_scope");
  });

  it.each([
    "Chứng minh x^2 + y^2 = 1",
    "Tính $\\frac{a}{b}$",
    "Nhận biết y = ax + b",
    "công thức tính diện tích",
    "Sử dụng \\sqrt{x} và \\leq để so sánh",
    "Tìm phương trình đường thẳng",
    "Lập hệ phương trình",
    "Giải bất phương trình",
    "Tính $x+1$",
    "Biểu diễn \\(x+y\\)",
    "So sánh \\[x+y\\]",
    "Tính \\(f(x)\\)",
    "Xét \\[A[1]\\]",
    "Bỏ \\(\\) rồi dùng \\(g(x)\\)",
    "Tính $x\\$y$",
    "Thiếu \\( rồi dùng $x+1$",
    "Thiếu $ rồi dùng \\(x\\)",
    "Tính $$x+y$$",
    "Xét $$f(x)+A[1]$$",
    "Bỏ $$$$ rồi dùng $$g(x)$$",
    "Thiếu $$ rồi dùng \\(x\\)",
    "Tính $$x\\$y$$",
    "Thiếu $$ rồi dùng $x$",
    "Xét $$x\\(y$$",
    "Xét $$x\\[y$$",
    "Xét $x\\(y$",
    "Xét \\(x$y\\)",
    "Thiếu \\[ rồi dùng $$x$$",
    "Thiếu $ rồi dùng \\[x\\]",
    "Thiếu \\( rồi \\[ rồi $$ rồi dùng $x$",
    "Xác định x₁ và x₂",
    "Xác định x² và y³",
    "Xác định x_1 và x_{i}",
    "TÌM PHƯƠNG TRÌNH ĐƯỜNG THẲNG.",
    "Tìm nghiệm của phương trình",
    "TÌM NGHIỆM THỰC CỦA PHƯƠNG TRÌNH",
    "Tìm nghiệm của phương trình".normalize("NFD"),
    "Lập nhanh một hệ phương trình",
  ])("detects explicit normalized formula syntax: %s", (text) => {
    expect(analyzeGroundedClaimEvidence([text], ["text"])).toMatchObject({
      hasFormulaClaim: true,
      hasFormulaEvidence: false,
    });
  });

  it.each([
    "Quan sát hình bên",
    "Đọc bảng sau",
    "Phân tích ảnh trong sách",
    "Nhận xét biểu đồ",
    "Mô tả sơ đồ",
    "Khảo sát đồ thị",
    "Quan sát hình.",
    "Dựa vào hình, nhận xét",
    "Đọc bảng.",
    "Xem ảnh.",
    "Phân tích ảnh.",
    "Quan sát kỹ hình.",
    "Xem kỹ ảnh.",
    "Đọc thật kỹ bảng.",
    "DỰA VÀO CÁC CHI TIẾT TRONG HÌNH",
    "Quan sát kỹ hình.".normalize("NFD"),
    "QUAN SÁT HÌNH.",
    "Đọc bảng.".normalize("NFD"),
    "hình bên",
    "bảng sau",
    "ảnh trong sách",
    "HÌNH BÊN.",
    "ảnh trong sách".normalize("NFD"),
    "Nội dung. hình bên",
    "Mục tiêu — bảng sau",
    "Thảo luận / ảnh trong sách",
    "Quan sát kỹ\u000Bhình bên",
  ])("detects an explicit normalized visual claim: %s", (text) => {
    expect(analyzeGroundedClaimEvidence([text], ["text"])).toMatchObject({
      hasVisualClaim: true,
      hasVisualEvidence: false,
    });
  });

  it.each([
    "Phương trình",
    "Nêu nội dung trọng tâm của Phương trình mặt phẳng",
    "Vận dụng kiến thức Phương trình mặt phẳng để giải quyết bài tập cơ bản",
    "Tham gia hoạt động hình thành kiến thức",
    "Hoàn thành bảng kiểm tự đánh giá",
    "Phân tích ảnh hưởng của nhiệt độ",
    "Quan sát hình thành thói quen học tập",
    "Đọc bảng kiểm tự đánh giá",
    "student_name",
    "aria_label",
    "user_id",
    "K_W_L",
    "Tìm hiểu phương trình mặt phẳng",
    "Tìm nội dung, phương trình mặt phẳng",
    "Tìm nội dung cơ bản trước khi học về phương trình",
    "Quan sát kỹ. Hình thành kiến thức",
    "Quan sát thật cẩn thận các chi tiết rồi mới đến hình.",
    "Xem kỹ, ảnh hưởng của nhiệt độ",
    "Thiếu \\(f(x)",
    "Rỗng \\(\\)",
    "Escaped \\\\(x\\)",
    "Thiếu $x",
    "Rỗng $$",
    "Rỗng $$$$",
    "Rỗng $$   $$",
    "Thiếu $$x+y",
    "Escaped \\$\\$x+y\\$\\$",
    "Tìm nội dung — phương trình mặt phẳng",
    "Quan sát kỹ — hình",
    "Nêu nội dung (phương trình mặt phẳng)",
    "Xem kỹ / ảnh",
    "Tìm nội dung\rphương trình mặt phẳng",
    "Tìm nội dung\nphương trình mặt phẳng",
    "Tìm nội dung\r\nphương trình mặt phẳng",
    "Tìm nội dung\u2028phương trình mặt phẳng",
    "Tìm nội dung\u2029phương trình mặt phẳng",
    "Tìm nội dung\u0085phương trình mặt phẳng",
    "Nêu nội dung\u000Cphương trình mặt phẳng",
  ])("does not turn generic Vietnamese prose into a specialist claim: %s", (text) => {
    expect(analyzeGroundedClaimEvidence([text], ["text"])).toEqual({
      hasFormulaClaim: false,
      hasVisualClaim: false,
      hasNumericClaim: false,
      hasFormulaEvidence: false,
      hasVisualEvidence: false,
    });
  });

  it.each([
    "student_1",
    "aria_2",
    "user_42",
  ])("does not treat a multi-letter numbered identifier as a formula subscript: %s", (text) => {
    expect(analyzeGroundedClaimEvidence([text], ["text"])).toMatchObject({
      hasFormulaClaim: false,
      hasVisualClaim: false,
    });
  });

  it("keeps delimiter scanning bounded on a long malformed opener stream", () => {
    const malformed = "\\(".repeat(20_000);
    const escapedRun = "\\".repeat(20_000);
    const emptyDisplayRun = "$$".repeat(20_000);
    expect(analyzeGroundedClaimEvidence([malformed], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([escapedRun], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([emptyDisplayRun], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([`${malformed}$x$`], ["text"]).hasFormulaClaim).toBe(true);
  });

  it("scales linearly across adversarial backslash runs", () => {
    analyzeGroundedClaimEvidence(["\\".repeat(1_000)], ["text"]);
    const elapsed = [5_000, 10_000, 20_000, 40_000].map((size) => {
      const startedAt = performance.now();
      expect(analyzeGroundedClaimEvidence(["\\".repeat(size)], ["text"]).hasFormulaClaim)
        .toBe(false);
      return performance.now() - startedAt;
    });

    expect(elapsed[3]!).toBeLessThan(500);
    expect(elapsed[3]! / Math.max(elapsed[2]!, 0.1)).toBeLessThan(3.2);
  });

  it("does not join separate structured claim parts into one action or delimiter", () => {
    expect(analyzeGroundedClaimEvidence(
      ["Tìm nội dung", "phương trình mặt phẳng"],
      ["text"],
    ).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence(["Tính $x", "y$"], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence(["Quan sát kỹ", "hình"], ["text"]).hasVisualClaim)
      .toBe(false);
  });

  it.each([
    ["CR", "\r"],
    ["LF", "\n"],
    ["CRLF", "\r\n"],
    ["LS", "\u2028"],
    ["PS", "\u2029"],
    ["NEL", "\u0085"],
    ["VT", "\u000B"],
    ["FF", "\u000C"],
  ])("does not close a math delimiter across the %s line boundary", (_name, boundary) => {
    expect(analyzeGroundedClaimEvidence([`$x${boundary}y$`], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([`$$x${boundary}y$$`], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([`\\(x${boundary}y\\)`], ["text"]).hasFormulaClaim).toBe(false);
    expect(analyzeGroundedClaimEvidence([`\\[x${boundary}y\\]`], ["text"]).hasFormulaClaim).toBe(false);
  });

  it("uses the exact formula and image/table/diagram evidence-kind policy", () => {
    expect(analyzeGroundedClaimEvidence(
      ["Viết công thức và đọc bảng sau"],
      ["formula", "table"],
    )).toEqual({
      hasFormulaClaim: true,
      hasVisualClaim: true,
      hasNumericClaim: false,
      hasFormulaEvidence: true,
      hasVisualEvidence: true,
    });
    expect(analyzeGroundedClaimEvidence(["Quan sát hình bên"], ["callout"])).toMatchObject({
      hasVisualClaim: true,
      hasVisualEvidence: false,
    });
  });
});
