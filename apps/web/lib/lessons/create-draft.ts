import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCreateLessonInput, educationLevelForGrade, parseSampleFormInputConfig, type SampleFormInputConfig } from "@soanday/domain";
import { createCustomPlanFromForm, parseLessonPlanV1, type LessonPlanCustomV1, type LessonPlanV1 } from "@soanday/ai-contracts";
import { loadReadyLessonForm } from "../lesson-forms/lesson-form-service.js";

/** Thrown when the input body fails `parseCreateLessonInput`. Route handlers map this to 400. */
export class InvalidLessonInputError extends Error {
  constructor(public readonly issues: unknown) {
    super("Invalid create-lesson input");
    this.name = "InvalidLessonInputError";
  }
}

/** Thrown when a sample-form draft names a form the caller cannot use (missing, not ready, not theirs). Route handlers map this to 409. */
export class SampleFormUnavailableError extends Error {
  constructor() {
    super("Sample form is not available");
    this.name = "SampleFormUnavailableError";
  }
}

/** Thrown when the caller has no organization membership. Route handlers map this to 403. */
export class NoOrganizationError extends Error {
  constructor() {
    super("Caller has no organization membership");
    this.name = "NoOrganizationError";
  }
}

export interface CreateLessonDraftResult {
  id: string;
  templateContentApplied: boolean;
}

/**
 * Core create-draft logic, injectable-client (same pattern as
 * ensureUserWorkspaceWith) so integration tests can call it directly with a
 * real anon client bound to a signed-in seeded teacher, and so
 * `POST /api/lesson-plans` stays a thin adapter around it.
 *
 * Security-sensitive by design:
 * - `organization_id` is resolved server-side from `organization_members`
 *   for `userId` — any client-supplied org id in `input` is ignored (there
 *   is none in `CreateLessonInput` to begin with).
 * - `education_level_code` is derived from `gradeId` via
 *   `educationLevelForGrade` — a client-supplied `educationLevelCode` on
 *   the input is validated for early UI feedback only and never persisted.
 */
export async function createLessonDraft(
  db: SupabaseClient,
  userId: string,
  input: unknown,
): Promise<CreateLessonDraftResult> {
  const parsed = parseCreateLessonInput(input);
  if (!parsed.ok) {
    throw new InvalidLessonInputError(parsed.errors);
  }

  const { data: membership, error: membershipError } = await db
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) {
    throw new NoOrganizationError();
  }

  const educationLevelCode = educationLevelForGrade(parsed.value.gradeId);

  let sampleForm: SampleFormInputConfig | null;
  try {
    sampleForm = parseSampleFormInputConfig(parsed.value.inputConfig);
  } catch {
    throw new InvalidLessonInputError([{ path: ["inputConfig", "sampleFormId"], message: "invalid sample form selection" }]);
  }
  if (sampleForm) {
    const content = await buildSampleFormDraftContent(db, userId, sampleForm, {
      title: parsed.value.title,
      gradeId: parsed.value.gradeId,
      subjectId: parsed.value.subjectId,
      durationMinutes: parsed.value.durationMinutes,
      educationLevelCode,
    });
    const { data: row, error: insertError } = await db
      .from("lesson_plans")
      .insert({
        organization_id: membership.organization_id,
        owner_user_id: userId,
        title: parsed.value.title,
        grade_id: parsed.value.gradeId,
        subject_id: parsed.value.subjectId,
        education_level_code: educationLevelCode,
        duration_minutes: parsed.value.durationMinutes,
        status: "draft",
        input_config: parsed.value.inputConfig ?? {},
        working_content: content,
        working_schema_version: content.schemaVersion,
        working_revision: 0,
      })
      .select("id")
      .single();
    if (insertError) throw insertError;
    // Manual fill goes straight to the editor; AI fill goes through generation.
    return { id: row.id as string, templateContentApplied: sampleForm.fill === "manual" };
  }

  const templateId = typeof parsed.value.inputConfig?.templateId === "string" ? parsed.value.inputConfig.templateId : undefined;
  let templateRevisionId: string | null = null;
  let templateContent: LessonPlanV1 | null = null;
  if (templateId) {
    const { data: template, error: templateError } = await db
      .from("lesson_templates")
      .select("content, grade_id, subject_id, duration_minutes, status, visibility, current_published_revision_id")
      .eq("id", templateId)
      .maybeSingle();
    if (templateError) throw templateError;
    const matchesDraft = template &&
      template.grade_id === parsed.value.gradeId &&
      template.subject_id === parsed.value.subjectId &&
      template.duration_minutes === parsed.value.durationMinutes;
    if (matchesDraft && template.content) {
      const parsedTemplate = parseLessonPlanV1(template.content);
      if (parsedTemplate.ok) {
        // This second gate protects existing rows written before template
        // validation was hardened.  Do not trust schema validity alone: the
        // snapshot must still describe the server-owned template selection.
        const { data: subject, error: subjectError } = await db
          .from("subjects")
          .select("name_vi")
          .eq("id", template.subject_id)
          .maybeSingle();
        if (subjectError) throw subjectError;
        const metadata = parsedTemplate.value.metadata;
        const contentMatchesTemplate =
          subject?.name_vi === metadata.subject &&
          metadata.grade === template.grade_id &&
          metadata.durationMinutes === template.duration_minutes &&
          (metadata.educationLevel === undefined || metadata.educationLevel === educationLevelCode);
        if (contentMatchesTemplate) {
          templateContent = parsedTemplate.value;
          if (
            template.status === "PUBLISHED" &&
            template.visibility === "PUBLIC" &&
            typeof template.current_published_revision_id === "string"
          ) {
            templateRevisionId = template.current_published_revision_id;
          }
        }
      }
    }
  }

  const { data: row, error: insertError } = await db
    .from("lesson_plans")
    .insert({
      organization_id: membership.organization_id,
      owner_user_id: userId,
      title: parsed.value.title,
      grade_id: parsed.value.gradeId,
      subject_id: parsed.value.subjectId,
      education_level_code: educationLevelCode,
      duration_minutes: parsed.value.durationMinutes,
      status: "draft",
      input_config: parsed.value.inputConfig ?? {},
      working_content: templateContent,
      working_schema_version: templateContent ? "lesson-plan-v1" : null,
      working_revision: 0,
      origin_type: templateRevisionId ? "LESSON_TEMPLATE" : null,
      origin_template_id: templateRevisionId ? templateId : null,
      origin_template_revision_id: templateRevisionId,
    })
    .select("id")
    .single();
  if (insertError) throw insertError;

  return { id: row.id as string, templateContentApplied: templateContent !== null };
}

