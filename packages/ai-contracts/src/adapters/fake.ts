import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { AIGateway } from "../gateway.js";
import type { TaskAlias } from "../aliases.js";
import { parseGroundedLessonPlanV2Draft, type GroundedLessonPlanV2Draft } from "../grounded-lesson-draft.js";
import { parseLessonPlanV1, type LessonPlanV1 } from "../lesson-plan-v1.js";
import { parseLessonPlanV2, type LessonPlanV2 } from "../lesson-plan-v2.js";
import type { PlannerOutline } from "../planner-outline.js";
import {
  preschoolGenerationInputSchema,
  type PreschoolDraft,
} from "../preschool.js";

interface Fixture {
  outline: PlannerOutline;
  plan: LessonPlanV2;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
// Read via fs + JSON.parse (not `import ... with { type: "json" }`), same
// convention as lesson-plan-v1.ts, so this works uniformly across the
// toolchain (tsx/vitest/tsc) without relying on import-attribute support.
// The outline's 4 activities each carry a 5512 `phase` (khoi_dong /
// hinh_thanh / luyen_tap / van_dung) and `plan` is a v2 (5512 KHBD) plan —
// see toan-lop3.json (v1, frozen) still used by the v1 preview test.
const FIXTURE: Fixture = JSON.parse(
  readFileSync(join(__dirname, "../../fixtures/toan-lop12-v2.json"), "utf8")
);

interface WriterInput {
  title?: unknown;
  grade?: unknown;
  durationMinutes?: unknown;
  textbookEvidence?: {
    textbookLabel?: unknown;
    evidence?: Array<{ ref?: unknown; kind?: unknown; text?: unknown; label?: unknown; caption?: unknown }>;
  };
}

interface WorksheetInput {
  task?: unknown;
  source?: {
    lessonPlanVersionId?: unknown;
    title?: unknown;
    grade?: unknown;
    subject?: unknown;
    objectives?: unknown;
  };
  settings?: {
    worksheetType?: unknown;
    targetMinutes?: unknown;
    questionRange?: { min?: unknown; max?: unknown };
  };
  blueprint?: any;
  document?: any;
  questionId?: unknown;
}

function worksheetOutcomeIds(input: WorksheetInput): string[] {
  const values = Array.isArray(input.source?.objectives)
    ? input.source!.objectives.filter((value): value is string => typeof value === "string" && value.length > 0)
    : [];
  return values.length > 0 ? values.slice(0, 20) : ["LO-1"];
}

function worksheetQuestionTotal(input: WorksheetInput): number {
  const min = Number.isInteger(input.settings?.questionRange?.min) ? Number(input.settings!.questionRange!.min) : 4;
  const max = Number.isInteger(input.settings?.questionRange?.max) ? Number(input.settings!.questionRange!.max) : Math.max(min, 12);
  return Math.min(Math.max(min, 1), Math.max(max, min), 60);
}

function buildFakeWorksheetBlueprint(input: unknown) {
  const request = (input ?? {}) as WorksheetInput;
  const outcomes = worksheetOutcomeIds(request);
  const total = worksheetQuestionTotal(request);
  const sectionCount = Math.min(4, total);
  const base = Math.floor(total / sectionCount);
  const remainder = total % sectionCount;
  const labels = [
    ["Khởi động", "Kích hoạt kiến thức nền"],
    ["Khám phá", "Hình thành kiến thức"],
    ["Luyện tập", "Củng cố và rèn kĩ năng"],
    ["Vận dụng", "Vận dụng vào tình huống"],
  ];
  const sections = Array.from({ length: sectionCount }, (_, index) => ({
    id: `section-${index + 1}`,
    title: labels[index]![0],
    purpose: labels[index]![1],
    questionCount: base + (index < remainder ? 1 : 0),
    difficultyMix: { REMEMBER: index === 0 ? base : 0, UNDERSTAND: index === 1 ? base : 0, APPLY: index >= 2 ? base : 0, ADVANCED: 0 },
    estimatedMinutes: Math.max(1, Math.round(Number(request.settings?.targetMinutes) / sectionCount) || 1),
    learningOutcomeIds: [outcomes[index % outcomes.length]!],
  }));
  return {
    schemaVersion: "worksheet-blueprint-v1",
    sourceLessonPlanVersionId: typeof request.source?.lessonPlanVersionId === "string" ? request.source.lessonPlanVersionId : "unknown-source",
    worksheetType: typeof request.settings?.worksheetType === "string" ? request.settings.worksheetType : "PRACTICE",
    sections,
    totalQuestionCount: total,
    estimatedMinutes: Math.max(1, Math.min(180, Number(request.settings?.targetMinutes) || 15)),
    learningOutcomeIds: outcomes,
    difficultyBalance: { REMEMBER: Math.min(total, Math.ceil(total * 0.4)), UNDERSTAND: Math.floor(total * 0.3), APPLY: total - Math.min(total, Math.ceil(total * 0.4)) - Math.floor(total * 0.3), ADVANCED: 0 },
  };
}

function buildFakeWorksheetDocument(input: unknown) {
  const request = (input ?? {}) as WorksheetInput;
  const blueprint = request.blueprint ?? buildFakeWorksheetBlueprint(input);
  const outcomes = worksheetOutcomeIds(request);
  let questionNumber = 0;
  const sections = blueprint.sections.map((section: any) => ({
    id: section.id,
    title: section.title,
    purpose: section.purpose,
    questions: Array.from({ length: section.questionCount }, (_, index) => {
      const id = `question-${++questionNumber}`;
      return {
        id,
        type: "short_answer",
        prompt: `Câu ${questionNumber}: Hãy trình bày điều em hiểu về ${typeof request.source?.title === "string" ? request.source.title : "bài học"}.`,
        answer: `Đáp án tham khảo cho câu ${questionNumber}.`,
        explanation: "Học sinh nêu đúng ý chính và có lập luận phù hợp.",
        difficulty: index % 3 === 0 ? "REMEMBER" : index % 3 === 1 ? "UNDERSTAND" : "APPLY",
        estimated_seconds: 60,
        learning_outcome_ids: [section.learningOutcomeIds?.[0] ?? outcomes[questionNumber % outcomes.length]!],
        points: 1,
        source_refs: [],
      };
    }),
  }));
  return {
    version: "1.0",
    metadata: {
      title: `${typeof request.source?.title === "string" ? request.source.title : "Bài học"} – Phiếu học tập`,
      subject: typeof request.source?.subject === "string" ? request.source.subject : "",
      grade: typeof request.source?.grade === "number" || typeof request.source?.grade === "string" ? request.source.grade : 1,
      worksheet_type: blueprint.worksheetType,
      target_minutes: blueprint.estimatedMinutes,
      variant: null,
    },
    sections,
    layout: { paper: "A4", target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true },
  };
}

function buildFakeWorksheetRewrite(input: unknown) {
  const request = (input ?? {}) as WorksheetInput;
  const document = JSON.parse(JSON.stringify(request.document ?? {}));
  const targetId = typeof request.questionId === "string" ? request.questionId : "";
  let found = false;
  document.sections = Array.isArray(document.sections) ? document.sections.map((section: any) => ({
    ...section,
    questions: Array.isArray(section.questions) ? section.questions.map((question: any) => {
      if (question.id !== targetId) return question;
      found = true;
      return { ...question, prompt: typeof question.prompt === "string" ? `${question.prompt} (diễn đạt theo cách khác)` : "Hãy trả lời câu hỏi theo yêu cầu." };
    }) : section.questions,
  })) : document.sections;
  if (!found) throw new Error("worksheet_question_not_found");
  return document;
}

/** Deterministic JSON round-trip: normalizes structural equality regardless of key order, drops `undefined`. */
function normalizeRequest(input: unknown): unknown {
  return JSON.parse(JSON.stringify(input ?? {}));
}

/**
 * Builds the fake `writer` output: the fixture plan with
 * `metadata.title`/`metadata.grade`/`metadata.durationMinutes` overridden
 * from the caller's input, and the *last* activity's duration adjusted so
 * the activities sum exactly to the (possibly overridden)
 * `metadata.durationMinutes` — this is what the Task 6 TIME_SUM
 * deterministic quality rule checks.
 */
function buildWriterOutput(input: unknown): GroundedLessonPlanV2Draft {
  const req = (input ?? {}) as WriterInput;

  // Deep clone so the shared FIXTURE object is never mutated across calls.
  const plan: LessonPlanV2 = JSON.parse(JSON.stringify(FIXTURE.plan));

  if (typeof req.title === "string" && req.title.length > 0) {
    plan.metadata.title = req.title;
  }
  if (typeof req.grade === "number" && Number.isInteger(req.grade)) {
    plan.metadata.grade = req.grade;
  }
  if (typeof req.durationMinutes === "number" && Number.isInteger(req.durationMinutes)) {
    plan.metadata.durationMinutes = req.durationMinutes;
  }

  const activities = plan.activities;
  const last = activities[activities.length - 1]!;
  const othersSum = activities.slice(0, -1).reduce((n, a) => n + a.durationMinutes, 0);
  last.durationMinutes = plan.metadata.durationMinutes - othersSum;

  const evidence = Array.isArray(req.textbookEvidence?.evidence) ? req.textbookEvidence.evidence : [];
  const textRef = evidence.find((item) => typeof item.ref === "string" && item.ref.startsWith("T"))?.ref;
  if (typeof textRef !== "string") {
    throw new Error("Fake writer requires a text SGK evidence ref");
  }
  const groundedRefs = evidence
    .map((item) => item.ref)
    .filter((ref): ref is string => typeof ref === "string" && /^[TV][1-9]\d*$/u.test(ref));
  const formulaEvidence = evidence.find((item) => item.kind === "formula" && typeof item.ref === "string");
  const visualEvidence = evidence.find((item) => ["image", "table", "diagram"].includes(String(item.kind))
    && typeof item.ref === "string");
  plan.metadata.textbookLabel = typeof req.textbookEvidence?.textbookLabel === "string"
    ? req.textbookEvidence.textbookLabel
    : plan.metadata.textbookLabel;
  const draft = {
    ...plan,
    activities: plan.activities.map((activity, index) => ({
      ...activity,
      content: index === 1 && formulaEvidence
        ? [`Giải thích công thức ${evidenceLabel(formulaEvidence)}.`]
        : index === 2 && visualEvidence
          ? [`Quan sát ${evidenceLabel(visualEvidence)} và nêu nhận xét trực tiếp từ hình.`]
          : ["Nội dung trọng tâm của bài học theo nguồn SGK đã chọn."],
      product: ["Bản trình bày ngắn của học sinh."],
      organization: {
        transfer: ["GV giao nhiệm vụ học tập."],
        perform: ["HS đọc nguồn và trao đổi."],
        report: ["HS trình bày kết quả."],
        conclude: ["GV chuẩn hoá nội dung."],
      },
      sourceRefs: index === 1 && formulaEvidence
        ? [String(formulaEvidence.ref)]
        : index === 2 && visualEvidence
          ? [String(visualEvidence.ref)]
          : groundedRefs,
    })),
    citations: groundedRefs.map((ref) => ({ ref })),
  };
  const parsed = parseGroundedLessonPlanV2Draft(draft);
  if (!parsed.ok) {
    throw new Error(`Fake writer produced an invalid grounded lesson draft: ${parsed.errors.join("; ")}`);
  }
  return parsed.value;
}

function buildFakeLessonRewrite(input: unknown): LessonPlanV1 | LessonPlanV2 {
  const currentLesson = input && typeof input === "object"
    ? (input as { currentLesson?: unknown }).currentLesson
    : undefined;
  const v2 = parseLessonPlanV2(currentLesson);
  if (v2.ok) {
    const candidate: LessonPlanV2 = JSON.parse(JSON.stringify(v2.value));
    const activity = candidate.activities[0];
    if (!activity || activity.content.length === 0) throw new Error("Fake lesson rewrite requires one v2 activity content item");
    activity.content[0] = `${activity.content[0]} (AI đã chỉnh sửa)`;
    return candidate;
  }

  const v1 = parseLessonPlanV1(currentLesson);
  if (v1.ok) {
    const candidate: LessonPlanV1 = JSON.parse(JSON.stringify(v1.value));
    const activity = candidate.activities[0];
    if (!activity || activity.teacherActions.length === 0) throw new Error("Fake lesson rewrite requires one v1 teacher action");
    activity.teacherActions[0] = `${activity.teacherActions[0]} (AI đã chỉnh sửa)`;
    return candidate;
  }
  throw new Error("Fake lesson rewrite requires a canonical current lesson");
}

/**
 * Fake output for the "AI đề xuất yêu cầu cần đạt" helper (reuses the `planner`
 * alias with a `task: "suggest_outcomes"` marker). Deterministic, and echoes the
 * lesson title/topic so local dev sees a plausible, input-shaped result.
 */
function buildFakeOutcomeSuggestions(input: unknown): { outcomes: { code: null; text_vi: string; sourceRefs: string[] }[] } {
  const req = (input ?? {}) as {
    title?: unknown;
    topic?: unknown;
    textbookEvidence?: { evidence?: Array<{ ref?: unknown; kind?: unknown; text?: unknown; label?: unknown; caption?: unknown }> };
  };
  const subject =
    (typeof req.title === "string" && req.title.trim()) ||
    (typeof req.topic === "string" && req.topic.trim()) ||
    "bài học";
  const evidence = req.textbookEvidence?.evidence ?? [];
  const sourceRefs = [...new Set(evidence
    .map((item) => item.ref)
    .filter((ref): ref is string => typeof ref === "string" && /^[TV][1-9]\d*$/u.test(ref)))];
  if (sourceRefs.length === 0) {
    throw new Error("Fake outcome suggestions require a SGK evidence ref");
  }
  const textRef = evidence.find((item) => item.kind === "text" && typeof item.ref === "string")?.ref ?? sourceRefs[0]!;
  const specialist = evidence.filter((item) => item.kind === "formula"
    || ["image", "table", "diagram"].includes(String(item.kind)));
  const outcomes = [{ code: null, text_vi: `Nêu được các kiến thức trọng tâm của ${subject}.`, sourceRefs }];
  for (const item of specialist.slice(0, 2)) {
    outcomes.push({
      code: null,
      text_vi: item.kind === "formula"
        ? `Giải thích và vận dụng công thức ${evidenceLabel(item)}.`
        : `Đọc ${evidenceLabel(item)} và nêu nhận xét trực tiếp từ hình.`,
      sourceRefs: [String(item.ref)],
    });
  }
  while (outcomes.length < 3) outcomes.push({
    code: null, text_vi: `Vận dụng kiến thức ${subject} để giải quyết bài tập cơ bản.`, sourceRefs,
  });
  return { outcomes };
}

function evidenceLabel(item: { text?: unknown; label?: unknown; caption?: unknown }): string {
  for (const value of [item.text, item.caption, item.label]) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return "hình minh hoạ";
}

/**
 * Deterministic fake output for the Sổ chủ nhiệm AI tasks (docs/08). Detected
 * via the `homeroomTask` marker that `buildHomeroomAiInput` stamps onto the
 * gateway input. Returns null for non-homeroom input so the generic fast_json
 * echo path still applies. Echoes a display name/context where useful so local
 * dev sees plausible, input-shaped drafts without a network call.
 */
/**
 * Câu hỏi AI soạn từ giáo án, phiên bản offline.
 *
 * Trả đúng số câu theo từng ô `spec` (mức độ × hình thức × điểm) để job soạn câu
 * và nút "Tạo đề nhanh" chạy được trọn vòng ở local/CI mà không cần khoá AI.
 *
 * Mỗi câu mang tên bài và số thứ tự trong nội dung: ngân hàng chặn trùng theo
 * nội dung câu, nên câu giả mà giống nhau thì một nửa mẻ sẽ bị nuốt mất và test
 * trọn vòng báo thiếu câu một cách khó hiểu.
 */
function buildFakeExamAuthoring(input: unknown): unknown {
  const request = input as {
    lesson?: { title?: unknown };
    spec?: { cognitiveLevel?: unknown; format?: unknown; count?: unknown; pointsPerQuestion?: unknown }[];
  };
  const lessonTitle = typeof request.lesson?.title === "string" ? request.lesson.title : "Bài học";
  const questions: unknown[] = [];

  for (const cell of Array.isArray(request.spec) ? request.spec : []) {
    const level = typeof cell.cognitiveLevel === "string" ? cell.cognitiveLevel : "NB";
    const format = typeof cell.format === "string" ? cell.format : "multiple_choice";
    const count = typeof cell.count === "number" ? Math.max(0, Math.min(cell.count, 30)) : 0;
    const points = typeof cell.pointsPerQuestion === "number" ? cell.pointsPerQuestion : 0.25;

    for (let index = 1; index <= count; index += 1) {
      const stem = `${lessonTitle} — câu ${level} số ${index}`;
      const base = {
        topic: lessonTitle,
        topicConfidence: "high",
        cognitiveLevel: level,
        points,
        explanation: `Lời giải mẫu cho ${stem}.`,
      };
      if (format === "essay") {
        const half = Math.round((points / 2) * 4) / 4 || 0.25;
        questions.push({
          ...base,
          format: "essay",
          prompt: `Trình bày lời giải: ${stem}.`,
          gradingSteps: [
            { text: "Nêu đúng kiến thức cần dùng", points: half },
            { text: "Tính toán và kết luận đúng", points: Math.max(0.25, points - half) },
          ],
        });
      } else if (format === "true_false_group") {
        questions.push({
          ...base,
          format: "true_false_group",
          prompt: `Xét các nhận định sau: ${stem}.`,
          statements: [
            { text: "Nhận định a", isTrue: true },
            { text: "Nhận định b", isTrue: false },
            { text: "Nhận định c", isTrue: true },
            { text: "Nhận định d", isTrue: false },
          ],
        });
      } else if (format === "short_answer") {
        questions.push({ ...base, format: "short_answer", prompt: `Trả lời ngắn: ${stem}?`, acceptedAnswers: ["12"] });
      } else {
        questions.push({
          ...base,
          format: "multiple_choice",
          prompt: `Chọn đáp án đúng: ${stem}?`,
          choices: [`Phương án A (${index})`, `Phương án B (${index})`, `Phương án C (${index})`, `Phương án D (${index})`],
          correctChoiceIndex: index % 4,
        });
      }
    }
  }

  return { questions };
}

/**
 * Đề kiểm tra bóc ra từ một tệp tải lên, phiên bản offline.
 *
 * Không có nhánh này thì `AI_PROVIDER=fake` (mặc định ở local và CI) sẽ rơi vào
 * `normalizeRequest`, trả về thứ không khớp schema, và job bóc đề luôn hỏng với
 * `invalid_model_output` — tức không ai chạy thử được tính năng nếu không có
 * khoá AI thật.
 *
 * Mức độ lấy từ `allowedLevels` do worker truyền xuống, vì khung mức độ khác
 * nhau giữa tiểu học (3 mức) và trung học (4 mức); gắn cứng "NB" sẽ làm đề tiểu
 * học không bao giờ hợp lệ.
 */
function buildFakeExamExtraction(input: unknown): unknown {
  const allowed = Array.isArray((input as { allowedLevels?: unknown })?.allowedLevels)
    ? ((input as { allowedLevels: unknown[] }).allowedLevels.filter((level) => typeof level === "string") as string[])
    : ["NB", "TH", "VD", "VDC"];
  const levelAt = (index: number) => allowed[Math.min(index, allowed.length - 1)] ?? "NB";

  return {
    questions: [
      {
        prompt: "Khai triển (x + 3)² ta được:",
        format: "multiple_choice",
        topic: "Hằng đẳng thức đáng nhớ",
        topicConfidence: "high",
        cognitiveLevel: levelAt(0),
        points: 0.25,
        choices: ["x² + 9", "x² + 6x + 9", "x² + 3x + 9", "x² − 6x + 9"],
        correctChoiceIndex: 1,
        explanation: "Áp dụng hằng đẳng thức (a + b)² = a² + 2ab + b².",
        sourcePage: 1,
      },
      {
        prompt: "Cho tam giác ABC vuông tại A, AB = 6 cm, AC = 8 cm.",
        format: "true_false_group",
        topic: "Định lí Pythagore",
        topicConfidence: "low",
        cognitiveLevel: levelAt(1),
        points: 1,
        statements: [
          { text: "BC = 10 cm", isTrue: true },
          { text: "Chu vi tam giác bằng 24 cm", isTrue: true },
          { text: "Diện tích tam giác bằng 48 cm²", isTrue: false },
          { text: "Tam giác ABC là tam giác đều", isTrue: false },
        ],
        explanation: "BC = √(6² + 8²) = 10 cm; diện tích = 6·8/2 = 24 cm².",
        sourcePage: 1,
      },
      {
        prompt: "Trung bình cộng của 4; 6; 8 là bao nhiêu?",
        format: "short_answer",
        topic: "Thu thập và phân loại dữ liệu",
        topicConfidence: "high",
        cognitiveLevel: levelAt(1),
        points: 0.5,
        acceptedAnswers: ["6", "6,0"],
        explanation: "(4 + 6 + 8) : 3 = 6.",
        sourcePage: 2,
      },
      {
        prompt: "Một chiếc thang dài 5 m dựa vào tường, chân thang cách chân tường 3 m. Tính chiều cao đầu thang.",
        format: "essay",
        topic: "Định lí Pythagore",
        topicConfidence: "high",
        cognitiveLevel: levelAt(2),
        points: 2,
        gradingSteps: [
          { text: "Nhận ra tam giác vuông với cạnh huyền 5 m", points: 1 },
          { text: "Áp dụng định lí Pythagore, tính được 4 m", points: 1 },
        ],
        explanation: "√(5² − 3²) = 4 m.",
        sourcePage: 2,
      },
    ],
  };
}

function buildFakeHomeroomOutput(input: unknown): unknown {
  const req = (input ?? {}) as { homeroomTask?: string; student_display_name?: string; message_type?: string };
  const task = req.homeroomTask;
  if (!task) return null;
  const who = typeof req.student_display_name === "string" && req.student_display_name ? req.student_display_name : "học sinh";
  switch (task) {
    case "weekly_summary":
      return {
        summary: "Tuần qua lớp duy trì nề nếp tốt, chuyên cần ổn định và có tiến bộ về học tập.",
        highlights: ["Nhiều em tích cực phát biểu", "Một số tổ dẫn đầu thi đua"],
        concerns: ["Vài em còn nghỉ học và chưa hoàn thành bài tập"],
        suggested_actions: ["Nhắc nhở các em còn chậm", "Liên hệ phụ huynh học sinh nghỉ nhiều"],
      };
    case "student_monthly_comment":
      return {
        comment: `Em ${who} ngoan, có ý thức học tập và tham gia hoạt động lớp.`,
        strengths: ["Chăm chỉ", "Hòa đồng với bạn bè"],
        improvements: ["Cần mạnh dạn phát biểu hơn"],
      };
    case "parent_message_draft":
      return {
        subject: null,
        message: `Kính gửi phụ huynh em ${who}, giáo viên chủ nhiệm xin trao đổi về tình hình học tập và rèn luyện của em trong thời gian gần đây.`,
      };
    case "intervention_recommendation":
      return {
        priority: "trung bình",
        recommended_actions: ["Gặp riêng trao đổi với học sinh", "Liên hệ phụ huynh phối hợp", "Theo dõi chuyên cần hằng ngày"],
        follow_up_window_days: 7,
        rationale: "Dựa trên các yếu tố rủi ro về chuyên cần và học tập được cung cấp.",
      };
    case "class_meeting_agenda":
      return {
        sections: [
          { title: "Đánh giá tuần", duration_minutes: 10, bullets: ["Nhận xét chuyên cần", "Kết quả thi đua các tổ"] },
          { title: "Tuyên dương & nhắc nhở", duration_minutes: 10, bullets: ["Khen học sinh tiến bộ", "Nhắc nhở nề nếp"] },
          { title: "Kế hoạch tuần tới", duration_minutes: 10, bullets: ["Hoạt động sắp tới", "Phân công nhiệm vụ"] },
        ],
      };
    case "gradebook_insight":
      return {
        insights: ["Phổ điểm tập trung ở mức khá", "Một nhóm nhỏ có điểm dưới trung bình"],
        students_to_watch: ["HS-1", "HS-2"],
        suggested_teaching_actions: ["Phụ đạo nhóm yếu", "Giao bài tập phân hóa"],
      };
    default:
      return null;
  }
}

function buildFakePreschoolDraft(input: unknown): PreschoolDraft {
  const parsed = preschoolGenerationInputSchema.parse(
    (input as { input?: unknown } | null)?.input,
  );
  const titles = parsed.kind === "week"
    ? ["Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu"]
    : parsed.kind === "day"
      ? ["Đón trẻ", "Hoạt động học và chơi", "Hoạt động ngoài trời hoặc góc", "Ăn, ngủ và vệ sinh", "Hoạt động chiều và trả trẻ"]
      : parsed.kind === "theme"
        ? ["Mục tiêu chủ đề", "Nội dung và hoạt động trọng tâm", "Môi trường giáo dục", "Phối hợp gia đình"]
        : ["Gây hứng thú", "Trải nghiệm", "Chia sẻ"];
  const illustrations = ["singing-together", "circle-time", "storytelling", "ball-play", "tidy-up-toys"] as const;
  const edge = Math.max(1, Math.round(parsed.durationMinutes * 0.2));
  const activityMinutes = [edge, Math.max(1, parsed.durationMinutes - edge * 2), edge];
  const topic = parsed.topic.slice(0, 100);
  const steps = titles.map((title, index) => ({
    title,
    minutes: parsed.kind === "activity" ? activityMinutes[index]! : parsed.durationMinutes,
    teacher: [`Cô gợi mở về ${topic}.`, "Cô hỗ trợ theo phản ứng của từng trẻ."],
    children: ["Trẻ quan sát, thử và chia sẻ theo khả năng."],
    observationCue: "Mức độ hứng thú và hỗ trợ trẻ đang cần.",
    // The last step deliberately has no library match so fake runs exercise the photo fallback.
    illustration: index === titles.length - 1 ? null : illustrations[index % illustrations.length]!,
    photoQuery: index === titles.length - 1 ? "children sharing toys" : null,
  }));
  const prefix = parsed.kind === "week" ? "Tuần khám phá" : parsed.kind === "day" ? "Một ngày cùng bé" : parsed.kind === "theme" ? "Chủ đề" : "";
  const title = prefix ? `${prefix}: ${parsed.topic}` : parsed.topic;
  return {
    title: title.slice(0, 160),
    ageGroup: parsed.ageGroup,
    kind: parsed.kind,
    scheduledDate: null,
    scheduledTime: null,
    content: {
      schemaVersion: "preschool-plan-v3",
      theme: parsed.topic.slice(0, 120),
      domain: parsed.domain,
      durationMinutes: parsed.durationMinutes,
      summary: `Trẻ khám phá ${topic} qua trò chơi và trải nghiệm.`,
      cover: "kindergarten",
      coverPhotoQuery: null,
      objectives: {
        knowledge: [`Trẻ biết một số điều về ${topic}.`],
        skills: ["Trẻ quan sát và nói theo khả năng."],
        attitude: ["Trẻ hứng thú tham gia cùng bạn."],
      },
      expectedOutcomes: ["Trẻ chủ động tham gia hoạt động.", "Trẻ chia sẻ điều mình thích."],
      materials: {
        teacher: [{ name: "Tranh minh họa chủ đề", illustration: "books" }],
        children: [{ name: "Đồ chơi phù hợp độ tuổi", illustration: "building-blocks" }],
      },
      steps,
      details: {
        childContext: parsed.childContext.slice(0, 1500),
        organization: (parsed.organization || "Linh hoạt cá nhân, nhóm nhỏ và cả lớp.").slice(0, 1500),
        safetyAndInclusion: (parsed.safetyAndInclusion || "Kiểm tra vật liệu, không ép trẻ tham gia.").slice(0, 1500),
        familyConnection: "Gợi ý gia đình trò chuyện cùng trẻ tại nhà.",
        evaluationAndAdjustment: "Điều chỉnh câu hỏi và mức hỗ trợ sau quan sát.",
      },
    },
  };
}

/**
 * Deterministic fake analysis for `analyze_lesson_form`: every heading-like
 * outline line ([H*], [B], [L*]) becomes a section with one field, every
 * [TABLE] becomes a table, so fake/CI runs exercise the AI path end to end.
 */
function buildFakeLessonFormDraft(input: unknown) {
  const req = (input ?? {}) as { fileName?: unknown; outline?: unknown };
  const lines = typeof req.outline === "string" ? req.outline.split("\n") : [];
  const nodes: any[] = [];
  let current: { type: "section"; title: string; children: any[] } | null = null;
  let body: [number, number] | null = null;
  const flush = () => {
    if (current) {
      current.children.push(body ? { type: "field", label: "Nội dung", source: body } : { type: "field", label: "Nội dung" });
      nodes.push(current);
    }
    current = null;
    body = null;
  };
  for (const line of lines) {
    const match = line.trim().match(/^#(\d+)\s+(.*)$/u);
    if (!match) continue;
    const index = Number(match[1]);
    const rest = match[2] ?? "";
    if (rest.startsWith("[TABLE")) {
      const target = current ? current.children : nodes;
      target.push({ type: "table", label: "", columns: [{ title: "Cột 1" }, { title: "Cột 2" }], source: index, headerRows: 1 });
      continue;
    }
    const heading = rest.match(/^\[(?:H\d|B|L\d)\]\s*(.+)$/u);
    if (heading?.[1]) {
      flush();
      current = { type: "section", title: heading[1], children: [] };
      continue;
    }
    body = body ? [body[0], index] : [index, index];
  }
  flush();
  if (nodes.length === 0) nodes.push({ type: "section", title: "Nội dung", children: [{ type: "field", label: "Nội dung" }] });
  return { name: typeof req.fileName === "string" ? req.fileName.replace(/\.[a-z]+$/iu, "") : "Form mẫu", nodes };
}

/** Deterministic fake fill for `fill_lesson_form`: writes a short line into every field/table id of the skeleton. */
function buildFakeLessonFormFill(input: unknown) {
  const req = (input ?? {}) as { skeleton?: unknown; lesson?: { title?: unknown } };
  const title = typeof req.lesson?.title === "string" ? req.lesson.title : "bài học";
  const fields: Record<string, string> = {};
  const tables: Record<string, string[][]> = {};
  const items: Record<string, string> = {};
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const node = (raw ?? {}) as Record<string, any>;
      if (node.kind === "field" && typeof node.id === "string") fields[node.id] = node.prefilled ?? `Nội dung ${node.label || "mục"} cho ${title}.`;
      if (node.kind === "table" && typeof node.id === "string") {
        const columns = Array.isArray(node.columns) ? node.columns : [];
        const rowCount = Array.isArray(node.rowLabels) && node.rowLabels.length > 0 ? node.rowLabels.length : 1;
        tables[node.id] = Array.from({ length: rowCount }, () => columns.map((column: any) => `${column?.title ?? "Cột"}: ${title}`));
      }
      if (node.kind === "section") walk(node.children);
      if (node.kind === "repeat" && Array.isArray(node.items)) {
        for (const item of node.items) {
          if (typeof item?.id === "string") items[item.id] = item.title;
          walk(item?.children);
        }
      }
    }
  };
  walk(req.skeleton);
  return { fields, tables, items };
}

