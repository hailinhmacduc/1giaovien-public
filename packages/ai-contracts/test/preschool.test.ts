import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  PRESCHOOL_ILLUSTRATIONS,
  PRESCHOOL_ILLUSTRATION_KEYS,
  createFakeGateway,
  isPexelsPhotoRef,
  preschoolPlanPhotoPaths,
  preschoolIllustrationLabel,
  preschoolPlanContentSchema,
  preschoolDraftJsonSchema,
  preschoolDraftSchema,
  preschoolGenerationInputSchema,
  preschoolGenerationPrompt,
} from "../src/index.js";

const validInput = {
  topic: "Khám phá lá cây",
  ageGroup: "4-5" as const,
  kind: "activity" as const,
  domain: "cognitive" as const,
  durationMinutes: 25,
  objectives: "Trẻ quan sát màu sắc và hình dạng của lá.",
  materials: "Lá cây lớn, khay quan sát.",
  notes: "Cho trẻ tham gia theo nhịp độ riêng.",
  programFramework: "current-vietnam-preschool" as const,
  className: "Mẫu giáo Nhỡ B1",
  expectedOutcomes: "Trẻ mô tả được một đặc điểm của lá.",
  childContext: "Trẻ hứng thú với vật thật.",
  organization: "Nhóm nhỏ ngoài sân.",
  safetyAndInclusion: "Không dùng lá sắc; cho trẻ diễn đạt bằng cử chỉ.",
  localRequirements: "Mẫu hai cột của trường.",
};

describe("preschool AI contracts", () => {
  it("rejects browser-selected identity and bounded invalid fields", () => {
    expect(() => preschoolGenerationInputSchema.parse({ ...validInput, subscriptionId: randomUUID() })).toThrow();
    expect(() => preschoolGenerationInputSchema.parse({ ...validInput, topic: "" })).toThrow();
    expect(() => preschoolGenerationInputSchema.parse({ ...validInput, durationMinutes: 121 })).toThrow();
  });

  it("accepts the manual activity shape and fixed Monday-Friday week shape", () => {
    const activity = {
      title: "Khám phá lá cây",
      ageGroup: "4-5",
      kind: "activity",
      scheduledDate: null,
      scheduledTime: null,
      content: {
        schemaVersion: "preschool-plan-v1",
        theme: "Cây xanh",
        domain: "cognitive",
        durationMinutes: 25,
        objectives: "Quan sát lá cây.",
        preparation: "Lá cây lớn.",
        steps: [{ title: "Khám phá", description: "Trẻ quan sát cùng cô." }],
        observations: "Ghi nhận sự hứng thú, không xếp hạng.",
      },
    };
    expect(preschoolDraftSchema.parse(activity)).toEqual(activity);
    const week = {
      ...activity,
      kind: "week",
      content: {
        ...activity.content,
        steps: ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu"].map((title) => ({
          title,
          description: `Hoạt động ${title}`,
        })),
      },
    };
    expect(preschoolDraftSchema.parse(week)).toEqual(week);
    expect(() => preschoolDraftSchema.parse({ ...week, content: { ...week.content, steps: week.content.steps.slice(0, 4) } })).toThrow();
  });

  it("ships a real bounded JSON schema and a safe Vietnamese prompt", () => {
    expect(preschoolDraftJsonSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["title", "ageGroup", "kind", "content", "scheduledDate", "scheduledTime"],
    });
    const prompt = preschoolGenerationPrompt({ ...validInput, ageGroup: "nursery", kind: "week" });
    expect(prompt).toContain("Thứ hai");
    expect(prompt).toContain("Thứ sáu");
    expect(prompt).toMatch(/không.*xếp hạng/iu);
    expect(prompt).toMatch(/chi tiết nhỏ/iu);
    expect(prompt).toMatch(/không.*tài liệu|không.*trích dẫn/iu);
    expect(prompt).toContain("Chương trình Giáo dục mầm non hiện hành");
    expect(prompt).toContain("quan sát và điều chỉnh kế hoạch");
  });

  it.each(["theme", "day"] as const)("accepts the %s planning level", (kind) => {
    expect(preschoolGenerationInputSchema.parse({ ...validInput, kind }).kind).toBe(kind);
  });

  it("fake writer returns a deterministic schema-valid draft", async () => {
    const result = await createFakeGateway().generateStructured<unknown>(
      "writer",
      { task: "preschool_generation", prompt: preschoolGenerationPrompt(validInput), input: validInput },
      preschoolDraftJsonSchema,
    );
    expect(preschoolDraftSchema.parse(result)).toMatchObject({
      ageGroup: validInput.ageGroup,
      kind: validInput.kind,
      scheduledDate: null,
      scheduledTime: null,
    });
  });

  it("keeps the fake week title valid for the maximum topic length", async () => {
    const input = { ...validInput, kind: "week" as const, topic: "L".repeat(160) };
    const result = await createFakeGateway().generateStructured<unknown>(
      "writer",
      { task: "preschool_generation", prompt: preschoolGenerationPrompt(input), input },
      preschoolDraftJsonSchema,
    );
    const parsed = preschoolDraftSchema.parse(result);
    expect(parsed.title.length).toBeLessThanOrEqual(160);
    expect(parsed.kind).toBe("week");
  });
});