/**
 * The blank `lesson-plan-custom-v1` for a sample-form draft: the saved form's
 * tree (read through the caller's RLS client, so only their own ready form
 * can be used) with the info lines prefilled from the lesson and the
 * teacher's profile.
 */
async function buildSampleFormDraftContent(
  db: SupabaseClient,
  userId: string,
  sampleForm: SampleFormInputConfig,
  lesson: { title: string; gradeId: number; subjectId: string; durationMinutes: number; educationLevelCode: ReturnType<typeof educationLevelForGrade> },
): Promise<LessonPlanCustomV1> {
  const form = await loadReadyLessonForm(db, userId, sampleForm.sampleFormId);
  if (!form) throw new SampleFormUnavailableError();

  const [{ data: subject, error: subjectError }, { data: grade }, { data: profile }] = await Promise.all([
    db.from("subjects").select("name_vi").eq("id", lesson.subjectId).maybeSingle(),
    db.from("grades").select("name_vi").eq("id", lesson.gradeId).maybeSingle(),
    db.from("teacher_profiles").select("full_name, school").eq("user_id", userId).maybeSingle(),
  ]);
  if (subjectError) throw subjectError;
  if (!subject?.name_vi) throw new InvalidLessonInputError([{ path: ["subjectId"], message: "unknown subject" }]);

  return createCustomPlanFromForm({
    form,
    formId: sampleForm.sampleFormId,
    // "Sửa giáo án" giữ nguyên nội dung file tải lên; "Dùng giáo án này làm khung
    // mẫu" chỉ lấy cấu trúc, các ô để trống cho bài mới.
    keepValues: sampleForm.content !== "blank",
    metadata: {
      title: lesson.title,
      grade: lesson.gradeId,
      subject: subject.name_vi as string,
      durationMinutes: lesson.durationMinutes,
      educationLevel: lesson.educationLevelCode,
    },
    gradeLabel: typeof grade?.name_vi === "string" ? grade.name_vi : undefined,
    bindings: {
      teacher: typeof profile?.full_name === "string" ? profile.full_name : null,
      school: typeof profile?.school === "string" ? profile.school : null,
    },
  });
}