/** Deterministic fake for `suggest_lesson_form_slot`: one line for a field, one row for a table. */
function buildFakeFormSuggestion(input: unknown) {
  const req = (input ?? {}) as { target?: { kind?: unknown; label?: unknown; columns?: unknown; rowLabels?: unknown }; lesson?: { title?: unknown } };
  const title = typeof req.lesson?.title === "string" ? req.lesson.title : "bài học";
  if (req.target?.kind === "table") {
    const columns = Array.isArray(req.target.columns) ? req.target.columns : [];
    const count = Array.isArray(req.target.rowLabels) && req.target.rowLabels.length > 0 ? req.target.rowLabels.length : 1;
    return { rows: Array.from({ length: count }, () => columns.map((column: any) => `${column?.title ?? "Cột"} – ${title}`)), note: "Gợi ý mẫu" };
  }
  return { text: `Gợi ý cho ${String(req.target?.label || "ô")}: ${title}.`, note: "Gợi ý mẫu" };
}

/** Deterministic fake for `review_lesson_form_plan`. */
function buildFakeFormReview() {
  return { summary: "Giáo án có cấu trúc rõ ràng.", issues: [{ nodeId: null, severity: "tip", message: "Nên bổ sung câu hỏi gợi mở.", suggestion: "Thêm 1–2 câu hỏi cho hoạt động khởi động." }] };
}

