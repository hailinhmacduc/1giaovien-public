import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { LessonTemplateUseResult } from "@soanday/domain";

const useRequestSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(200),
}).strict();

const reportRequestSchema = z.object({
  reason: z.enum(["copyright", "privacy", "quality", "incorrect_metadata", "other"]),
  details: z.string().trim().max(4000).default(""),
}).strict();

export type ReportReason = z.infer<typeof reportRequestSchema>["reason"];

export class LessonTemplateUseInputError extends Error {
  constructor(readonly issues: string[]) {
    super("invalid_input");
    this.name = "LessonTemplateUseInputError";
  }
}

export class LessonTemplateUseServiceError extends Error {
  constructor(readonly code: "not_found" | "revision_not_ready" | "auth_required" | "database_error" | "duplicate_report", options?: ErrorOptions) {
    super(code, options);
    this.name = "LessonTemplateUseServiceError";
  }
}

export function parseUseRequest(input: unknown): { idempotencyKey: string } {
  const parsed = useRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new LessonTemplateUseInputError(parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`));
  }
  return parsed.data;
}

export function parseReportRequest(input: unknown): { reason: ReportReason; details: string } {
  const parsed = reportRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new LessonTemplateUseInputError(parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`));
  }
  return parsed.data;
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("message" in error && typeof error.message === "string") return error.message;
  return "";
}

function mapRpcError(error: unknown): LessonTemplateUseServiceError {
  const code = errorCode(error);
  if (/not_found|organization_required/i.test(code)) return new LessonTemplateUseServiceError("not_found", { cause: error });
  // auth_required means the RPC ran without a caller JWT; surfacing it as "not ready"
  // once hid a total outage of Dung mau behind a content-looking message.
  if (/auth_required/i.test(code)) return new LessonTemplateUseServiceError("auth_required", { cause: error });
  if (/revision_not_ready|invalid_use_request/i.test(code)) return new LessonTemplateUseServiceError("revision_not_ready", { cause: error });
  return new LessonTemplateUseServiceError("database_error", { cause: error });
}

/** Server-side adapter around the security-definer clone RPC. */
export async function useLessonTemplate(
  db: SupabaseClient,
  _userId: string,
  templateId: string,
  idempotencyKey: string,
): Promise<LessonTemplateUseResult> {
  const { data, error } = await db.rpc("use_lesson_template", {
    p_template_id: templateId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw mapRpcError(error);
  const row = (Array.isArray(data) ? data[0] : data) as {
    lesson_plan_id?: unknown;
    template_id?: unknown;
    revision_id?: unknown;
    replayed?: unknown;
  } | null | undefined;
  if (!row || typeof row.lesson_plan_id !== "string" || typeof row.template_id !== "string" || typeof row.revision_id !== "string") {
    throw new LessonTemplateUseServiceError("database_error");
  }
  return {
    clonedLessonPlanId: row.lesson_plan_id,
    templateId: row.template_id,
    revisionId: row.revision_id,
    replayed: row.replayed === true,
    provenance: {
      origin_type: "LESSON_TEMPLATE",
      origin_template_id: row.template_id,
      origin_template_revision_id: row.revision_id,
      origin_revision_id: row.revision_id,
    },
  };
}

export async function saveLessonTemplate(
  db: SupabaseClient,
  userId: string,
  templateId: string,
): Promise<{ saved: true }> {
  const { data: existing, error: readError } = await db
    .from("template_saves")
    .select("template_id")
    .eq("user_id", userId)
    .eq("template_id", templateId)
    .maybeSingle();
  if (readError) throw new LessonTemplateUseServiceError("database_error", { cause: readError });
  if (existing) return { saved: true };

  const { error } = await db.from("template_saves").insert({ user_id: userId, template_id: templateId });
  if (error && error.code !== "23505") {
    if (error.code === "23503" || /not found|row-level security|permission denied/i.test(error.message ?? "")) {
      throw new LessonTemplateUseServiceError("not_found", { cause: error });
    }
    throw new LessonTemplateUseServiceError("database_error", { cause: error });
  }
  return { saved: true };
}

export async function unsaveLessonTemplate(
  db: SupabaseClient,
  userId: string,
  templateId: string,
): Promise<{ saved: false }> {
  const { error } = await db
    .from("template_saves")
    .delete()
    .eq("user_id", userId)
    .eq("template_id", templateId)
    .select("template_id");
  if (error) throw new LessonTemplateUseServiceError("database_error", { cause: error });
  return { saved: false };
}

export async function reportLessonTemplate(
  db: SupabaseClient,
  userId: string,
  templateId: string,
  input: { reason: ReportReason; details: string },
): Promise<{ reported: true }> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const duplicate = await db
    .from("template_reports")
    .select("id")
    .eq("template_id", templateId)
    .eq("reporter_id", userId)
    .gte("created_at", since)
    .limit(1)
    .maybeSingle();
  if (duplicate.error) throw new LessonTemplateUseServiceError("database_error", { cause: duplicate.error });
  if (duplicate.data) throw new LessonTemplateUseServiceError("duplicate_report");

  const { error } = await db.from("template_reports").insert({
    template_id: templateId,
    reporter_id: userId,
    reason: input.reason,
    details: input.details,
  });
  if (error) {
    if (error.code === "23503" || /not found|row-level security|permission denied/i.test(error.message ?? "")) {
      throw new LessonTemplateUseServiceError("not_found", { cause: error });
    }
    throw new LessonTemplateUseServiceError("database_error", { cause: error });
  }
  return { reported: true };
}

/** Template ids the teacher has bookmarked, so the library can restore its saved state. */
export async function listSavedLessonTemplateIds(db: SupabaseClient, userId: string): Promise<string[]> {
  const { data, error } = await db
    .from("template_saves")
    .select("template_id")
    .eq("user_id", userId)
    .limit(1000);
  if (error) throw new LessonTemplateUseServiceError("database_error", { cause: error });
  return (data ?? []).map((row) => String(row.template_id));
}
