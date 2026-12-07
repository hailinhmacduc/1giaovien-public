import { describe, expect, it, vi } from "vitest";
import { createFakeGateway, type AIGateway, type TaskAlias } from "@soanday/ai-contracts";
import type { GroundingPackV1 } from "@soanday/domain";
import { suggestGroundedOutcomes, OutcomeSuggestionServiceError } from "../lib/curriculum/suggest-grounded-outcomes.js";

const SCOPE = {
  gradeId: 12,
  subjectId: "11111111-1111-1111-1111-111111111111",
  editionId: "00000000-0000-0000-0000-000000000010",
  textbookLessonId: "00000000-0000-0000-0000-000000000011",
};

const PACK: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: SCOPE,
  textbookLabel: "Toán 12 – Kết nối tri thức",
  lessonTitle: "Phương trình mặt phẳng",
  pageStart: 48,
  pageEnd: 52,
  evidence: [
    {
      ref: "T1",
      kind: "text",
      sourceId: "00000000-0000-0000-0000-000000000012",
      chunkId: "00000000-0000-0000-0000-000000000013",
      assetId: null,
      editionId: SCOPE.editionId,
      pageStart: 48,
      pageEnd: 48,
      contentHash: "a".repeat(64),
      headingPath: ["Bài 12", "Phương trình mặt phẳng"],
      text: "Phương trình mặt phẳng có dạng tổng quát.",
      label: null,
      caption: null,
    },
  ],
};

const FORMULA_PACK: GroundingPackV1 = {
  ...PACK,
  evidence: [
    ...PACK.evidence,
    {
      ref: "T2",
      kind: "formula",
      sourceId: "00000000-0000-0000-0000-000000000014",
      chunkId: "00000000-0000-0000-0000-000000000015",
      assetId: null,
      editionId: SCOPE.editionId,
      pageStart: 49,
      pageEnd: 49,
      contentHash: "b".repeat(64),
      headingPath: ["Bài 12", "Công thức"],
      text: "Mặt phẳng có phương trình Ax + By + Cz + D = 0.",
      label: null,
      caption: null,
    },
  ],
};

const DIAGRAM_PACK: GroundingPackV1 = {
  ...PACK,
  evidence: [
    ...PACK.evidence,
    {
      ref: "V1",
      kind: "diagram",
      sourceId: "00000000-0000-0000-0000-000000000016",
      chunkId: null,
      assetId: "00000000-0000-0000-0000-000000000017",
      editionId: SCOPE.editionId,
      pageStart: 50,
      pageEnd: 50,
      contentHash: "c".repeat(64),
      headingPath: ["Bài 12", "Minh hoạ"],
      text: "",
      label: "Hình 12.1",
      caption: "Sơ đồ vị trí tương đối.",
    },
  ],
};

const TABLE_PACK: GroundingPackV1 = {
  ...PACK,
  evidence: [
    ...PACK.evidence,
    {
      ref: "V1",
      kind: "table",
      sourceId: "00000000-0000-0000-0000-000000000018",
      chunkId: null,
      assetId: "00000000-0000-0000-0000-000000000019",
      editionId: SCOPE.editionId,
      pageStart: 51,
      pageEnd: 51,
      contentHash: "d".repeat(64),
      headingPath: ["Bài 12", "Dữ liệu"],
      text: "",
      label: "Bảng 12.1",
      caption: "Bảng hệ số của phương trình.",
    },
  ],
};

const SYSTEM_NORMALIZED_PACK: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: { ...SCOPE },
  textbookLabel: "Toán 12 – Nguồn chuẩn hoá máy",
  lessonTitle: PACK.lessonTitle,
  pageStart: 48,
  pageEnd: 52,
  evidence: [{
    ...PACK.evidence[0]!,
    sourceId: "00000000-0000-0000-0000-000000000020",
    chunkId: "00000000-0000-0000-0000-000000000021",
    contentHash: "e".repeat(64),
    text: "Nội dung đã được chuẩn hoá thành cùng hợp đồng grounding.",
  }],
};

function gatewayReturningOutcomes(outcomes: unknown[]): AIGateway {
  return {
    async generateStructured<T>() {
      return { outcomes } as T;
    },
  };
}