describe("preschool illustration registry", () => {
  it("has unique permanent kebab-case keys with Vietnamese labels and image prompts", () => {
    expect(PRESCHOOL_ILLUSTRATIONS.length).toBeGreaterThanOrEqual(80);
    expect(new Set(PRESCHOOL_ILLUSTRATION_KEYS).size).toBe(PRESCHOOL_ILLUSTRATION_KEYS.length);
    for (const item of PRESCHOOL_ILLUSTRATIONS) {
      expect(item.key).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
      expect(item.label.trim().length).toBeGreaterThan(1);
      expect(item.prompt.trim().length).toBeGreaterThan(5);
    }
    expect(preschoolIllustrationLabel("apple")).toBe("Quả táo");
    expect(preschoolIllustrationLabel("unknown-key")).toBeNull();
  });
});

function v3Draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "Bé vui, bé buồn",
    ageGroup: "4-5",
    kind: "activity",
    scheduledDate: null,
    scheduledTime: null,
    content: {
      schemaVersion: "preschool-plan-v3",
      theme: "Cảm xúc của bé",
      domain: "social",
      durationMinutes: 25,
      summary: "Trẻ nhận biết cảm xúc qua trò chơi gương soi.",
      cover: "emotion-happy",
      objectives: { knowledge: ["Gọi tên vui, buồn."], skills: ["Thể hiện nét mặt."], attitude: ["Quan tâm bạn."] },
      expectedOutcomes: ["Trẻ gọi tên 3 cảm xúc."],
      materials: { teacher: [{ name: "Thẻ tranh cảm xúc", illustration: "emotion-sad" }], children: [{ name: "Gương cầm tay", illustration: null }] },
      steps: [
        { title: "Gây hứng thú", minutes: 5, teacher: ["Hát bài vui."], children: ["Hát cùng cô."], observationCue: "Trẻ hào hứng?", illustration: "singing-together" },
        { title: "Khám phá", minutes: 15, teacher: ["Đưa thẻ tranh."], children: ["Làm nét mặt."], observationCue: "Trẻ gọi tên đúng?", illustration: null },
        { title: "Kết thúc", minutes: 5, teacher: ["Khen trẻ."], children: ["Chia sẻ."], observationCue: "", illustration: null },
      ],
      details: { childContext: "", organization: "Nhóm nhỏ.", safetyAndInclusion: "", familyConnection: "", evaluationAndAdjustment: "" },
      ...overrides,
    } as any,
  };
}

