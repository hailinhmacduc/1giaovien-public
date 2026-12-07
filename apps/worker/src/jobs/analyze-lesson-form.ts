import { UnrecoverableError } from "bullmq";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildFormReviewInput,
  buildFormSuggestionInput,
  buildLessonFormAnalysisInput,
  FORM_REVIEW_JSON_SCHEMA,
  FORM_SUGGESTION_JSON_SCHEMA,
  InvalidModelOutputError,
  parseFormReview,
  parseFormSuggestion,
  parseLessonPlanCustomV1,
  type FormReview,
  type FormSuggestion,
  LESSON_FORM_DRAFT_JSON_SCHEMA,
  materializeLessonFormDraft,
  type AIGateway,
  type LessonFormV1,
} from "@soanday/ai-contracts";
import type { LessonFormAnalyzeJob, LessonFormAssistJob } from "@soanday/domain";
import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import { buildFallbackFormDraft, detectSampleLessonInfo, extractSampleFormOutline, SampleFormOutlineError } from "../materials/sample-form-outline.js";

const BUCKET = "materials";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface LessonFormAnalysisResult {
  formId: string;
  status: "ready" | "failed";
  analysisMode?: "ai" | "fallback";
  errorCode?: string;
}

export interface LessonFormAnalysisOptions {
  /** BullMQ attempt metadata: on the last attempt a provider outage falls back instead of failing. */
  attemptsMade?: number;
  maxAttempts?: number;
  download?: (path: string) => Promise<Buffer>;
}

interface LessonFormRow {
  id: string;
  organization_id: string;
  owner_user_id: string;
  status: string;
  source_file_name: string;
  source_mime_type: string;
  source_storage_path: string;
  deleted_at: string | null;
}

/**
 * Analyzes one uploaded sample giáo án into its `lesson_forms` row:
 * outline extraction → analyzer model (one repair) → deterministic fallback.
 *
 * Idempotent per row: a row that is already `ready`/`failed` is returned as is,
 * and every terminal write is guarded by `status = 'analyzing'`, so a BullMQ
 * retry after a crash never overwrites a result.
 */
