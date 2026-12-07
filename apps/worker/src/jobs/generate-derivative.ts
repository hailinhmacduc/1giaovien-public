import { randomUUID } from "node:crypto";
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import {
  deriveQuiz,
  adaptLessonPlanV2ToV1,
  deriveWorksheet,
  parseQuizV1,
  parseQuizAnswerKey,
  parseWorksheetAnswerKey,
  parseWorksheetV1,
  parseDerivativeConfig,
  derivativeKindSchema,
  type DerivativeConfig,
  type DerivativeKind,
  type QuizDerivativeConfig,
  type QuizV1,
  type WorksheetDerivativeConfig,
  type WorksheetV1,
  type DerivativeSourceContext,
  derivativeAttemptStoragePath,
} from "@soanday/domain";
import {
  parseLessonPlanV1,
  parseLessonPlanV2,
  type LessonPlanV1,
} from "@soanday/ai-contracts";
import { createServiceSupabase } from "../supabase.js";

export interface GenerateDerivativeJob {
  derivativeId: string;
}

export interface GenerateDerivativeHooks {
  /** Test-only barrier used to make a stale-claim race deterministic. */
  beforeReadyPersist?: () => Promise<void>;
}

const BUCKET = "derivatives";
const DOCX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function generateDerivative({ derivativeId }: GenerateDerivativeJob, hooks?: GenerateDerivativeHooks): Promise<void> {
  const db = createServiceSupabase();
  let claimUpdatedAt: string | null = null;
  let attemptStoragePath: string | null = null;
  let attemptStorageCommitted = false;
  let attemptStoragePersistenceAmbiguous = false;
  try {
    const { data: output, error: outputError } = await db
      .from("derivative_outputs")
      .select("id, organization_id, created_by_user_id, lesson_plan_version_id, kind, status, config, updated_at")
      .eq("id", derivativeId)
      .single();
    if (outputError) throw outputError;
    if (!output) throw new Error(`derivative output ${derivativeId} not found`);
    if (output.status === "ready") return;
    const claimed = await db
      .from("derivative_outputs")
      .update({ status: "processing", error_code: null })
      .eq("id", derivativeId)
      .eq("status", output.status)
      .eq("updated_at", output.updated_at)
      .select("updated_at")
      .maybeSingle();
    if (claimed.error) throw claimed.error;
    if (!claimed.data) return;
    claimUpdatedAt = claimed.data.updated_at as string;

    // Slide rows ("slide") belong to the retired slide system (removed
    // 2026-09-25); a job left over for one fails instead of rendering.
    const parsedKind = derivativeKindSchema.safeParse(output.kind);
    if (!parsedKind.success) throw new DerivativeJobError("unsupported_derivative_kind", `Derivative kind ${String(output.kind)} is no longer generated`);
    const kind: DerivativeKind = parsedKind.data;
    const parsedConfig = parseDerivativeConfig(kind, output.config);
    if (!parsedConfig.ok) throw new DerivativeJobError("invalid_derivative_config", parsedConfig.errors.join("; "));

    const { data: version, error: versionError } = await db
      .from("lesson_plan_versions")
      .select("content, lesson_plan_id")
      .eq("id", output.lesson_plan_version_id as string)
      .single();
    if (versionError) throw versionError;
    if (!version) throw new Error(`lesson plan version ${output.lesson_plan_version_id} not found`);

    const { data: lesson, error: lessonError } = await db
      .from("lesson_plans")
      .select("organization_id, grade_id, subject_id, title")
      .eq("id", version.lesson_plan_id as string)
      .single();
    if (lessonError) throw lessonError;
    if (!lesson || lesson.organization_id !== output.organization_id) {
      throw new DerivativeJobError("version_scope_mismatch", "Derivative version is outside its organization");
    }

    // Version-aware: lesson_plan_versions may hold lesson-plan-v1 (older) or
    // lesson-plan-v2 (Công văn 5512 / KHBD). The derivative pipeline consumes
    // v1, so adapt v2 → v1 first; v1 flows through unchanged.
    const rawPlan = version.content;
    const isLessonPlanV2 =
      rawPlan !== null && typeof rawPlan === "object" && (rawPlan as { schemaVersion?: unknown }).schemaVersion === "lesson-plan-v2";
    let lessonPlan: LessonPlanV1;
    if (isLessonPlanV2) {
      const parsedV2 = parseLessonPlanV2(rawPlan);
      if (!parsedV2.ok) throw new Error(`invalid_lesson_plan: ${parsedV2.errors.join("; ")}`);
      lessonPlan = adaptLessonPlanV2ToV1(parsedV2.value);
    } else {
      const parsedPlan = parseLessonPlanV1(rawPlan);
      if (!parsedPlan.ok) throw new Error(`invalid_lesson_plan: ${parsedPlan.errors.join("; ")}`);
      lessonPlan = parsedPlan.value;
    }

    const sourceDocumentIds = parsedConfig.value.sourceDocumentIds;
    let sourceContext: DerivativeSourceContext[] = [];
    if (sourceDocumentIds.length > 0) {
      throw new DerivativeJobError("material_sources_disabled", "Kho học liệu chỉ lưu trữ và xem tài liệu gốc");
    }

    const derived = derive(kind, lessonPlan, output.lesson_plan_version_id as string, parsedConfig.value, sourceContext);
    const parsedDerivative = parseDerived(kind, derived);
    if (!parsedDerivative.ok) throw new Error(`invalid_derivative: ${parsedDerivative.errors.join("; ")}`);
    const includeAnswerKey = parsedConfig.value.includeAnswerKey;
    const answerKey = !includeAnswerKey ? null : kind === "quiz"
      ? (derived as QuizV1).questions.map((question) => ({ id: question.id, answer: question.correctAnswer, explanation: question.explanation }))
      : (derived as WorksheetV1).answerKey;
    if (kind === "quiz" && answerKey) {
      const parsedAnswerKey = parseQuizAnswerKey(derived as QuizV1, answerKey);
      if (!parsedAnswerKey.ok) throw new DerivativeJobError("invalid_quiz_answer_key", parsedAnswerKey.errors.join("; "));
    }
    if (kind === "worksheet" && answerKey) {
      const parsedAnswerKey = parseWorksheetAnswerKey(derived as WorksheetV1, answerKey);
      if (!parsedAnswerKey.ok) throw new DerivativeJobError("invalid_worksheet_answer_key", parsedAnswerKey.errors.join("; "));
    }
    const buffer = await renderDerivative(kind, derived, parsedConfig.value);
    await ensureDerivativesBucket(db);

    attemptStoragePath = derivativeAttemptStoragePath(output.organization_id as string, derivativeId, kind, randomUUID());
    const { error: uploadError } = await db.storage.from(BUCKET).upload(attemptStoragePath, buffer, {
      contentType: DOCX_CONTENT_TYPE,
      upsert: false,
    });
    if (uploadError) throw new DerivativeJobError("storage_upload_failed", uploadError.message);
    await hooks?.beforeReadyPersist?.();

    await persistDerivativeReady(db, {
      derivativeId,
      claimUpdatedAt,
      storagePath: attemptStoragePath,
      content: derived,
      answerKey,
      onAmbiguous: () => { attemptStoragePersistenceAmbiguous = true; },
    });
    attemptStorageCommitted = true;
  } catch (error) {
    if (attemptStoragePath && !attemptStorageCommitted && !attemptStoragePersistenceAmbiguous) await removeDerivativeObject(db, attemptStoragePath);
    if (claimUpdatedAt && !attemptStoragePersistenceAmbiguous && normalizeDerivativeError(error) !== "derivative_claim_lost") {
      await db.from("derivative_outputs")
        .update({ status: "failed", error_code: normalizeDerivativeError(error) })
        .eq("id", derivativeId)
        .eq("status", "processing")
        .eq("updated_at", claimUpdatedAt);
    }
    throw error;
  }
}