/** Deterministic intake analysis for local custom-upload flows. */
function buildFakeSlideLessonBrief(input: unknown) {
  const request = (input ?? {}) as { sourceText?: unknown };
  const firstLine = typeof request.sourceText === "string"
    ? request.sourceText.split(/\n/u).map((line) => line.trim()).find(Boolean)
    : undefined;
  const title = firstLine?.slice(0, 160) || "Giáo án tải lên";
  return {
    schemaVersion: "slide-lesson-brief-v1",
    title,
    gradeLabel: null,
    subjectLabel: null,
    durationMinutes: null,
    objectives: ["Trình bày được nội dung trọng tâm của bài học"],
    focusPoints: ["Nội dung trọng tâm trong giáo án tải lên"],
    activities: [
      {
        id: "warmup",
        title: "Khởi động",
        purpose: "Kết nối với nội dung bài học",
        teacherActions: ["Tổ chức hoạt động khởi động theo giáo án"],
        studentActions: ["Tham gia hoạt động và chia sẻ hiểu biết ban đầu"],
        minutes: null,
      },
      {
        id: "lesson",
        title: "Khám phá và luyện tập",
        purpose: "Thực hiện nội dung chính của bài học",
        teacherActions: ["Hướng dẫn các nhiệm vụ chính theo giáo án"],
        studentActions: ["Thực hiện nhiệm vụ và trình bày kết quả"],
        minutes: null,
      },
    ],
    uncertainties: [
      { field: "grade", message: "Cần giáo viên xác nhận lớp" },
      { field: "subject", message: "Cần giáo viên xác nhận môn học" },
      { field: "duration", message: "Cần giáo viên xác nhận thời lượng" },
    ],
  };
}

