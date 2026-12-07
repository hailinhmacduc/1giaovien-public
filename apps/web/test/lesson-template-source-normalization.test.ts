import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeLessonPlanForContribution } from "../lib/lesson-templates/contribution-service.js";

const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/fixtures/toan-lop12-v2.json"), "utf8")).plan;

describe("normalizeLessonPlanForContribution", () => {
  it("adapts a valid lesson-plan-v2 source into canonical lesson-plan-v1 content", () => {
    const normalized = normalizeLessonPlanForContribution(fixture);

    expect(normalized?.sourceSchemaVersion).toBe("lesson-plan-v2");
    expect(normalized?.content.schemaVersion).toBe("lesson-plan-v1");
    expect(normalized?.content.metadata).toMatchObject({ title: "Phương trình đường thẳng trong mặt phẳng tọa độ", grade: 12, subject: "Toán" });
    expect(normalized?.content.activities.length).toBeGreaterThan(0);
  });

  it("fails closed for malformed or unsupported source content", () => {
    expect(normalizeLessonPlanForContribution({ schemaVersion: "lesson-plan-v2", metadata: {} })).toBeNull();
    expect(normalizeLessonPlanForContribution({ schemaVersion: "unknown" })).toBeNull();
  });
});

describe("deriveContributionSummary", () => {
  it("uses the plan's own objectives so library cards stop reading identically", async () => {
    const { deriveContributionSummary } = await import("../lib/lesson-templates/contribution-service.js");
    expect(deriveContributionSummary({
      objectives: [{ text: "Nêu được định nghĩa tiệm cận ngang." }, { text: "Xác định được tiệm cận đứng." }, { text: "Bỏ qua." }],
    })).toBe("Nêu được định nghĩa tiệm cận ngang. Xác định được tiệm cận đứng.");
  });

  it("returns null when there is nothing real to summarise", async () => {
    const { deriveContributionSummary } = await import("../lib/lesson-templates/contribution-service.js");
    expect(deriveContributionSummary({ objectives: [] })).toBeNull();
    expect(deriveContributionSummary({})).toBeNull();
    expect(deriveContributionSummary(null)).toBeNull();
  });
});