async function removeDerivativeObject(db: ReturnType<typeof createServiceSupabase>, storagePath: string): Promise<void> {
  const { error } = await db.storage.from(BUCKET).remove([storagePath]);
  if (error) console.error(`[worker] failed to remove uncommitted derivative object ${storagePath}:`, error);
}

export async function persistDerivativeReady(
  db: ReturnType<typeof createServiceSupabase>,
  args: {
    derivativeId: string;
    claimUpdatedAt: string;
    storagePath: string;
    content: unknown;
    answerKey: unknown;
    onAmbiguous?: () => void;
  },
): Promise<void> {
  const ready = await db
    .from("derivative_outputs")
    .update({ status: "ready", content: args.content, answer_key: args.answerKey, storage_path: args.storagePath, error_code: null })
    .eq("id", args.derivativeId)
    .eq("status", "processing")
    .eq("updated_at", args.claimUpdatedAt)
    .select("id")
    .maybeSingle();
  if (!ready.error && ready.data) return;

  const observed = await observeDerivativeReady(db, args.derivativeId, args.storagePath);
  if (observed === "committed") return;
  if (observed === "unknown") args.onAmbiguous?.();
  if (ready.error) throw new DerivativeJobError("ready_persist_failed", ready.error.message);
  throw new DerivativeJobError("derivative_claim_lost", "Derivative claim changed before ready persistence");
}

