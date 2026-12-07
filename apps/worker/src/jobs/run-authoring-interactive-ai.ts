import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  WORKSHEET_BLUEPRINT_JSON_SCHEMA,
  WORKSHEET_DOCUMENT_JSON_SCHEMA,
  buildWorksheetPlanInput,
  buildWorksheetRewriteInput,
  createGateway,
  parseWorksheetSourceSnapshot,
  type AIGateway,
  type WorksheetSourceSnapshot,
} from "@soanday/ai-contracts";
import {
  isInteractiveAiSerializedValueWithinLimit,
  parseAuthoringInteractiveAiJob,
  parseWorksheetCreationSettings,
  validateWorksheetBlueprintForSettings,
  validateWorksheetDocumentForOutcomes,
  type AuthoringInteractiveAiJob,
  type WorksheetCreationSettings,
  type WorksheetDocumentV1,
} from "@soanday/domain";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { createServiceSupabase } from "../supabase.js";
import {
  runLessonFormAnalysis,
  runLessonFormAssist,
  type LessonFormAnalysisOptions,
  type LessonFormAnalysisResult,
  type LessonFormAssistResult,
} from "./analyze-lesson-form.js";

export interface AuthoringInteractiveAiDependencies {
  gateway?: AIGateway;
  db?: SupabaseClient;
  /** BullMQ attempt metadata, forwarded to jobs that degrade on their last attempt. */
  attemptsMade?: number;
  maxAttempts?: number;
  lessonForm?: Pick<LessonFormAnalysisOptions, "download">;
}

type PlanContext = {
  worksheetId: string;
  revisionId: string;
  settings: WorksheetCreationSettings;
  sourceSnapshot: WorksheetSourceSnapshot;
};

type RewriteContext = {
  worksheetId: string;
  sourceRevisionId: string;
  targetRevisionId: string;
  revisionNo: number;
  questionId: string;
  instruction?: string;
  mode: "suggest" | "direct";
  sourceSnapshot: WorksheetSourceSnapshot;
  document: WorksheetDocumentV1;
};

type PlanResult = {
  worksheetId: string;
  revisionNo: 1;
  blueprint: unknown;
  source: WorksheetSourceSnapshot["source"];
};

type RewriteResult = { revisionNo: number; document: WorksheetDocumentV1 };

/** Executes one frozen worksheet planner or rewrite job outside the web request. */
export async function runAuthoringInteractiveAi(
  raw: unknown,
  dependencies: AuthoringInteractiveAiDependencies = {},
): Promise<PlanResult | RewriteResult | LessonFormAnalysisResult | LessonFormAssistResult> {
  let job: AuthoringInteractiveAiJob;
  try {
    job = parseAuthoringInteractiveAiJob(raw);
  } catch {
    throw permanent("invalid_interactive_ai_job");
  }

  const db = dependencies.db ?? createServiceSupabase();
  await assertMembership(db, job.userId, job.organizationId);
  const gateway = dependencies.gateway ?? createGateway();
  if (job.kind === "lesson_form_analyze") {
    // Logs its own usage per model call (it may call the analyzer twice).
    return runLessonFormAnalysis(db, gateway, job, {
      attemptsMade: dependencies.attemptsMade,
      maxAttempts: dependencies.maxAttempts,
      download: dependencies.lessonForm?.download,
    });
  }
  if (job.kind === "lesson_form_assist") {
    const result = await runLessonFormAssist(db, gateway, job);
    if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");
    return result;
  }
  const alias = job.kind === "worksheet_plan" ? "planner" : "writer";
  try {
    const result = job.kind === "worksheet_plan"
      ? await runPlan(db, gateway, job, parsePlanContext(job.context))
      : await runRewrite(db, gateway, job, parseRewriteContext(job.context));
    if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias,
      success: true,
      usage: gatewayUsage(gateway),
    });
    return result;
  } catch (error) {
    await logAiUsage(db, {
      organizationId: job.organizationId,
      userId: job.userId,
      provider: process.env.AI_PROVIDER ?? "fake",
      alias,
      success: false,
      usage: gatewayUsage(gateway),
    });
    throw error;
  }
}

