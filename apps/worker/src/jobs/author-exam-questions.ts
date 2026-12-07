import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EXAM_EXTRACTION_JSON_SCHEMA,
  createGateway,
  parseExtractedExamQuestions,
  parseLessonPlanV1,
  parseLessonPlanV2,
  type AIGateway,
  type ExamExtraction,
} from "@soanday/ai-contracts";
import {
  adaptLessonPlanV2ToV1,
  cognitiveLevelsFor,
  normalizeAuthoredExtraction,
  toBankQuestions,
  type AuthoringCell,
  type BankQuestionCandidate,
  type EducationLevelCode,
} from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";

/**
 * AI soạn câu hỏi từ một giáo án trong kho, rồi đưa vào ngân hàng câu hỏi.
 *
 * Thay cho bộ sinh đề cũ (`deriveQuiz`), vốn KHÔNG gọi AI mà chỉ viết lại mục
 * tiêu bài học thành câu hỏi. Câu soạn ra đi qua ĐÚNG cổng ngân hàng với câu bóc
 * từ đề tải lên, nên ma trận bốc được cả hai nguồn như nhau.
 */

const MAX_ACTIVITIES = 8;
const MAX_FIELD_CHARS = 600;
/** Giáo án dạng form tự do không có schema cố định: gom chữ, cắt ở mức này. */
const MAX_FALLBACK_CHARS = 12_000;

export interface AuthorExamQuestionsJob {
  ownerUserId: string;
  lessonPlanVersionId: string;
  /** Tên chủ đề ghi vào câu hỏi; PHẢI trùng tên chủ đề trong ma trận thì mới bốc được. */
  topic: string;
  spec: AuthoringCell[];
}

export interface AuthorExamQuestionsResult {
  inserted: number;
  rejected: number;
  duplicates: number;
}

export interface AuthorExamQuestionsHooks {
  gateway?: AIGateway;
  db?: SupabaseClient;
}

export class ExamAuthoringError extends Error {
  constructor(readonly code: string, message: string) {
    // BullMQ chỉ giữ `failedReason` = message; web đọc mã ở trước dấu ":".
    super(`${code}: ${message}`);
    this.name = "ExamAuthoringError";
  }
}

export async function authorExamQuestions(
  job: AuthorExamQuestionsJob,
  hooks?: AuthorExamQuestionsHooks,
): Promise<AuthorExamQuestionsResult> {
  const db = hooks?.db ?? createServiceSupabase();
  if (job.spec.length === 0) throw new ExamAuthoringError("empty_spec", "Không có câu nào cần soạn");

  const lesson = await loadOwnedLesson(db, job);
  const gateway = hooks?.gateway ?? createGateway();

  let extraction: ExamExtraction;
  let success = false;
  try {
    extraction = await authorWithRepair(gateway, lesson.brief, lesson.educationLevel, job.spec);
    success = true;
  } finally {
    await logAiUsage(db, {
      organizationId: lesson.organizationId,
      userId: job.ownerUserId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias: "writer",
      success,
      usage: gatewayUsage(gateway),
    });
  }

  const normalized = normalizeAuthoredExtraction(extraction, { topic: job.topic, spec: job.spec });
  const intake = toBankQuestions(normalized, {
    provenance: { kind: "ai_authored", lessonPlanVersionId: job.lessonPlanVersionId },
    idFor: () => randomUUID(),
  });
  if (intake.rejected.length > 0) {
    console.warn("[worker] exam_author_rejected", job.lessonPlanVersionId, JSON.stringify(intake.rejected.slice(0, 5)));
  }
  if (intake.accepted.length === 0) {
    throw new ExamAuthoringError("no_valid_question", `Không câu nào hợp lệ (bị loại ${intake.rejected.length} câu)`);
  }

  const inserted = await insertQuestions(db, job.ownerUserId, intake.accepted);
  return {
    inserted,
    rejected: intake.rejected.length,
    duplicates: intake.duplicateCount + (intake.accepted.length - inserted),
  };
}

