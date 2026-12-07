import { describe, expect, it } from "vitest";
import {
  AI_SLIDE_TASKS,
  parseAiSlideDraftV1,
  parseAiSlideRedesignV1,
} from "../src/ai-slide-deck.js";
import { createFakeGateway } from "../src/adapters/fake.js";
import { SLIDE_PIPELINE_GUIDE_BY_TASK } from "../src/slide-pipeline-guides.js";

function slide(i: number) {
  return { html: `<h1>Slide ${i}</h1><p>Nội dung ${i}</p>`, notes: `Ghi chú ${i}`, image: null };
}

describe("parseAiSlideDraftV1", () => {
  it("chấp nhận một bộ 5 slide hợp lệ", () => {
    const result = parseAiSlideDraftV1({ title: "Bài 21", theme: { css: ".slide{color:#111}" }, slides: [1, 2, 3, 4, 5].map(slide) });
    expect(result.ok).toBe(true);
  });

  it("từ chối bộ chỉ có 3 slide", () => {
    const result = parseAiSlideDraftV1({ title: "Bài 21", theme: { css: "" }, slides: [1, 2, 3].map(slide) });
    expect(result.ok).toBe(false);
  });

  it("từ chối html dài hơn 20000 ký tự", () => {
    const slides = [1, 2, 3, 4].map(slide);
    slides[0] = { ...slides[0]!, html: "x".repeat(20001) };
    expect(parseAiSlideDraftV1({ title: "T", theme: { css: "" }, slides }).ok).toBe(false);
  });

  it("thiếu image thì coi là null, thiếu notes thì là chuỗi rỗng", () => {
    const result = parseAiSlideDraftV1({
      title: "T",
      theme: { css: "" },
      slides: [{ html: "<p>a</p>" }, { html: "<p>b</p>" }, { html: "<p>c</p>" }, { html: "<p>d</p>", image: { prompt: "a red apple", aspect: "square" } }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.slides[0]!.image).toBeNull();
    expect(result.value.slides[0]!.notes).toBe("");
    expect(result.value.slides[3]!.image).toEqual({ prompt: "a red apple", aspect: "square" });
  });
});

describe("parseAiSlideRedesignV1", () => {
  it("chấp nhận một slide, từ chối html rỗng", () => {
    expect(parseAiSlideRedesignV1({ html: "<h2>Mới</h2>", notes: "", image: null }).ok).toBe(true);
    expect(parseAiSlideRedesignV1({ html: "" }).ok).toBe(false);
  });
});

describe("slide_designer task guides", () => {
  it("có guide cho cả hai task", () => {
    expect(SLIDE_PIPELINE_GUIDE_BY_TASK[AI_SLIDE_TASKS.design]).toContain("1280");
    expect(SLIDE_PIPELINE_GUIDE_BY_TASK[AI_SLIDE_TASKS.redesign]).toContain("1280");
  });
});

describe("fake gateway slide_designer", () => {
  it("trả một bộ slide parse được", async () => {
    const gateway = createFakeGateway();
    const out = await gateway.generateStructured("slide_designer", { task: AI_SLIDE_TASKS.design, title: "Bài 21", teacherPrompt: "", source: { kind: "lesson", text: "{}" } }, {});
    expect(parseAiSlideDraftV1(out).ok).toBe(true);
  });

  it("trả một slide khi redesign", async () => {
    const gateway = createFakeGateway();
    const out = await gateway.generateStructured("slide_designer", { task: AI_SLIDE_TASKS.redesign, instruction: "to hơn" }, {});
    expect(parseAiSlideRedesignV1(out).ok).toBe(true);
  });
});
