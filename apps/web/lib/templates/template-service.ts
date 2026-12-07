import type { SupabaseClient } from "@supabase/supabase-js";
import type { TemplateInput } from "./template-input.js";

export class NoTemplateOrganizationError extends Error {
  constructor() {
    super("Caller has no organization membership");
    this.name = "NoTemplateOrganizationError";
  }
}

/** A caller can read a same-org row but fail its owner-preserving RLS update check. */
export class TemplateAuthorizationError extends Error {
  constructor() {
    super("Template update is not authorized");
    this.name = "TemplateAuthorizationError";
  }
}

/** Content metadata must describe the catalog subject selected for its template. */
export class TemplateContentMismatchError extends Error {
  constructor(public readonly issues: string[]) {
    super("Template content does not match its metadata");
    this.name = "TemplateContentMismatchError";
  }
}

function isPermissionError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (
    ("code" in error && error.code === "42501") ||
    ("message" in error && typeof error.message === "string" && /row-level security|permission denied/i.test(error.message))
  );
}

async function assertContentMatchesSubject(db: SupabaseClient, input: TemplateInput): Promise<void> {
  if (!input.content) return;
  const { data: subject, error } = await db
    .from("subjects")
    .select("name_vi")
    .eq("id", input.subjectId)
    .maybeSingle();
  if (error) throw error;
  if (!subject || subject.name_vi !== input.content.metadata.subject) {
    throw new TemplateContentMismatchError(["content: metadata.subject must match subjectId"]);
  }
}

export async function createTemplate(
  db: SupabaseClient,
  userId: string,
  input: TemplateInput,
): Promise<{ id: string }> {
  await assertContentMatchesSubject(db, input);
  const { data: membership, error: membershipError } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) throw new NoTemplateOrganizationError();

  const { data: row, error } = await db
    .from("lesson_templates")
    .insert({
      organization_id: membership.organization_id,
      owner_user_id: userId,
      name: input.name,
      description: input.description,
      grade_id: input.gradeId,
      subject_id: input.subjectId,
      education_level_code: input.educationLevelCode,
      duration_minutes: input.durationMinutes,
      input_config: input.inputConfig,
      content: input.content,
    })
    .select("id")
    .single();
  if (error) throw error;
  return { id: row.id as string };
}

export async function listTemplates(db: SupabaseClient) {
  const { data, error } = await db
    .from("lesson_templates")
    .select("id, name, description, grade_id, subject_id, education_level_code, duration_minutes, input_config, content, created_at, updated_at")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function getTemplate(db: SupabaseClient, templateId: string) {
  const { data, error } = await db
    .from("lesson_templates")
    .select("id, name, description, grade_id, subject_id, education_level_code, duration_minutes, input_config, content, created_at, updated_at")
    .eq("id", templateId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Updates only teacher-editable fields after an RLS-scoped read of the row. */
export async function updateTemplate(
  db: SupabaseClient,
  templateId: string,
  input: TemplateInput,
): Promise<{ id: string } | null> {
  const existing = await getTemplate(db, templateId);
  if (!existing) return null;
  await assertContentMatchesSubject(db, input);

  const { data: row, error } = await db
    .from("lesson_templates")
    .update({
      name: input.name,
      description: input.description,
      grade_id: input.gradeId,
      subject_id: input.subjectId,
      education_level_code: input.educationLevelCode,
      duration_minutes: input.durationMinutes,
      input_config: input.inputConfig,
      content: input.content,
    })
    .eq("id", templateId)
    .select("id")
    .maybeSingle();
  if (error) {
    if (isPermissionError(error)) throw new TemplateAuthorizationError();
    throw error;
  }
  if (!row) throw new TemplateAuthorizationError();
  return row ? { id: row.id as string } : null;
}

export async function deleteTemplate(db: SupabaseClient, templateId: string): Promise<boolean> {
  const { data, error } = await db.from("lesson_templates").delete().eq("id", templateId).select("id");
  if (error) throw error;
  return Boolean(data && data.length > 0);
}