async function runPlan(
  db: SupabaseClient,
  gateway: AIGateway,
  job: Extract<AuthoringInteractiveAiJob, { kind: "worksheet_plan" }>,
  context: PlanContext,
): Promise<PlanResult> {
  const completed = await loadCompletedPlan(db, job, context);
  if (completed) return completed;

  const rawBlueprint = await gateway.generateStructured<unknown>(
    "planner",
    buildWorksheetPlanInput({ source: context.sourceSnapshot.source, settings: context.settings }),
    WORKSHEET_BLUEPRINT_JSON_SCHEMA,
  );
  const validated = validateWorksheetBlueprintForSettings(
    rawBlueprint,
    context.settings,
    context.sourceSnapshot.outcomeIds,
    context.sourceSnapshot.source.lessonPlanVersionId,
  );
  if (!validated.ok) throw permanent("invalid_ai_output");
  const result: PlanResult = {
    worksheetId: context.worksheetId,
    revisionNo: 1,
    blueprint: validated.value,
    source: context.sourceSnapshot.source,
  };
  if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");

  const worksheetInsert = await db.from("worksheets").insert({
    id: context.worksheetId,
    organization_id: job.organizationId,
    created_by_user_id: job.userId,
    lesson_plan_version_id: context.settings.lessonPlanVersionId,
    title: context.sourceSnapshot.source.title,
    source_type: context.settings.sourceType,
    source_snapshot: context.sourceSnapshot,
    worksheet_type: context.settings.worksheetType,
    status: "BLUEPRINT_READY",
    settings: context.settings,
  }).select("id").single();
  if (worksheetInsert.error && worksheetInsert.error.code !== "23505") throw worksheetInsert.error;
  if (worksheetInsert.error?.code === "23505") {
    const persisted = await loadCompletedPlan(db, job, context);
    if (persisted) return persisted;
  }

  const revisionInsert = await db.from("worksheet_revisions").insert({
    id: context.revisionId,
    worksheet_id: context.worksheetId,
    revision_no: 1,
    blueprint: validated.value,
    document: null,
    origin: "AI",
    created_by_user_id: job.userId,
  }).select("id").single();
  if (revisionInsert.error && revisionInsert.error.code !== "23505") throw revisionInsert.error;

  const persisted = await loadCompletedPlan(db, job, context);
  if (!persisted) throw permanent("invalid_interactive_ai_job");
  return persisted;
}

async function loadCompletedPlan(
  db: SupabaseClient,
  job: Extract<AuthoringInteractiveAiJob, { kind: "worksheet_plan" }>,
  context: PlanContext,
): Promise<PlanResult | null> {
  const worksheet = await db.from("worksheets")
    .select("id, organization_id, created_by_user_id, lesson_plan_version_id, source_type, source_snapshot, worksheet_type, settings, current_revision_id")
    .eq("id", context.worksheetId)
    .maybeSingle();
  if (worksheet.error) throw worksheet.error;
  if (!worksheet.data) return null;
  if (worksheet.data.organization_id !== job.organizationId || worksheet.data.created_by_user_id !== job.userId) {
    throw permanent("invalid_interactive_ai_job");
  }
  const persistedSettings = parseWorksheetCreationSettings(worksheet.data.settings);
  const persistedSource = parseWorksheetSourceSnapshot(worksheet.data.source_snapshot);
  if (worksheet.data.lesson_plan_version_id !== context.settings.lessonPlanVersionId
    || worksheet.data.source_type !== context.settings.sourceType
    || worksheet.data.worksheet_type !== context.settings.worksheetType
    || !persistedSettings.ok
    || !persistedSource
    || !sameJson(persistedSettings.value, context.settings)
    || !sameJson(persistedSource, context.sourceSnapshot)) {
    throw permanent("invalid_interactive_ai_job");
  }
  if (worksheet.data.current_revision_id && worksheet.data.current_revision_id !== context.revisionId) {
    throw permanent("revision_conflict");
  }

  const revision = await db.from("worksheet_revisions")
    .select("id, worksheet_id, revision_no, parent_revision_id, blueprint, document, origin, created_by_user_id")
    .eq("id", context.revisionId)
    .maybeSingle();
  if (revision.error) throw revision.error;
  if (!revision.data) return null;
  if (revision.data.worksheet_id !== context.worksheetId
    || Number(revision.data.revision_no) !== 1
    || revision.data.parent_revision_id != null
    || revision.data.document != null
    || revision.data.origin !== "AI"
    || revision.data.created_by_user_id !== job.userId) {
    throw permanent("invalid_interactive_ai_job");
  }
  const validated = validateWorksheetBlueprintForSettings(
    revision.data.blueprint,
    context.settings,
    context.sourceSnapshot.outcomeIds,
    context.sourceSnapshot.source.lessonPlanVersionId,
  );
  if (!validated.ok) throw permanent("invalid_ai_output");
  const result: PlanResult = { worksheetId: context.worksheetId, revisionNo: 1, blueprint: validated.value, source: persistedSource.source };
  if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");
  if (!worksheet.data.current_revision_id) {
    const linked = await db.from("worksheets")
      .update({ current_revision_id: context.revisionId })
      .eq("id", context.worksheetId)
      .eq("organization_id", job.organizationId)
      .is("current_revision_id", null)
      .select("id")
      .maybeSingle();
    if (linked.error) throw linked.error;
    if (!linked.data) {
      const current = await loadWorksheetScope(db, context.worksheetId, job.organizationId);
      if (current.current_revision_id !== context.revisionId) throw permanent("revision_conflict");
    }
  }
  return result;
}