interface LessonBrief {
  title: string;
  subject?: string;
  grade?: number;
  objectives?: string[];
  activities?: Array<{ title: string; expectedProducts: string[]; studentActions: string[] }>;
  /** Chỉ có khi giáo án không theo schema v1/v2 (ví dụ soạn theo form mẫu). */
  text?: string;
}

interface OwnedLesson {
  brief: LessonBrief;
  organizationId: string;
  educationLevel: EducationLevelCode;
}

/**
 * Đọc giáo án bằng service role nên PHẢI tự kiểm chủ sở hữu. RLS của
 * lesson_plans chỉ chặn theo tổ chức, và đây là chỗ giáo án người khác sẽ lọt
 * vào ngân hàng nếu có gì sai.
 */
async function loadOwnedLesson(db: SupabaseClient, job: AuthorExamQuestionsJob): Promise<OwnedLesson> {
  const { data: version, error: versionError } = await db
    .from("lesson_plan_versions")
    .select("content, lesson_plan_id")
    .eq("id", job.lessonPlanVersionId)
    .maybeSingle();
  if (versionError) throw versionError;
  if (!version) throw new ExamAuthoringError("lesson_not_found", "Không tìm thấy phiên bản giáo án");

  const { data: lesson, error: lessonError } = await db
    .from("lesson_plans")
    .select("owner_user_id, organization_id, education_level_code, title, deleted_at")
    .eq("id", version.lesson_plan_id as string)
    .maybeSingle();
  if (lessonError) throw lessonError;
  if (!lesson || lesson.owner_user_id !== job.ownerUserId || lesson.deleted_at) {
    throw new ExamAuthoringError("lesson_scope_mismatch", "Giáo án không thuộc về người yêu cầu");
  }

  return {
    brief: lessonBrief(version.content, lesson.title as string),
    organizationId: lesson.organization_id as string,
    educationLevel: lesson.education_level_code as EducationLevelCode,
  };
}

function lessonBrief(content: unknown, fallbackTitle: string): LessonBrief {
  const clip = (text: string) => text.slice(0, MAX_FIELD_CHARS);
  const schemaVersion = content !== null && typeof content === "object"
    ? (content as { schemaVersion?: unknown }).schemaVersion
    : undefined;

  const parsedV1 = schemaVersion === "lesson-plan-v2"
    ? (() => {
        const parsed = parseLessonPlanV2(content);
        return parsed.ok ? adaptLessonPlanV2ToV1(parsed.value) : null;
      })()
    : (() => {
        const parsed = parseLessonPlanV1(content);
        return parsed.ok ? parsed.value : null;
      })();

  if (parsedV1) {
    return {
      title: parsedV1.metadata.title,
      subject: parsedV1.metadata.subject,
      grade: parsedV1.metadata.grade,
      objectives: parsedV1.objectives.map((objective) => clip(objective.text)),
      activities: parsedV1.activities.slice(0, MAX_ACTIVITIES).map((activity) => ({
        title: clip(activity.title),
        expectedProducts: activity.expectedProducts.map(clip),
        studentActions: activity.studentActions.slice(0, 4).map(clip),
      })),
    };
  }

  // Giáo án soạn theo form mẫu có cấu trúc riêng từng trường. Không đoán cấu
  // trúc: gom toàn bộ chữ lại cho model đọc, vẫn đủ để soạn câu hỏi bám bài.
  const text = collectText(content).join("\n").slice(0, MAX_FALLBACK_CHARS);
  if (!text.trim()) throw new ExamAuthoringError("empty_lesson_plan", "Giáo án chưa có nội dung để soạn câu hỏi");
  return { title: fallbackTitle, text };
}

function collectText(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (Array.isArray(value)) return value.flatMap(collectText);
  if (value !== null && typeof value === "object") {
    return Object.entries(value)
      .filter(([key]) => !["id", "schemaVersion", "sourceRefs", "citations", "locked"].includes(key))
      .flatMap(([, child]) => collectText(child));
  }
  return [];
}

/**
 * Một lần sửa, đúng luật §2 AGENTS.md: model sai schema thì được nhắc lại kèm
 * danh sách lỗi đúng một lần, sau đó fail với mã lỗi chuẩn hoá.
 */
