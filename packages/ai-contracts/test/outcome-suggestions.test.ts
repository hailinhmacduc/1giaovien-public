import { describe, it, expect } from "vitest";
import { createFakeGateway } from "../src/adapters/fake.js";
import { OUTCOME_SUGGESTIONS_JSON_SCHEMA, parseOutcomeSuggestions } from "../src/outcome-suggestions.js";

describe("outcome suggestions", () => {
  it("fake gateway returns parseable outcomes for the suggest task", async () => {
    const gateway = createFakeGateway();
    const raw = await gateway.generateStructured(
      "planner",
      {
        task: "suggest_outcomes",
        title: "Phương trình mặt phẳng",
        textbookEvidence: {
          textbookLabel: "Toán 12 – Kết nối tri thức",
          pageStart: 48,
          pageEnd: 52,
          evidence: [
            {
              ref: "T1",
              kind: "text",
              pageStart: 48,
              pageEnd: 48,
              headingPath: ["Bài 12"],
              text: "Phương trình mặt phẳng.",
              label: null,
              caption: null,
            },
          ],
        },
      },
      OUTCOME_SUGGESTIONS_JSON_SCHEMA
    );
    const parsed = parseOutcomeSuggestions(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.outcomes.length).toBeGreaterThan(0);
      expect(parsed.value.outcomes[0]?.text_vi).toContain("Phương trình mặt phẳng");
      expect(parsed.value.outcomes[0]?.sourceRefs).toEqual(["T1"]);
    }
  });

  it("planner alias without the marker still returns the outline (unchanged)", async () => {
    const gateway = createFakeGateway();
    const raw = await gateway.generateStructured("planner", { title: "x" }, {});
    expect(raw).toHaveProperty("objectives");
    expect(raw).toHaveProperty("activities");
  });

  it("returns specialist formula and diagram outcomes with the exact matching refs", async () => {
    const raw = await createFakeGateway().generateStructured("planner", {
      task: "suggest_outcomes", title: "Ứng dụng đạo hàm", textbookEvidence: { evidence: [
        { ref: "T1", kind: "text", text: "Khảo sát hàm số." },
        { ref: "T2", kind: "formula", text: "f'(x) = 2x + 1" },
        { ref: "V1", kind: "diagram", label: "Hình 1", caption: "Biểu đồ chuyển động" },
      ] },
    }, OUTCOME_SUGGESTIONS_JSON_SCHEMA) as { outcomes: Array<{ text_vi: string; sourceRefs: string[] }> };
    expect(raw.outcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ text_vi: expect.stringContaining("f'(x) = 2x + 1"), sourceRefs: ["T2"] }),
      expect.objectContaining({ text_vi: expect.stringMatching(/biểu đồ chuyển động/iu), sourceRefs: ["V1"] }),
    ]));
  });

  it("parseOutcomeSuggestions rejects bad shapes", () => {
    expect(parseOutcomeSuggestions({}).ok).toBe(false);
    expect(parseOutcomeSuggestions({ outcomes: [] }).ok).toBe(false); // min 1
    expect(parseOutcomeSuggestions({ outcomes: [{ text_vi: "ok", code: null }] }).ok).toBe(false);
    expect(parseOutcomeSuggestions({ outcomes: [{ text_vi: "ok", code: null, sourceRefs: ["T1"] }] }).ok).toBe(true);
  });
});