async function runRewrite(
  db: SupabaseClient,
  gateway: AIGateway,
  job: Extract<AuthoringInteractiveAiJob, { kind: "worksheet_rewrite" }>,
  context: RewriteContext,
): Promise<RewriteResult> {
  const worksheet = await loadWorksheetScope(db, context.worksheetId, job.organizationId);
  if (context.mode === "direct") {
    const persisted = await loadPersistedRewrite(db, job, context);
    if (persisted) {
      if (worksheet.current_revision_id === context.targetRevisionId) return persisted;
      if (worksheet.current_revision_id !== context.sourceRevisionId) throw permanent("revision_conflict");
      await linkPersistedRewrite(db, job, context);
      return persisted;
    }
    if (worksheet.current_revision_id !== context.sourceRevisionId) throw permanent("revision_conflict");
  }

  const rawDocument = await gateway.generateStructured<unknown>(
    "writer",
    buildWorksheetRewriteInput({ document: context.document, questionId: context.questionId, instruction: context.instruction }),
    WORKSHEET_DOCUMENT_JSON_SCHEMA,
  );
  const rewritten = validateWorksheetDocumentForOutcomes(rawDocument, context.sourceSnapshot.outcomeIds);
  if (!rewritten.ok || !onlyExactTargetQuestionChanged(context.document, rewritten.value, context.questionId)) {
    throw permanent("invalid_ai_output");
  }
  const result: RewriteResult = {
    revisionNo: context.mode === "direct" ? context.revisionNo + 1 : context.revisionNo,
    document: rewritten.value,
  };
  if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");
  if (context.mode === "suggest") return result;

  const current = await loadWorksheetScope(db, context.worksheetId, job.organizationId);
  if (current.current_revision_id !== context.sourceRevisionId) throw permanent("revision_conflict");
  const revisionInsert = await db.from("worksheet_revisions").insert({
    id: context.targetRevisionId,
    worksheet_id: context.worksheetId,
    revision_no: context.revisionNo + 1,
    blueprint: null,
    document: rewritten.value,
    origin: "AI",
    parent_revision_id: context.sourceRevisionId,
    created_by_user_id: job.userId,
  }).select("id").single();
  if (revisionInsert.error && revisionInsert.error.code !== "23505") throw revisionInsert.error;
  const persisted = revisionInsert.error
    ? await loadPersistedRewrite(db, job, context)
    : result;
  if (!persisted) throw permanent("invalid_interactive_ai_job");
  await linkPersistedRewrite(db, job, context);
  return persisted;
}

async function loadPersistedRewrite(
  db: SupabaseClient,
  job: Extract<AuthoringInteractiveAiJob, { kind: "worksheet_rewrite" }>,
  context: RewriteContext,
): Promise<RewriteResult | null> {
  const revision = await db.from("worksheet_revisions")
    .select("id, worksheet_id, revision_no, parent_revision_id, origin, created_by_user_id, document")
    .eq("id", context.targetRevisionId)
    .maybeSingle();
  if (revision.error) throw revision.error;
  if (!revision.data) return null;
  if (revision.data.worksheet_id !== context.worksheetId
    || revision.data.parent_revision_id !== context.sourceRevisionId
    || Number(revision.data.revision_no) !== context.revisionNo + 1
    || revision.data.origin !== "AI"
    || revision.data.created_by_user_id !== job.userId) {
    throw permanent("invalid_interactive_ai_job");
  }
  const validated = validateWorksheetDocumentForOutcomes(revision.data.document, context.sourceSnapshot.outcomeIds);
  if (!validated.ok || !onlyExactTargetQuestionChanged(context.document, validated.value, context.questionId)) {
    throw permanent("invalid_ai_output");
  }
  const result = { revisionNo: context.revisionNo + 1, document: validated.value };
  if (!isInteractiveAiSerializedValueWithinLimit(result)) throw permanent("invalid_ai_output");
  return result;
}

async function linkPersistedRewrite(
  db: SupabaseClient,
  job: Extract<AuthoringInteractiveAiJob, { kind: "worksheet_rewrite" }>,
  context: RewriteContext,
): Promise<void> {
  const updated = await db.from("worksheets")
    .update({ status: "EDITING", current_revision_id: context.targetRevisionId, last_error_code: null })
    .eq("id", context.worksheetId)
    .eq("organization_id", job.organizationId)
    .eq("current_revision_id", context.sourceRevisionId)
    .select("id, current_revision_id")
    .maybeSingle();
  if (updated.error) throw updated.error;
  if (!updated.data) throw permanent("revision_conflict");
}