describe("suggestGroundedOutcomes", () => {
  it("tells the model which evidence kinds are actually available", async () => {
    let modelInput: Record<string, unknown> | undefined;
    const gateway: AIGateway = {
      async generateStructured<T>(_alias: TaskAlias, input: unknown, _schema: object) {
        modelInput = input as Record<string, unknown>;
        return {
          outcomes: [{ code: null, text_vi: "Nêu được nội dung trọng tâm.", sourceRefs: ["T1"] }],
        } as T;
      },
    };

    await suggestGroundedOutcomes({
      db: {} as never,
      gateway,
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => PACK,
    });

    expect(modelInput?.groundingInstruction).toContain("Evidence kinds hiện có: text");
    expect(modelInput?.groundingInstruction).toContain("không dùng các từ hoặc yêu cầu về hình ảnh");
  });

  it("returns only SGK-ref-bearing suggestions from the frozen evidence catalog", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: createFakeGateway(),
      scope: SCOPE,
      title: "Phương trình mặt phẳng",
      topic: "",
      retrieveGroundingPack: async () => PACK,
    });

    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.every((item) => item.sourceRefs.every((ref) => ref === "T1"))).toBe(true);
  });

  it("fails closed before the model call when the selected SGK scope is absent", async () => {
    const gateway = { generateStructured: vi.fn() } as unknown as AIGateway;

    await expect(
      suggestGroundedOutcomes({
        db: {} as never,
        gateway,
        scope: undefined,
        title: "Phương trình mặt phẳng",
        topic: "",
        retrieveGroundingPack: async () => PACK,
      }),
    ).rejects.toMatchObject({ code: "needs_sgk_source" } satisfies Partial<OutcomeSuggestionServiceError>);

    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("fails before the model call when the typed title conflicts with the selected SGK lesson", async () => {
    const gateway = { generateStructured: vi.fn() } as unknown as AIGateway;

    await expect(
      suggestGroundedOutcomes({
        db: {} as never,
        gateway,
        scope: SCOPE,
        title: "Đường tiệm cận của đồ thị hàm số",
        topic: "",
        retrieveGroundingPack: async () => PACK,
      }),
    ).rejects.toMatchObject({ code: "lesson_title_mismatch" });

    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("rejects a model-provided reference that is not in the frozen catalog", async () => {
    const gateway = gatewayReturningOutcomes([
      { code: null, text_vi: "Nêu được nội dung.", sourceRefs: ["T9"] },
    ]);

    await expect(
      suggestGroundedOutcomes({
        db: {} as never,
        gateway,
        scope: SCOPE,
        title: "Phương trình mặt phẳng",
        topic: "",
        retrieveGroundingPack: async () => PACK,
      }),
    ).rejects.toMatchObject({ code: "invalid_ai_output" } satisfies Partial<OutcomeSuggestionServiceError>);
  });

  it.each([
    ["human-normalized", PACK],
    ["system-normalized", SYSTEM_NORMALIZED_PACK],
  ] as const)("consumes an independently constructed %s GroundingPackV1 fixture", async (_source, pack) => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Nêu được nội dung trọng tâm.", sourceRefs: ["T1"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => pack,
    });

    expect(result.items).toEqual([
      { code: null, text_vi: "Nêu được nội dung trọng tâm.", sourceRefs: ["T1"] },
    ]);
  });

  it("accepts a formula claim only when that outcome cites formula evidence", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Viết được công thức phương trình mặt phẳng.", sourceRefs: ["T2"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => FORMULA_PACK,
    });

    expect(result.items[0]?.sourceRefs).toEqual(["T2"]);
  });

  it("rejects a formula claim licensed only by generic text evidence", async () => {
    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Viết được công thức phương trình mặt phẳng.", sourceRefs: ["T1"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => FORMULA_PACK,
    })).rejects.toMatchObject({ code: "invalid_ai_output" });
  });

  it("keeps safe outcomes when one model item makes an unsupported claim", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Nêu được nội dung trọng tâm của bài học.", sourceRefs: ["T1"] },
        { code: null, text_vi: "Viết được công thức phương trình mặt phẳng.", sourceRefs: ["T1"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => PACK,
    });

    expect(result.items).toEqual([
      { code: null, text_vi: "Nêu được nội dung trọng tâm của bài học.", sourceRefs: ["T1"] },
    ]);
  });

  it("accepts deterministic fake-gateway formula suggestions through the real specialist validator", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: createFakeGateway(),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => FORMULA_PACK,
    });
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceRefs: ["T2"],
        text_vi: expect.stringMatching(/Ax \+ By \+ Cz \+ D = 0/u),
      }),
    ]));
  });

  it("accepts a visual claim only when that outcome cites image, table or diagram evidence", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Phân tích được sơ đồ vị trí tương đối.", sourceRefs: ["V1"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => DIAGRAM_PACK,
    });

    expect(result.items[0]?.sourceRefs).toEqual(["V1"]);
  });

  it("accepts deterministic fake-gateway diagram suggestions through the real specialist validator", async () => {
    const diagramTitle = "Đọc biểu đồ chuyển động";
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: createFakeGateway(),
      scope: SCOPE,
      title: diagramTitle,
      topic: "",
      retrieveGroundingPack: async () => ({ ...DIAGRAM_PACK, lessonTitle: diagramTitle }),
    });
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceRefs: ["V1"], text_vi: expect.stringMatching(/sơ đồ vị trí tương đối/iu) }),
    ]));
  });

  it("accepts an explicit table claim when that outcome cites table evidence", async () => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Đọc bảng sau và nhận xét hệ số.", sourceRefs: ["V1"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => TABLE_PACK,
    });

    expect(result.items[0]?.sourceRefs).toEqual(["V1"]);
  });

  it.each([
    "Chứng minh x^2 + y^2 = 1",
    "Tính $\\frac{a}{b}$",
    "Nhận biết y = ax + b",
    "công thức tính diện tích",
    "Tìm phương trình đường thẳng",
    "Lập hệ phương trình",
    "Giải bất phương trình",
    "Tính $x+1$",
    "Biểu diễn \\(x+y\\)",
    "So sánh \\[x+y\\]",
    "Tính \\(f(x)\\)",
    "Tính $$x+y$$",
    "Thiếu $$ rồi dùng $x$",
    "Xét $$x\\(y$$",
    "Xét \\(x$y\\)",
    "Xác định x₁ và x₂",
    "Tìm nghiệm của phương trình",
  ])("rejects explicit formula syntax licensed only by text: %s", async (text) => {
    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([{ code: null, text_vi: text, sourceRefs: ["T1"] }]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => PACK,
    })).rejects.toMatchObject({ code: "invalid_ai_output" });
  });

  it.each([
    "Quan sát hình bên",
    "Đọc bảng sau",
    "Phân tích ảnh trong sách",
    "Quan sát hình.",
    "Dựa vào hình, nhận xét",
    "Đọc bảng.",
    "Xem ảnh.",
    "Phân tích ảnh.",
    "Quan sát kỹ hình.",
    "Xem kỹ ảnh.",
    "hình bên",
    "bảng sau",
    "ảnh trong sách",
    "Nội dung. hình bên",
    "Mục tiêu — bảng sau",
    "Thảo luận / ảnh trong sách",
    "Quan sát kỹ\u000Bhình bên",
  ])("rejects explicit visual syntax licensed only by text: %s", async (text) => {
    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([{ code: null, text_vi: text, sourceRefs: ["T1"] }]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => PACK,
    })).rejects.toMatchObject({ code: "invalid_ai_output" });
  });

  it.each([
    "Phương trình",
    "Nêu nội dung trọng tâm của Phương trình mặt phẳng",
    "Tham gia hoạt động hình thành kiến thức",
    "Hoàn thành bảng kiểm tự đánh giá",
    "Phân tích ảnh hưởng của nhiệt độ",
    "Quan sát hình thành thói quen học tập",
    "Đọc bảng kiểm tự đánh giá",
    "student_name",
    "aria_label",
    "user_id",
    "student_1",
    "aria_2",
    "user_42",
    "K_W_L",
    "Tìm hiểu phương trình mặt phẳng",
    "Tìm nội dung, phương trình mặt phẳng",
    "Quan sát thật cẩn thận các chi tiết rồi mới đến hình.",
    "Xem kỹ, ảnh hưởng của nhiệt độ",
    "Thiếu \\(f(x)",
    "Rỗng $$",
    "Rỗng $$$$",
    "Thiếu $$x+y",
    "Escaped \\$\\$x+y\\$\\$",
    "Tìm nội dung — phương trình mặt phẳng",
    "Quan sát kỹ — hình",
    "Nêu nội dung (phương trình mặt phẳng)",
    "Xem kỹ / ảnh",
    "Tìm nội dung\u0085phương trình mặt phẳng",
    "Nêu nội dung\u000Cphương trình mặt phẳng",
  ])("keeps generic prose text-grounded without a specialist false positive: %s", async (text) => {
    const result = await suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([{ code: null, text_vi: text, sourceRefs: ["T1"] }]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => PACK,
    });

    expect(result.items[0]?.sourceRefs).toEqual(["T1"]);
  });

  it("rejects a visual claim licensed only by formula evidence", async () => {
    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway: gatewayReturningOutcomes([
        { code: null, text_vi: "Phân tích được sơ đồ vị trí tương đối.", sourceRefs: ["T2"] },
      ]),
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => FORMULA_PACK,
    })).rejects.toMatchObject({ code: "invalid_ai_output" });
  });

  it("fails closed before the model when retrieval returns a pack for another exact scope", async () => {
    const gateway = { generateStructured: vi.fn() } as unknown as AIGateway;

    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway,
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => ({
        ...PACK,
        scope: { ...SCOPE, textbookLessonId: "00000000-0000-0000-0000-000000000099" },
      }),
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("fails closed before the model when retrieval returns an invalid pack", async () => {
    const gateway = { generateStructured: vi.fn() } as unknown as AIGateway;

    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway,
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => ({
        ...PACK,
        evidence: [{ ...PACK.evidence[0]!, pageStart: 99, pageEnd: 99 }],
      }),
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });

  it("fails closed before the model when retrieval returns an unknown evidence kind", async () => {
    const gateway = { generateStructured: vi.fn() } as unknown as AIGateway;

    await expect(suggestGroundedOutcomes({
      db: {} as never,
      gateway,
      scope: SCOPE,
      title: PACK.lessonTitle,
      topic: "",
      retrieveGroundingPack: async () => ({
        ...PACK,
        evidence: [{ ...PACK.evidence[0]!, kind: "chart" }],
      }) as never,
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    expect(gateway.generateStructured).not.toHaveBeenCalled();
  });
});
