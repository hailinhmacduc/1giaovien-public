import { describe, expect, it } from "vitest";
import {
  applyTextbookLessonSelection,
  filterTextbookLessonSuggestions,
  findTextbookLessonTitleMatch,
  lessonDraftDestination,
  suggestionErrorMessage,
  textbookSourceErrorMessage,
  withTimeout,
} from "../components/wizard/lesson-wizard.js";
import { textbookLessonOptionLabel } from "../components/wizard/step-source.js";
import type {
  TextbookEditionOption,
  TextbookLessonOption,
  WizardFormState,
} from "../components/wizard/types.js";

describe("lesson draft navigation", () => {
  it("keeps a changed/mismatched template on generating even when the initial wizard snapshot existed", () => {
    // `initial.templateContent` is intentionally absent from the decision: it
    // is only a hydrated preview and can be stale after a user edits defaults.
    expect(lessonDraftDestination("draft-id", false)).toBe("/lessons/draft-id/generating");
  });
});

describe("SGK lesson selection", () => {
  it("finds the published SGK lesson matching the teacher's free title", () => {
    const lessons: TextbookLessonOption[] = [
      {
        id: "44444444-4444-4444-8444-444444444444",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương I",
        lesson_code: "Bài 3",
        lesson_title: "Bài 3. Đường tiệm cận của đồ thị hàm số",
        page_start: 22,
        page_end: 27,
        sort_order: 3,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương III",
        lesson_code: "Bài 10",
        lesson_title: "Bài 10. Phương sai và độ lệch chuẩn",
        page_start: 82,
        page_end: 86,
        sort_order: 10,
      },
    ];

    expect(findTextbookLessonTitleMatch("đường tiệm cận của đồ thị hàm số", lessons)?.id)
      .toBe("44444444-4444-4444-8444-444444444444");
    expect(findTextbookLessonTitleMatch("một bài không có trong SGK", lessons)).toBeNull();
  });

  it("searches the whole SGK title catalog without requiring Vietnamese accents or a Bài prefix", () => {
    const lessons: TextbookLessonOption[] = [
      {
        id: "44444444-4444-4444-8444-444444444444",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương V",
        lesson_code: "Bài 15",
        lesson_title: "Bài 15. Phương trình đường thẳng trong không gian",
        page_start: 43,
        page_end: 51,
        sort_order: 15,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương III",
        lesson_code: "Bài 10",
        lesson_title: "Bài 10. Phương sai và độ lệch chuẩn",
        page_start: 82,
        page_end: 86,
        sort_order: 10,
      },
    ];

    expect(filterTextbookLessonSuggestions("phuong trinh duong thang trong khong gian", lessons))
      .toEqual([lessons[0]]);
  });

  it("searches from the first character and matches both lesson codes and titles", () => {
    const lessons: TextbookLessonOption[] = [
      {
        id: "44444444-4444-4444-8444-444444444444",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương I",
        lesson_code: "Bài 1",
        lesson_title: "Bài 1. Phương pháp và kĩ năng học tập môn Khoa học tự nhiên",
        page_start: 8,
        page_end: 14,
        sort_order: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555555",
        edition_id: "22222222-2222-4222-8222-222222222222",
        chapter_title: "Chương I",
        lesson_code: "Bài 10",
        lesson_title: "Khúc xạ ánh sáng",
        page_start: 55,
        page_end: 62,
        sort_order: 10,
      },
    ];

    expect(filterTextbookLessonSuggestions("p", lessons).map((lesson) => lesson.id))
      .toEqual([lessons[0]!.id]);
    expect(filterTextbookLessonSuggestions("Bài 1", lessons).map((lesson) => lesson.id))
      .toEqual([lessons[0]!.id]);
    expect(filterTextbookLessonSuggestions("khuc xa", lessons).map((lesson) => lesson.id))
      .toEqual([lessons[1]!.id]);
    expect(filterTextbookLessonSuggestions("   ", lessons)).toEqual([]);
  });

  it("creates an exact grounding scope from the certified-only route payload", () => {
    const form: WizardFormState = {
      educationLevelCode: "upper_secondary",
      gradeId: "12",
      subjectId: "11111111-1111-1111-1111-111111111111",
      title: "phuong trinh duong thang trong khong gian",
      durationMinutes: 45,
      difficultyLevel: "",
      additionalRequirements: "",
      freeTopicText: "Nội dung cũ",
      selectedOutcomes: [{ key: "ai:1", text_vi: "Mục tiêu cũ", code: null, source: "ai", refId: null, saved: false }],
      selectedSourceDocumentIds: [],
      textbookScope: null,
      freeformMode: false,
      description: "",
    };
    const edition: TextbookEditionOption = {
      id: "22222222-2222-4222-8222-222222222222",
      textbookId: "33333333-3333-4333-8333-333333333333",
      textbookTitle: "Toán 12 tập 2 - KNTT",
      editionLabel: "Nguồn Drive",
    };
    const lesson: TextbookLessonOption = {
      id: "44444444-4444-4444-8444-444444444444",
      edition_id: edition.id,
      chapter_title: "Chương V",
      lesson_code: "Bài 15",
      lesson_title: "Bài 15. Phương trình đường thẳng trong không gian",
      page_start: 43,
      page_end: 51,
      sort_order: 15,
    };

    const selected = applyTextbookLessonSelection(form, edition, lesson);

    expect(selected.title).toBe(lesson.lesson_title);
    expect(selected.freeTopicText).toBe("");
    expect(selected.selectedOutcomes).toEqual([]);
    expect(selected.textbookScope).toMatchObject({
      gradeId: 12,
      subjectId: form.subjectId,
      editionId: edition.id,
      textbookLessonId: lesson.id,
      lessonTitle: lesson.lesson_title,
    });
  });

  it("does not bind an SGK scope when the catalog marks the lesson as unavailable", () => {
    const form: WizardFormState = {
      educationLevelCode: "upper_secondary",
      gradeId: "12",
      subjectId: "11111111-1111-1111-1111-111111111111",
      title: "Tên cũ",
      durationMinutes: 45,
      difficultyLevel: "",
      additionalRequirements: "",
      freeTopicText: "Mô tả cũ",
      selectedOutcomes: [],
      selectedSourceDocumentIds: [],
      textbookScope: null,
      freeformMode: false,
      description: "",
    };
    const edition: TextbookEditionOption = {
      id: "22222222-2222-4222-8222-222222222222",
      textbookId: "33333333-3333-4333-8333-333333333333",
      textbookTitle: "Toán 12 tập 1 - KNTT",
      editionLabel: "Nguồn Drive",
    };
    const lesson: TextbookLessonOption = {
      id: "44444444-4444-4444-8444-444444444444",
      edition_id: edition.id,
      chapter_title: "Chương I",
      lesson_code: "Bài 1",
      lesson_title: "Bài 1. Hàm số",
      page_start: 10,
      page_end: 15,
      sort_order: 1,
      grounding_ready: false,
    };

    const selected = applyTextbookLessonSelection(form, edition, lesson);

    expect(selected.title).toBe(lesson.lesson_title);
    expect(selected.textbookScope).toBeNull();
    expect(textbookLessonOptionLabel(lesson)).toContain("Chưa sẵn sàng AI");
  });

  it("replaces a conflicting free title with the canonical published SGK lesson", () => {
    const form: WizardFormState = {
      educationLevelCode: "upper_secondary",
      gradeId: "12",
      subjectId: "11111111-1111-1111-1111-111111111111",
      title: "đường tiệm cận của đồ thị hàm số",
      durationMinutes: 45,
      difficultyLevel: "",
      additionalRequirements: "",
      freeTopicText: "đường tiệm cận của đồ thị hàm số",
      selectedOutcomes: [{
        key: "ai:1",
        text_vi: "Mục tiêu cũ",
        code: null,
        source: "ai",
        refId: null,
        saved: false,
      }],
      selectedSourceDocumentIds: [],
      textbookScope: null,
      freeformMode: false,
      description: "",
    };
    const edition: TextbookEditionOption = {
      id: "22222222-2222-4222-8222-222222222222",
      textbookId: "33333333-3333-4333-8333-333333333333",
      textbookTitle: "Toán 12 tập 1 - KNTT",
      editionLabel: "Nguồn Drive",
    };
    const lesson: TextbookLessonOption = {
      id: "44444444-4444-4444-8444-444444444444",
      edition_id: edition.id,
      chapter_title: "Chương I",
      lesson_code: "Bài 10",
      lesson_title: "Bài 10. Phương sai và độ lệch chuẩn",
      page_start: 82,
      page_end: 86,
      sort_order: 10,
    };

    const selected = applyTextbookLessonSelection(form, edition, lesson);

    expect(selected.title).toBe("Bài 10. Phương sai và độ lệch chuẩn");
    expect(selected.freeTopicText).toBe("");
    expect(selected.selectedOutcomes).toEqual([]);
    expect(selected.textbookScope).toMatchObject({
      editionId: edition.id,
      textbookLessonId: lesson.id,
      lessonTitle: lesson.lesson_title,
    });
    expect(textbookLessonOptionLabel(lesson)).toBe(
      "Bài 10. Phương sai và độ lệch chuẩn · tr. 82–86",
    );
  });

  it("ranks exact title before prefix and substring without operational state", () => {
    const lessons: TextbookLessonOption[] = [
      { id: "11111111-1111-4111-8111-111111111111", edition_id: "22222222-2222-4222-8222-222222222222", chapter_title: null, lesson_code: null, lesson_title: "Nguyên hàm và tích phân", page_start: 20, page_end: 25, sort_order: 2 },
      { id: "33333333-3333-4333-8333-333333333333", edition_id: "22222222-2222-4222-8222-222222222222", chapter_title: null, lesson_code: null, lesson_title: "Nguyên hàm", page_start: 10, page_end: 14, sort_order: 1 },
      { id: "44444444-4444-4444-8444-444444444444", edition_id: "22222222-2222-4222-8222-222222222222", chapter_title: null, lesson_code: null, lesson_title: "Ôn tập nguyên hàm", page_start: 30, page_end: 31, sort_order: 3 },
    ];

    expect(filterTextbookLessonSuggestions("nguyen ham", lessons).map((lesson) => lesson.lesson_title))
      .toEqual(["Nguyên hàm", "Nguyên hàm và tích phân", "Ôn tập nguyên hàm"]);
  });

  it("keeps duplicate matches in their original catalog order after normalized ranking", () => {
    const lessons: TextbookLessonOption[] = [
      { id: "11111111-1111-4111-8111-111111111111", edition_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", chapter_title: null, lesson_code: "Bài 2", lesson_title: "Bài 2. Nguyên hàm", page_start: 20, page_end: 24, sort_order: 2 },
      { id: "22222222-2222-4222-8222-222222222222", edition_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", chapter_title: null, lesson_code: "Bài 7", lesson_title: "Bài 7: Nguyên hàm", page_start: 70, page_end: 75, sort_order: 7 },
      { id: "33333333-3333-4333-8333-333333333333", edition_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", chapter_title: null, lesson_code: null, lesson_title: "Ôn tập nguyên hàm", page_start: 90, page_end: 92, sort_order: 9 },
    ];

    expect(filterTextbookLessonSuggestions("nguyen ham", lessons).map((lesson) => lesson.id))
      .toEqual([lessons[0]!.id, lessons[1]!.id, lessons[2]!.id]);
  });

  it("rejects an edition/lesson mismatch instead of binding a sibling source", () => {
    const form: WizardFormState = {
      educationLevelCode: "upper_secondary",
      gradeId: "12",
      subjectId: "math",
      title: "Tên giáo viên nhập",
      durationMinutes: 45,
      difficultyLevel: "",
      additionalRequirements: "",
      freeTopicText: "",
      selectedOutcomes: [],
      selectedSourceDocumentIds: [],
      textbookScope: null,
      freeformMode: false,
      description: "",
    };
    const edition: TextbookEditionOption = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      textbookId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      textbookTitle: "Toán 12 tập 1",
      editionLabel: "Kết nối tri thức",
    };
    const siblingLesson: TextbookLessonOption = {
      id: "11111111-1111-4111-8111-111111111111",
      edition_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      chapter_title: null,
      lesson_code: "Bài 2",
      lesson_title: "Bài 2. Nguyên hàm",
      page_start: 20,
      page_end: 24,
      sort_order: 2,
    };

    expect(applyTextbookLessonSelection(form, edition, siblingLesson)).toBe(form);
  });

  it("keeps the canonical selected title and page range in browser state", () => {
    const form: WizardFormState = {
      educationLevelCode: "upper_secondary",
      gradeId: "12",
      subjectId: "math",
      title: "nguyen ham",
      durationMinutes: 45,
      difficultyLevel: "",
      additionalRequirements: "",
      freeTopicText: "",
      selectedOutcomes: [],
      selectedSourceDocumentIds: [],
      textbookScope: null,
      freeformMode: false,
      description: "",
    };
    const edition: TextbookEditionOption = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      textbookId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      textbookTitle: "Toán 12 tập 1",
      editionLabel: "Kết nối tri thức",
    };
    const lesson: TextbookLessonOption = {
      id: "11111111-1111-4111-8111-111111111111",
      edition_id: edition.id,
      chapter_title: null,
      lesson_code: "Bài 2",
      lesson_title: "Bài 2. Nguyên hàm",
      page_start: 20,
      page_end: 24,
      sort_order: 2,
    };

    expect(applyTextbookLessonSelection(form, edition, lesson).textbookScope).toMatchObject({
      editionId: edition.id,
      textbookLessonId: lesson.id,
      lessonTitle: lesson.lesson_title,
      pageStart: lesson.page_start,
      pageEnd: lesson.page_end,
    });
  });

  it("maps every source preparation failure to one teacher-safe message", () => {
    expect(textbookSourceErrorMessage()).toBe("Chưa thể chuẩn bị nguồn SGK lúc này, vui lòng thử lại.");
  });

  it("shows the actual AI failure instead of mislabeling it as an SGK source failure", () => {
    expect(suggestionErrorMessage("invalid_ai_output")).toContain("chưa bám đủ nguồn SGK");
    expect(suggestionErrorMessage("ai_unavailable")).toContain("AI đang bận");
    expect(suggestionErrorMessage("needs_sgk_source")).toContain("chưa sẵn sàng");
  });

  it("stops waiting for an AI suggestion after the client timeout", async () => {
    let timedOut = false;
    await expect(withTimeout(new Promise<never>(() => undefined), 5, () => { timedOut = true; })).rejects.toThrow("timeout");
    expect(timedOut).toBe(true);
  });
});