async function loadWorksheetScope(db: SupabaseClient, worksheetId: string, organizationId: string): Promise<{ current_revision_id: unknown }> {
  const worksheet = await db.from("worksheets")
    .select("id, organization_id, current_revision_id")
    .eq("id", worksheetId)
    .maybeSingle();
  if (worksheet.error) throw worksheet.error;
  if (!worksheet.data || worksheet.data.organization_id !== organizationId) throw permanent("not_found");
  return worksheet.data;
}

async function assertMembership(db: SupabaseClient, userId: string, organizationId: string): Promise<void> {
  const membership = await db.from("organization_members")
    .select("organization_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (membership.error) throw membership.error;
  if (!membership.data) throw permanent("not_found");
}

function parsePlanContext(input: Record<string, unknown>): PlanContext {
  const worksheetId = uuid(input.worksheetId);
  const revisionId = uuid(input.revisionId);
  const settings = parseWorksheetCreationSettings(input.settings);
  const sourceSnapshot = parseWorksheetSourceSnapshot(input.sourceSnapshot);
  if (!worksheetId || !revisionId || !settings.ok || !sourceSnapshot) throw permanent("invalid_interactive_ai_job");
  if (settings.value.sourceType !== sourceSnapshot.sourceType
    || settings.value.lessonPlanVersionId !== (sourceSnapshot.sourceType === "LESSON_PLAN" ? sourceSnapshot.source.lessonPlanVersionId : null)) {
    throw permanent("invalid_interactive_ai_job");
  }
  return { worksheetId, revisionId, settings: settings.value, sourceSnapshot };
}

function parseRewriteContext(input: Record<string, unknown>): RewriteContext {
  const worksheetId = uuid(input.worksheetId);
  const sourceRevisionId = uuid(input.sourceRevisionId);
  const targetRevisionId = uuid(input.targetRevisionId);
  const revisionNo = input.revisionNo;
  const questionId = typeof input.questionId === "string" && input.questionId.trim() ? input.questionId : null;
  const mode = input.mode === "suggest" || input.mode === "direct" ? input.mode : null;
  const sourceSnapshot = parseWorksheetSourceSnapshot(input.sourceSnapshot);
  const document = sourceSnapshot ? validateWorksheetDocumentForOutcomes(input.document, sourceSnapshot.outcomeIds) : null;
  if (!worksheetId || !sourceRevisionId || !targetRevisionId || !Number.isInteger(revisionNo) || Number(revisionNo) < 1
    || !questionId || !mode || !sourceSnapshot || !document?.ok) {
    throw permanent("invalid_interactive_ai_job");
  }
  return {
    worksheetId,
    sourceRevisionId,
    targetRevisionId,
    revisionNo: Number(revisionNo),
    questionId,
    mode,
    ...(typeof input.instruction === "string" && input.instruction.trim() ? { instruction: input.instruction.trim().slice(0, 500) } : {}),
    sourceSnapshot,
    document: document.value,
  };
}

function onlyExactTargetQuestionChanged(before: WorksheetDocumentV1, after: WorksheetDocumentV1, questionId: string): boolean {
  let targetLocation: { sectionIndex: number; questionIndex: number } | null = null;
  for (let sectionIndex = 0; sectionIndex < before.sections.length; sectionIndex += 1) {
    const questionIndex = before.sections[sectionIndex]!.questions.findIndex((question) => question.id === questionId);
    if (questionIndex >= 0) {
      targetLocation = { sectionIndex, questionIndex };
      break;
    }
  }
  if (!targetLocation) return false;
  const replacement = after.sections[targetLocation.sectionIndex]?.questions[targetLocation.questionIndex];
  if (!replacement || replacement.id !== questionId) return false;
  const expected = structuredClone(before);
  expected.sections[targetLocation.sectionIndex]!.questions[targetLocation.questionIndex] = replacement;
  return JSON.stringify(expected) === JSON.stringify(after);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
    ? value
    : null;
}

/**
 * Postgres stores jsonb object keys sorted by length then bytewise, so a
 * snapshot read back never keeps the key order the job was enqueued with.
 * Comparing raw JSON.stringify output would reject the worker's own write.
 */
function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalJson(left)) === JSON.stringify(canonicalJson(right));
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(source).sort().map((key) => [key, canonicalJson(source[key])]));
}

function permanent(code: string): UnrecoverableError {
  return new UnrecoverableError(`interactive_ai_error:${code}`);
}