/**
 * Deterministic AI Slide Canvas output: a small but realistic deck (cover,
 * formula, image slide, practice, summary) so the worker/web pipeline can
 * be exercised end to end without a provider.
 */
function buildFakeAiSlideDeck(input: unknown): unknown {
  const title = typeof (input as { title?: unknown } | null)?.title === "string" ? (input as { title: string }).title : "Bài học";
  return {
    title,
    theme: {
      css: "@import url('https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;700&display=swap'); :root{--primary:#1e3a8a;--accent:#f59e0b} .slide{font-family:'Be Vietnam Pro',sans-serif;background:#f8fafc;color:#0f172a;padding:56px 72px} h1{font-size:60px;color:var(--primary)} h2{font-size:44px;color:var(--primary)} p,li{font-size:28px}",
    },
    slides: [
      { html: `<h1>${title}</h1><p>Chào mừng các em đến với bài học hôm nay</p>`, notes: "Giới thiệu bài.", image: null },
      { html: "<h2>Mục tiêu</h2><ul><li>Hiểu khái niệm chính</li><li>Vận dụng vào bài tập</li></ul>", notes: "Nêu mục tiêu.", image: null },
      { html: "<h2>Công thức</h2><p>\\(\\frac{a}{b} = \\frac{c}{d}\\)</p>", notes: "Giảng công thức.", image: null },
      { html: '<h2>Tình huống</h2><div style="display:flex;gap:32px"><p style="flex:1">Ba bạn góp vốn theo tỉ lệ 3 : 5 : 7.</p><img data-img alt="Ba bạn góp tiền" style="width:360px;height:360px;object-fit:contain"></div>', notes: "Đặt vấn đề.", image: { prompt: "three students putting coins into a piggy bank", aspect: "square" } },
      { html: "<h2>Tổng kết</h2><p>Các em hãy ôn lại công thức và làm bài tập về nhà.</p>", notes: "Dặn dò.", image: null },
    ],
  };
}