describe("preschool-plan-v3", () => {
  it("accepts a concise visual activity draft", () => {
    expect(preschoolDraftSchema.parse(v3Draft()).content.schemaVersion).toBe("preschool-plan-v3");
  });

  it("rejects unknown illustration keys", () => {
    expect(() => preschoolDraftSchema.parse(v3Draft({ cover: "not-a-real-key" }))).toThrow();
  });

  it("rejects an activity whose step minutes drift more than 5 minutes from the duration", () => {
    const draft = v3Draft();
    draft.content.steps[1].minutes = 30;
    expect(() => preschoolDraftSchema.parse(draft)).toThrow(/phút/u);
  });

  it("requires AI drafts to carry objectives and teacher/children actions", () => {
    expect(() => preschoolDraftSchema.parse(v3Draft({ objectives: { knowledge: [], skills: [], attitude: [] } }))).toThrow();
    const draft = v3Draft();
    draft.content.steps[0].teacher = [];
    expect(() => preschoolDraftSchema.parse(draft)).toThrow();
  });

  it("allows a blank manual v3 content through the content schema", () => {
    const blank = v3Draft().content;
    const manual = { ...blank, objectives: { knowledge: [], skills: [], attitude: [] }, steps: blank.steps.map((step: any) => ({ ...step, teacher: [], children: [] })) };
    expect(preschoolPlanContentSchema.parse(manual).schemaVersion).toBe("preschool-plan-v3");
  });

  it("keeps the fixed Monday–Friday rule for v3 weeks", () => {
    const week = v3Draft();
    week.kind = "week";
    week.content.steps = ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu"].map((title) => ({ ...week.content.steps[0], title, minutes: 25 }));
    expect(preschoolDraftSchema.parse(week).kind).toBe("week");
    week.content.steps = week.content.steps.slice(0, 4);
    expect(() => preschoolDraftSchema.parse(week)).toThrow();
  });

  it("asks the provider for v3 with the illustration enum and concise writing rules", () => {
    const content = preschoolDraftJsonSchema.properties.content as any;
    expect(content.properties.schemaVersion).toEqual({ const: "preschool-plan-v3" });
    expect(content.properties.cover.anyOf[0].enum).toContain("apple");
    const prompt = preschoolGenerationPrompt(validInput);
    expect(prompt).toContain("preschool-plan-v3");
    expect(prompt).toMatch(/câu ngắn/u);
    expect(prompt).toContain("apple — Quả táo");
    expect(prompt).toMatch(/tổng số phút/u);
  });

  it("fake writer returns a v3 draft", async () => {
    const result = await createFakeGateway().generateStructured<unknown>(
      "writer",
      { task: "preschool_generation", prompt: preschoolGenerationPrompt(validInput), input: validInput },
      preschoolDraftJsonSchema,
    );
    expect(preschoolDraftSchema.parse(result).content.schemaVersion).toBe("preschool-plan-v3");
  });

  it.each(["week", "day", "theme"] as const)("fake writer returns a valid v3 %s draft", async (kind) => {
    const input = { ...validInput, kind };
    const result = await createFakeGateway().generateStructured<unknown>(
      "writer",
      { task: "preschool_generation", prompt: preschoolGenerationPrompt(input), input },
      preschoolDraftJsonSchema,
    );
    expect(preschoolDraftSchema.parse(result).kind).toBe(kind);
  });
});

describe("preschool plan photos", () => {
  const ref = {
    kind: "pexels",
    path: "0d154c8b-07aa-462b-a899-bffc4119c96d/pexels-1234567.jpg",
    alt: "Children playing with blocks",
    photographer: "Nguyễn An",
    photographerUrl: "https://www.pexels.com/@an",
    pexelsUrl: "https://www.pexels.com/photo/1234567/",
  };

  it("accepts Pexels photo refs on the cover and steps", () => {
    const draft = v3Draft({ cover: ref, coverPhotoQuery: "kindergarten classroom" });
    draft.content.steps[1].illustration = ref;
    draft.content.steps[1].photoQuery = "children blocks";
    const parsed = preschoolDraftSchema.parse(draft);
    expect(isPexelsPhotoRef((parsed.content as { cover?: unknown }).cover)).toBe(true);
    expect(preschoolPlanPhotoPaths(parsed.content)).toEqual([ref.path, ref.path]);
  });

  it("rejects malformed refs and photos on materials", () => {
    expect(() => preschoolDraftSchema.parse(v3Draft({ cover: { ...ref, path: "../x.jpg" } }))).toThrow();
    expect(() => preschoolDraftSchema.parse(v3Draft({ cover: { ...ref, kind: "unsplash" } }))).toThrow();
    const draft = v3Draft();
    draft.content.materials.teacher[0].illustration = ref;
    expect(() => preschoolDraftSchema.parse(draft)).toThrow();
  });

  it("keeps stored v3 plans without photo queries valid", () => {
    const parsed = preschoolDraftSchema.parse(v3Draft());
    expect(parsed.content.schemaVersion).toBe("preschool-plan-v3");
    expect(preschoolPlanPhotoPaths(parsed.content)).toEqual([]);
  });

  it("asks the provider for photo queries while visuals stay library-only", () => {
    const content = preschoolDraftJsonSchema.properties.content as any;
    expect(content.required).toContain("coverPhotoQuery");
    expect(content.properties.coverPhotoQuery).toEqual({ type: ["string", "null"], maxLength: 60 });
    expect(content.properties.cover.anyOf).toHaveLength(2);
    expect(content.properties.steps.items.required).toContain("photoQuery");
    expect(preschoolGenerationPrompt(validInput)).toMatch(/photoQuery/u);
  });

  it("fake writer asks for at least one real photo", async () => {
    const result = await createFakeGateway().generateStructured<unknown>(
      "writer",
      { task: "preschool_generation", prompt: preschoolGenerationPrompt(validInput), input: validInput },
      preschoolDraftJsonSchema,
    );
    const parsed = preschoolDraftSchema.parse(result);
    if (parsed.content.schemaVersion !== "preschool-plan-v3") throw new Error("expected v3");
    expect(parsed.content.steps.some((step) => step.illustration === null && typeof step.photoQuery === "string")).toBe(true);
  });
});
