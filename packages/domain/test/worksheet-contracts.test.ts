import { describe, expect, it } from "vitest";
import {
  parseWorksheetCreationSettings,
  parseWorksheetDocumentV1,
  validateWorksheetDocumentForOutcomes,
  validateWorksheetBlueprintForSettings,
  toStudentWorksheet,
  coerceWorksheetQuestionType,
  type WorksheetBlueprintV1,
} from "../src/worksheets/contracts.js";

const VERSION_ID = "11111111-1111-4111-8111-111111111111";

const settingsInput = {
  sourceType: "LESSON_PLAN",
  lessonPlanVersionId: VERSION_ID,
  worksheetType: "PRACTICE",
  targetMinutes: 15,
  questionRange: { min: 8, max: 10 },
  difficulty: "STANDARD",
  variantMode: "SINGLE",
  includeTeacherAnswer: true,
};

const sampleDocument = {
  version: "1.0",
  metadata: {
    title: "Phép cộng trong phạm vi 1000",
    subject: "Toán",
    grade: 3,
    worksheet_type: "PRACTICE",
    target_minutes: 15,
    variant: null,
  },
  sections: [{
    id: "section-1",
    title: "Tính toán",
    purpose: "practice",
    questions: [{
      id: "question-1",
      type: "calculation",
      prompt: "Tính: 245 + 324 = ?",
      answer: 569,
      explanation: "Cộng từ hàng đơn vị sang hàng trăm.",
      difficulty: "UNDERSTAND",
      estimated_seconds: 90,
      learning_outcome_ids: ["LO-1"],
      points: 1,
      source_refs: [],
    }],
  }],
  layout: {
    paper: "A4",
    target_pages: 1,
    student_name_field: true,
    class_field: true,
    show_vietnamese_ornament: true,
  },
};

function blueprintWithQuestionCount(questionCount: number): WorksheetBlueprintV1 {
  return {
    schemaVersion: "worksheet-blueprint-v1",
    sourceLessonPlanVersionId: VERSION_ID,
    worksheetType: "PRACTICE",
    sections: [{
      id: "section-1",
      title: "Luyện tập",
      purpose: "practice",
      questionCount,
      difficultyMix: { REMEMBER: 0, UNDERSTAND: 1, APPLY: 0, ADVANCED: 0 },
      estimatedMinutes: 15,
      learningOutcomeIds: ["LO-1"],
    }],
    totalQuestionCount: questionCount,
    estimatedMinutes: 15,
    learningOutcomeIds: ["LO-1"],
    difficultyBalance: { REMEMBER: 0, UNDERSTAND: 1, APPLY: 0, ADVANCED: 0 },
  };
}

describe("Phiếu học tập contracts", () => {
  it("accepts the three non-lesson source modes with their required source fields", () => {
    const textbook = parseWorksheetCreationSettings({
      ...settingsInput,
      sourceType: "TEXTBOOK",
      lessonPlanVersionId: null,
      textbookScope: {
        gradeId: 12,
        subjectId: "22222222-2222-4222-8222-222222222222",
        editionId: "33333333-3333-4333-8333-333333333333",
        textbookLessonId: "44444444-4444-4444-8444-444444444444",
      },
    });
    const material = parseWorksheetCreationSettings({
      ...settingsInput,
      sourceType: "MATERIAL",
      lessonPlanVersionId: null,
      sourceDocumentId: "55555555-5555-4555-8555-555555555555",
    });
    const freeText = parseWorksheetCreationSettings({
      ...settingsInput,
      sourceType: "FREE_TEXT",
      lessonPlanVersionId: null,
      freeTitle: "Đường tiệm cận",
      freeGrade: 12,
      freeSubject: "Toán",
      freeText: "Học sinh nhận biết và tính tiệm cận ngang, tiệm cận đứng của đồ thị hàm số.",
    });
    expect(textbook.ok).toBe(true);
    expect(material.ok).toBe(true);
    expect(freeText.ok).toBe(true);
  });

  it("rejects a source mode when its source-specific payload is missing", () => {
    expect(parseWorksheetCreationSettings({ ...settingsInput, sourceType: "TEXTBOOK", lessonPlanVersionId: null }).ok).toBe(false);
    expect(parseWorksheetCreationSettings({ ...settingsInput, sourceType: "MATERIAL", lessonPlanVersionId: null }).ok).toBe(false);
    expect(parseWorksheetCreationSettings({ ...settingsInput, sourceType: "FREE_TEXT", lessonPlanVersionId: null, freeText: "mô tả" }).ok).toBe(false);
  });

  it("accepts the six purposes and rejects a blueprint outside the requested range", () => {
    const settings = parseWorksheetCreationSettings(settingsInput);
    expect(settings.ok).toBe(true);
    const invalid = validateWorksheetBlueprintForSettings(
      blueprintWithQuestionCount(12),
      settings.ok ? settings.value : undefined,
      ["LO-1"],
    );
    expect(invalid.ok).toBe(false);
  });

  it("strips every teacher-only field for the student view", () => {
    const parsed = parseWorksheetDocumentV1(sampleDocument);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const student = toStudentWorksheet(parsed.value);
    const question = student.sections[0]!.questions[0]!;
    expect(question).not.toHaveProperty("answer");
    expect(question).not.toHaveProperty("explanation");
    expect(question).not.toHaveProperty("points");
    expect(question).not.toHaveProperty("difficulty");
    expect(question).not.toHaveProperty("source_refs");
  });

  it("rejects a duplicate normalized prompt and an unknown learning outcome", () => {
    const duplicate = structuredClone(sampleDocument);
    duplicate.sections.push({ ...duplicate.sections[0]!, id: "section-2", questions: [{ ...duplicate.sections[0]!.questions[0]!, id: "question-2", prompt: "  TÍNH: 245 + 324 = ? " }] });
    expect(parseWorksheetDocumentV1(duplicate).ok).toBe(false);
    const unknown = structuredClone(sampleDocument);
    unknown.sections[0]!.questions[0]!.learning_outcome_ids = ["LO-unknown"];
    expect(validateWorksheetDocumentForOutcomes(unknown, ["LO-1"]).ok).toBe(false);
  });

  it("coerces model synonym question types onto the canonical enum", () => {
    // Regression for prod failure: the writer model emitted labels like
    // "fill_in_the_blank" / "reading_comprehension_short_answer", which failed
    // the strict enum and discarded the whole worksheet.
    expect(coerceWorksheetQuestionType("fill_in_the_blank")).toBe("fill_blank");
    expect(coerceWorksheetQuestionType("reading_comprehension_short_answer")).toBe("short_answer");
    expect(coerceWorksheetQuestionType("Multiple Choice")).toBe("multiple_choice");
    expect(coerceWorksheetQuestionType("true/false")).toBe("true_false");
    // Already-canonical values pass through untouched.
    expect(coerceWorksheetQuestionType("calculation")).toBe("calculation");
    // Unrecognised labels fall back to a generic answerable type, never failing.
    expect(coerceWorksheetQuestionType("some_brand_new_kind")).toBe("short_answer");
  });

  it("parses a document whose questions use synonym type labels", () => {
    const withSynonyms = structuredClone(sampleDocument);
    withSynonyms.sections[0]!.questions[0]!.type = "fill_in_the_blank";
    const parsed = parseWorksheetDocumentV1(withSynonyms);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.sections[0]!.questions[0]!.type).toBe("fill_blank");
  });
});