function buildFakeAiSlideRedesign(input: unknown): unknown {
  const instruction = typeof (input as { instruction?: unknown } | null)?.instruction === "string" ? (input as { instruction: string }).instruction : "";
  return { html: `<h2>Slide đã làm lại</h2><p>${instruction ? `Theo lời dặn: ${instruction}` : "Bố cục mới, cùng nội dung."}</p>`, notes: "Slide làm lại.", image: null };
}

/**
 * Deterministic, network-free `AIGateway` implementation used for local dev,
 * tests, and any environment with `AI_PROVIDER=fake`. Same input always
 * produces the same output.
 */
export function createFakeGateway(): AIGateway {
  return {
    async generateStructured<T>(alias: TaskAlias, input: unknown, _schema: object): Promise<T> {
      switch (alias) {
        case "planner":
          if ((input as { task?: unknown } | null)?.task === "analyze_slide_lesson_intake") {
            return buildFakeSlideLessonBrief(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "worksheet_plan") {
            return buildFakeWorksheetBlueprint(input) as T;
          }
          // The suggest-outcomes helper reuses the `planner` alias but asks for
          // a different structured shape; branch on the task marker.
          if ((input as { task?: unknown } | null)?.task === "suggest_outcomes") {
            return buildFakeOutcomeSuggestions(input) as unknown as T;
          }
          if ((input as { task?: unknown } | null)?.task === "review_lesson_form_plan") {
            return buildFakeFormReview() as T;
          }
          if ((input as { task?: unknown } | null)?.task === "analyze_lesson_form") {
            return buildFakeLessonFormDraft(input) as T;
          }
          return JSON.parse(JSON.stringify(FIXTURE.outline)) as T;
        case "writer":
          if ((input as { task?: unknown } | null)?.task === "author_exam_questions") {
            return buildFakeExamAuthoring(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "preschool_generation") {
            return buildFakePreschoolDraft(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "rewrite_lesson_content") {
            return buildFakeLessonRewrite(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "worksheet_generate") {
            return buildFakeWorksheetDocument(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "worksheet_rewrite_question") {
            return buildFakeWorksheetRewrite(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "suggest_lesson_form_slot") {
            return buildFakeFormSuggestion(input) as T;
          }
          if ((input as { task?: unknown } | null)?.task === "fill_lesson_form") {
            return buildFakeLessonFormFill(input) as T;
          }
          return buildWriterOutput(input) as unknown as T;
        case "fast_json": {
          if ((input as { task?: unknown } | null)?.task === "extract_exam_questions") {
            return buildFakeExamExtraction(input) as T;
          }
          const homeroom = buildFakeHomeroomOutput(input);
          if (homeroom !== null) return homeroom as T;
          return normalizeRequest(input) as T;
        }
        case "validator":
          return normalizeRequest(input) as T;
        case "slide_designer":
          return ((input as { task?: unknown } | null)?.task === "redesign_ai_slide"
            ? buildFakeAiSlideRedesign(input)
            : buildFakeAiSlideDeck(input)) as T;
        default: {
          const _exhaustive: never = alias;
          throw new Error(`Unknown TaskAlias: ${String(_exhaustive)}`);
        }
      }
    },
  };
}