async function authorWithRepair(
  gateway: AIGateway,
  lesson: LessonBrief,
  educationLevel: EducationLevelCode,
  spec: readonly AuthoringCell[],
): Promise<ExamExtraction> {
  const levels = cognitiveLevelsFor(educationLevel);
  const baseInput = {
    // Marker snake_case: adapter `fake` rẽ nhánh theo `task`.
    task: "author_exam_questions",
    allowedLevels: levels,
    lesson,
    spec,
    instruction: "Soạn câu hỏi kiểm tra MỚI bám sát nội dung bài học `lesson`, đúng theo bảng yêu cầu `spec`.",
    rules: [
      "Mỗi dòng của spec: soạn đúng `count` câu, đúng mức độ `cognitiveLevel`, đúng hình thức `format`, mỗi câu đúng `pointsPerQuestion` điểm.",
      `Chỉ dùng các mức độ sau, đúng theo cấp học: ${levels.join(", ")}.`,
      "Câu hỏi phải hỏi KIẾN THỨC CỤ THỂ của bài (khái niệm, số liệu, bài toán, tình huống), KHÔNG chép lại mục tiêu hay yêu cầu cần đạt thành câu hỏi.",
      "multiple_choice: đúng 4 phương án khác nhau, chỉ 1 phương án đúng (correctChoiceIndex tính từ 0), phương án nhiễu hợp lý.",
      "true_false_group: một ngữ cảnh chung và đúng 4 ý a, b, c, d; có cả ý đúng lẫn ý sai.",
      "short_answer: đáp án ngắn, ghi các cách viết được chấp nhận vào acceptedAnswers.",
      "essay: gradingSteps là các bước chấm, cộng lại đúng bằng số điểm của câu, mỗi bước là bội số của 0,25.",
      "Mỗi câu có explanation là lời giải/đáp án ngắn gọn, chính xác về kiến thức.",
      "Nội dung đúng lớp, đúng môn của bài; dùng tiếng Việt chuẩn.",
      "KHÔNG ghi số thứ tự hay số điểm vào nội dung câu: không viết 'Câu 1.', 'Bài 2.', '(2,0 điểm)'.",
      "Không có hai câu cùng nội dung.",
      `Trường topic ghi đúng: "${lesson.title}". topicConfidence ghi "high".`,
    ],
  };

  try {
    const raw = await gateway.generateStructured("writer", baseInput, EXAM_EXTRACTION_JSON_SCHEMA);
    const parsed = parseExtractedExamQuestions(raw);
    if (parsed.ok) return parsed.value;

    const repaired = await gateway.generateStructured(
      "writer",
      { ...baseInput, previousOutputErrors: parsed.errors },
      EXAM_EXTRACTION_JSON_SCHEMA,
    );
    const reparsed = parseExtractedExamQuestions(repaired);
    if (reparsed.ok) return reparsed.value;
    throw new ExamAuthoringError("invalid_model_output", reparsed.errors.join("; "));
  } catch (error) {
    if (error instanceof ExamAuthoringError) throw error;
    throw new ExamAuthoringError("ai_call_failed", error instanceof Error ? error.message : String(error));
  }
}

/** Trùng câu đã có trong ngân hàng thì bỏ qua. Trả về số hàng THỰC SỰ được thêm. */
async function insertQuestions(
  db: SupabaseClient,
  ownerUserId: string,
  accepted: readonly BankQuestionCandidate[],
): Promise<number> {
  const rows = accepted.map((entry) => ({
    id: entry.question.id,
    owner_user_id: ownerUserId,
    exam_paper_id: null,
    topic: entry.question.topic,
    cognitive_level: entry.question.cognitiveLevel,
    format: entry.question.format,
    points: entry.question.points,
    body: entry.question,
    source_page: null,
    review_status: entry.needsReview ? "needs_review" : "approved",
    dedupe_key: entry.dedupeKey,
  }));

  const { data, error } = await db
    .from("exam_questions")
    .upsert(rows, { onConflict: "owner_user_id,dedupe_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}