export async function runLessonFormAnalysis(
  db: SupabaseClient,
  gateway: AIGateway,
  job: LessonFormAnalyzeJob,
  options: LessonFormAnalysisOptions = {},
): Promise<LessonFormAnalysisResult> {
  const formId = typeof job.context.formId === "string" && UUID.test(job.context.formId) ? job.context.formId : null;
  if (!formId) throw permanent("invalid_interactive_ai_job");

  const { data, error } = await db
    .from("lesson_forms")
    .select("id, organization_id, owner_user_id, status, source_file_name, source_mime_type, source_storage_path, deleted_at")
    .eq("id", formId)
    .maybeSingle();
  if (error) throw error;
  const row = data as LessonFormRow | null;
  if (!row || row.owner_user_id !== job.userId || row.organization_id !== job.organizationId) throw permanent("not_found");
  if (row.status !== "analyzing" || row.deleted_at) {
    return { formId, status: row.status === "ready" ? "ready" : "failed" };
  }

  let buffer: Buffer;
  try {
    buffer = options.download
      ? await options.download(row.source_storage_path)
      : await downloadSource(db, row.source_storage_path);
  } catch (downloadError) {
    console.error(`[worker] lesson form ${formId}: source download failed`, downloadError);
    throw downloadError;
  }

  let outline: string;
  let entries: Awaited<ReturnType<typeof extractSampleFormOutline>>["entries"];
  try {
    ({ outline, entries } = await extractSampleFormOutline(buffer, row.source_mime_type));
  } catch (outlineError) {
    const code = outlineError instanceof SampleFormOutlineError ? outlineError.code : "unsupported_file";
    await markFailed(db, formId, code);
    return { formId, status: "failed", errorCode: code };
  }

  const provider = process.env.AI_PROVIDER ?? "fake";
  const usage = (success: boolean) => logAiUsage(db, {
    organizationId: job.organizationId,
    userId: job.userId,
    provider,
    alias: "planner",
    success,
    usage: gatewayUsage(gateway),
  });
  const fileName = row.source_file_name;
  const detected = detectSampleLessonInfo(outline);
  const isLastAttempt = (options.attemptsMade ?? 0) + 1 >= (options.maxAttempts ?? 1);

  let form: LessonFormV1 | null = null;
  let repairErrors: string[] | null = null;
  for (let attempt = 0; attempt < 2 && !form; attempt += 1) {
    const input = {
      ...buildLessonFormAnalysisInput({ fileName, outline }),
      ...(repairErrors ? { repair: { errors: repairErrors.slice(0, 20), note: "Lần trước JSON chưa dựng được form hợp lệ. Hãy trả lại đúng schema." } } : {}),
    };
    let raw: unknown;
    try {
      raw = await gateway.generateStructured<unknown>("planner", input, LESSON_FORM_DRAFT_JSON_SCHEMA);
      await usage(true);
    } catch (modelError) {
      await usage(false);
      if (modelError instanceof InvalidModelOutputError) {
        repairErrors = ["model_output_not_json"];
        continue;
      }
      // Provider outage/timeouts: let BullMQ retry, but never strand the
      // teacher on the final attempt — a deterministic form is better than none.
      if (!isLastAttempt) throw modelError;
      console.error(`[worker] lesson form ${formId}: analyzer unavailable on last attempt, using fallback`, modelError);
      break;
    }
    const materialized = materializeLessonFormDraft(raw, { fallbackName: stripExtension(fileName), detected, document: entries });
    if (materialized.ok) form = materialized.value;
    else repairErrors = materialized.errors;
  }

  let analysisMode: "ai" | "fallback" = "ai";
  if (!form) {
    const fallback = materializeLessonFormDraft(buildFallbackFormDraft(entries, fileName), { fallbackName: stripExtension(fileName), detected, document: entries });
    if (!fallback.ok) {
      await markFailed(db, formId, "empty_document");
      return { formId, status: "failed", errorCode: "empty_document" };
    }
    form = fallback.value;
    analysisMode = "fallback";
  }

  const { data: updated, error: updateError } = await db
    .from("lesson_forms")
    .update({
      status: "ready",
      structure: form,
      name: form.name,
      analysis_mode: analysisMode,
      error_code: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", formId)
    .eq("status", "analyzing")
    .select("id")
    .maybeSingle();
  if (updateError) throw updateError;
  if (!updated) return { formId, status: "failed", errorCode: "not_found" };
  return { formId, status: "ready", analysisMode };
}

export type LessonFormAssistResult =
  | { action: "suggest"; suggestion: FormSuggestion }
  | { action: "review"; review: FormReview };

/**
 * Editor assistant for a custom-form lesson. Works on the plan snapshot the
 * web route validated and froze into the job (the teacher's latest, possibly
 * unsaved, edits) and only returns a result — the teacher decides what to keep.
 */
export async function runLessonFormAssist(
  db: SupabaseClient,
  gateway: AIGateway,
  job: LessonFormAssistJob,
): Promise<LessonFormAssistResult> {
  const plan = parseLessonPlanCustomV1(job.context.plan);
  const action = job.context.action;
  if (!plan.ok || (action !== "suggest" && action !== "review")) throw permanent("invalid_interactive_ai_job");
  const alias = action === "suggest" ? "writer" : "planner";
  const usage = (success: boolean) => logAiUsage(db, {
    organizationId: job.organizationId,
    userId: job.userId,
    provider: process.env.AI_PROVIDER ?? "fake",
    alias,
    success,
    usage: gatewayUsage(gateway),
  });

  if (action === "suggest") {
    const nodeId = typeof job.context.nodeId === "string" ? job.context.nodeId : "";
    const instruction = typeof job.context.instruction === "string" ? job.context.instruction : null;
    const input = buildFormSuggestionInput({ plan: plan.value, nodeId, instruction });
    if (!input) throw permanent("not_found");
    let raw: unknown;
    try {
      raw = await gateway.generateStructured<unknown>("writer", input, FORM_SUGGESTION_JSON_SCHEMA);
      await usage(true);
    } catch (error) {
      await usage(false);
      if (error instanceof InvalidModelOutputError) throw permanent("invalid_ai_output");
      throw error;
    }
    const suggestion = parseFormSuggestion(plan.value, nodeId, raw);
    if (!suggestion) throw permanent("invalid_ai_output");
    return { action, suggestion };
  }

  let raw: unknown;
  try {
    raw = await gateway.generateStructured<unknown>("planner", buildFormReviewInput(plan.value), FORM_REVIEW_JSON_SCHEMA);
    await usage(true);
  } catch (error) {
    await usage(false);
    if (error instanceof InvalidModelOutputError) throw permanent("invalid_ai_output");
    throw error;
  }
  return { action, review: parseFormReview(plan.value, raw) };
}

async function downloadSource(db: SupabaseClient, path: string): Promise<Buffer> {
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw error ?? new Error("lesson_form_source_missing");
  return Buffer.from(await data.arrayBuffer());
}

async function markFailed(db: SupabaseClient, formId: string, code: string): Promise<void> {
  const { error } = await db
    .from("lesson_forms")
    .update({ status: "failed", error_code: code, updated_at: new Date().toISOString() })
    .eq("id", formId)
    .eq("status", "analyzing");
  if (error) throw error;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.(docx|pdf)$/iu, "");
}

function permanent(code: string): UnrecoverableError {
  return new UnrecoverableError(`interactive_ai_error:${code}`);
}