async function observeDerivativeReady(
  db: ReturnType<typeof createServiceSupabase>,
  derivativeId: string,
  storagePath: string,
): Promise<"committed" | "not_committed" | "unknown"> {
  const observed = await db
    .from("derivative_outputs")
    .select("status, storage_path")
    .eq("id", derivativeId)
    .maybeSingle();
  if (observed.error) {
    console.error(`[worker] could not confirm derivative ready persistence for ${derivativeId}:`, observed.error);
    return "unknown";
  }
  return observed.data?.status === "ready" && observed.data.storage_path === storagePath
    ? "committed"
    : "not_committed";
}

function derive(
  kind: DerivativeKind,
  plan: LessonPlanV1,
  versionId: string,
  config: DerivativeConfig,
  sourceContext: readonly DerivativeSourceContext[],
): QuizV1 | WorksheetV1 {
  if (kind === "quiz") return deriveQuiz(plan, versionId, config as QuizDerivativeConfig, sourceContext);
  return deriveWorksheet(plan, versionId, config as WorksheetDerivativeConfig, sourceContext);
}

function parseDerived(kind: DerivativeKind, value: QuizV1 | WorksheetV1): { ok: true } | { ok: false; errors: string[] } {
  const result = kind === "quiz" ? parseQuizV1(value) : parseWorksheetV1(value);
  return result.ok ? { ok: true } : result;
}

export async function renderDerivative(kind: DerivativeKind, content: QuizV1 | WorksheetV1, config?: DerivativeConfig): Promise<Buffer> {
  return renderTextDerivative(kind, content, config?.includeAnswerKey ?? true);
}

async function renderTextDerivative(kind: "quiz" | "worksheet", content: QuizV1 | WorksheetV1, includeAnswerKey: boolean): Promise<Buffer> {
  const children: Paragraph[] = [new Paragraph({ heading: HeadingLevel.TITLE, text: content.title })];
  if (kind === "quiz") {
    const quiz = content as QuizV1;
    quiz.questions.forEach((question, index) => {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, text: `${index + 1}. ${question.prompt}` }));
      if (question.choices) children.push(new Paragraph({ text: question.choices.map((choice) => `• ${choice}`).join("\n") }));
      children.push(new Paragraph({ children: [new TextRun({ text: `Mức độ: ${question.difficulty}`, italics: true })] }));
    });
    if (includeAnswerKey) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: "Đáp án và giải thích" }));
      quiz.questions.forEach((question, index) => children.push(new Paragraph({ text: `${index + 1}. ${question.correctAnswer} — ${question.explanation}` })));
    }
  } else {
    const worksheet = content as WorksheetV1;
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: "Hướng dẫn" }));
    for (const instruction of worksheet.instructions) children.push(new Paragraph({ text: `• ${instruction}` }));
    worksheet.sections.forEach((section, sectionIndex) => {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: `${sectionIndex + 1}. ${section.title}`, pageBreakBefore: sectionIndex > 0 }));
      section.tasks.forEach((task, taskIndex) => children.push(new Paragraph({ text: `${taskIndex + 1}. ${task.prompt}` })));
    });
    if (includeAnswerKey) {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: "Đáp án phiếu bài tập", pageBreakBefore: true }));
      worksheet.answerKey.forEach((entry) => children.push(new Paragraph({ text: `${entry.taskId}: ${entry.answer}` })));
    }
  }
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

async function ensureDerivativesBucket(db: ReturnType<typeof createServiceSupabase>): Promise<void> {
  const existing = await db.storage.getBucket(BUCKET);
  if (existing.data) {
    if (existing.data.public !== false) throw new DerivativeJobError("storage_bucket_not_private", "Derivative Storage bucket must be private");
    return;
  }
  if (existing.error && !/not found|does not exist/i.test(existing.error.message)) throw existing.error;
  const created = await db.storage.createBucket(BUCKET, { public: false });
  if (created.error && !/already exists/i.test(created.error.message)) throw created.error;
  if (created.error) {
    const raced = await db.storage.getBucket(BUCKET);
    if (raced.error) throw raced.error;
    if (!raced.data || raced.data.public !== false) throw new DerivativeJobError("storage_bucket_not_private", "Derivative Storage bucket must be private");
  }
}

function normalizeDerivativeError(error: unknown): string {
  if (error instanceof DerivativeJobError) return error.code;
  const message = error instanceof Error ? error.message : String(error);
  if (/invalid_lesson_plan/i.test(message)) return "invalid_lesson_plan";
  if (/invalid_quiz_quality/i.test(message)) return "invalid_quiz_quality";
  if (/derivative_material_unavailable/i.test(message)) return "derivative_material_unavailable";
  if (/version_scope_mismatch/i.test(message)) return "version_scope_mismatch";
  if (/invalid_derivative/i.test(message)) return "invalid_derivative";
  if (/not found/i.test(message)) return "not_found";
  return "derivative_generation_failed";
}

class DerivativeJobError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "DerivativeJobError";
  }
}
