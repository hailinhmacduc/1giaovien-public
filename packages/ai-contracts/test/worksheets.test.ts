import { describe, expect, it } from "vitest";
import { createFakeGateway } from "../src/adapters/fake.js";
import {
  WORKSHEET_BLUEPRINT_JSON_SCHEMA,
  WORKSHEET_DOCUMENT_JSON_SCHEMA,
  buildWorksheetGenerateInput,
  buildWorksheetPlanInput,
} from "../src/worksheets.js";
import { QUEUE } from "../../domain/src/queue.js";

const source = {
  sourceType: "LESSON_PLAN" as const,
  lessonPlanVersionId: "11111111-1111-4111-8111-111111111111",
  title: "Phân số",
  grade: 4,
  subject: "Toán",
  durationMinutes: 45,
  objectives: ["LO-1", "LO-2"],
  activities: [{ id: "a1", title: "Khám phá", content: ["Quan sát hình"] }],
};

const settings = {
  sourceType: "LESSON_PLAN" as const,
  lessonPlanVersionId: source.lessonPlanVersionId,
  worksheetType: "PRACTICE" as const,
  targetMinutes: 15,
  questionRange: { min: 8, max: 10 },
  difficulty: "STANDARD" as const,
  variantMode: "SINGLE" as const,
  includeTeacherAnswer: true,
};

describe("Phiếu học tập AI contracts", () => {
  it("builds sanitized planner/generator inputs with the frozen source", () => {
    expect(buildWorksheetPlanInput({ source, settings })).toMatchObject({
      task: "worksheet_plan",
      source: { lessonPlanVersionId: source.lessonPlanVersionId, objectives: source.objectives },
      settings,
    });
    expect(buildWorksheetGenerateInput({ source, settings, blueprint: { schemaVersion: "worksheet-blueprint-v1" } })).toMatchObject({
      task: "worksheet_generate",
      blueprint: { schemaVersion: "worksheet-blueprint-v1" },
    });
  });

  it("returns four bounded blueprint sections and a schema-shaped document", async () => {
    const gateway = createFakeGateway();
    const blueprint = await gateway.generateStructured<Record<string, any>>(
      "planner",
      buildWorksheetPlanInput({ source, settings }),
      WORKSHEET_BLUEPRINT_JSON_SCHEMA,
    );
    expect(blueprint.sections).toHaveLength(4);
    expect(blueprint.totalQuestionCount).toBeGreaterThanOrEqual(settings.questionRange.min);
    expect(blueprint.totalQuestionCount).toBeLessThanOrEqual(settings.questionRange.max);
    expect(blueprint.learningOutcomeIds).toEqual(expect.arrayContaining(source.objectives));

    const document = await gateway.generateStructured<Record<string, any>>(
      "writer",
      buildWorksheetGenerateInput({ source, settings, blueprint }),
      WORKSHEET_DOCUMENT_JSON_SCHEMA,
    );
    const questions = document.sections.flatMap((section: any) => section.questions);
    expect(questions.length).toBe(blueprint.totalQuestionCount);
    expect(questions.every((question: any) => "answer" in question && question.learning_outcome_ids.length > 0)).toBe(true);
  });

  it("rewrites only the requested question and keeps queue names stable", async () => {
    const gateway = createFakeGateway();
    const blueprint = await gateway.generateStructured<Record<string, any>>("planner", buildWorksheetPlanInput({ source, settings }), WORKSHEET_BLUEPRINT_JSON_SCHEMA);
    const document = await gateway.generateStructured<Record<string, any>>("writer", buildWorksheetGenerateInput({ source, settings, blueprint }), WORKSHEET_DOCUMENT_JSON_SCHEMA);
    const target = document.sections[0].questions[0];
    const rewritten = await gateway.generateStructured<Record<string, any>>("writer", {
      task: "worksheet_rewrite_question", document, questionId: target.id,
    }, WORKSHEET_DOCUMENT_JSON_SCHEMA);
    expect(rewritten.sections[0].questions[0].id).toBe(target.id);
    expect(rewritten.sections[0].questions[0].prompt).not.toBe(target.prompt);
    expect(rewritten.sections.slice(1)).toEqual(document.sections.slice(1));
    expect(QUEUE.worksheet).toBe("worksheet.generate");
    expect(QUEUE.worksheetExport).toBe("worksheet.export");
  });
});
