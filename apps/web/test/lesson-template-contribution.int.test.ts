import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createContributionFromLesson, createContributionUpload, submitContribution, ContributionServiceError } from "../lib/lesson-templates/contribution-service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const fixturePlan = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"));

async function makeTeacher(email: string) {
  const { data: created, error: userError } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (userError) throw userError;
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: `Contribution ${email}` }).select("id").single();
  if (orgError) throw orgError;
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: org.id, user_id: created.user!.id, role: "owner" });
  if (memberError) throw memberError;
  return { userId: created.user!.id, organizationId: org.id };
}

const metadata = {
  educationLevel: "PRIMARY" as const,
  grade: 3,
  subjectId: "11111111-1111-1111-1111-111111111111",
  title: "Mẫu giáo án tích hợp",
  topic: "Phép cộng",
  durationMinutes: 90,
  curriculumVersion: null,
  textbookSeries: null,
};
const declarations = { rightsConfirmed: true as const, privacyConfirmed: true as const, termsAccepted: true as const };

describe("lesson template contribution service", () => {
  it("freezes a valid lesson snapshot, keeps raw uploads private, and shares canonical content directly", async () => {
    const teacher = await makeTeacher(`lesson_template_contribution_${Date.now()}@t.test`);
    const { data: lesson, error: lessonError } = await admin.from("lesson_plans").insert({
      organization_id: teacher.organizationId,
      owner_user_id: teacher.userId,
      title: "Nguồn giáo án",
      grade_id: metadata.grade,
      subject_id: metadata.subjectId,
      education_level_code: "primary",
      duration_minutes: metadata.durationMinutes,
      status: "draft",
      input_config: {},
      working_content: fixturePlan,
      working_schema_version: "lesson-plan-v1",
      working_revision: 1,
    }).select("id").single();
    if (lessonError) throw lessonError;

    const created = await createContributionFromLesson(admin, teacher.userId, lesson.id, metadata);
    const { data: draft, error: draftError } = await admin.from("lesson_templates").select("status, visibility, source_type, latest_draft_revision_id").eq("id", created.templateId).single();
    if (draftError) throw draftError;
    expect(draft).toMatchObject({ status: "DRAFT", visibility: "PRIVATE", source_type: "COMMUNITY", latest_draft_revision_id: created.revisionId });
    const { data: revision, error: revisionError } = await admin.from("lesson_template_revisions").select("structured_content, source_snapshot, source_file_path, status").eq("id", created.revisionId).single();
    if (revisionError) throw revisionError;
    expect(revision).toMatchObject({ structured_content: fixturePlan, status: "DRAFT", source_file_path: null });
    expect(revision.source_snapshot).toMatchObject({ sourceType: "LESSON_PLAN", lessonPlanId: lesson.id });

    const uploaded = await createContributionUpload(admin, teacher.userId, {
      name: "Giáo án Tiếng Việt.pdf",
      type: "application/pdf",
      size: 7,
      arrayBuffer: async () => Buffer.from("pdf-data").buffer,
    }, { templateId: created.templateId });
    expect(uploaded.storagePath).toMatch(new RegExp(`^${teacher.organizationId}/lesson-template-contributions/${created.revisionId}/source\\.pdf$`));
    const { data: uploadedRevision } = await admin.from("lesson_template_revisions").select("source_file_path, source_snapshot, status").eq("id", created.revisionId).single();
    expect(uploadedRevision).toMatchObject({ source_file_path: uploaded.storagePath, status: "DRAFT", source_snapshot: { sourceType: "UPLOAD", filename: "Giáo án Tiếng Việt.pdf" } });

    await expect(submitContribution(admin, teacher.userId, created.templateId, declarations)).rejects.toMatchObject({ code: "invalid_source" } satisfies Partial<ContributionServiceError>);
    const { data: privateUpload } = await admin.from("lesson_templates").select("status, visibility").eq("id", created.templateId).single();
    expect(privateUpload).toEqual({ status: "DRAFT", visibility: "PRIVATE" });

    const canonical = await createContributionFromLesson(admin, teacher.userId, lesson.id, metadata);
    const submitted = await submitContribution(admin, teacher.userId, canonical.templateId, declarations);
    expect(submitted).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", quota: { limit: 10 } });
    const { data: published } = await admin.from("lesson_templates").select("status, visibility, current_published_revision_id").eq("id", canonical.templateId).single();
    expect(published).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", current_published_revision_id: canonical.revisionId });

    await admin.storage.from("materials").remove([uploaded.storagePath]);
    await admin.from("lesson_templates").delete().eq("id", created.templateId);
    await admin.from("lesson_templates").delete().eq("id", canonical.templateId);
    await admin.from("lesson_plans").delete().eq("id", lesson.id);
  });
});
