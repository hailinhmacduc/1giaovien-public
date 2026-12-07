import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createContributionFromLesson } from "../lib/lesson-templates/contribution-service.js";
import { createTemplateRevision, moderateTemplateRevision } from "../lib/lesson-templates/moderation-service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const fixturePlan = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"));

async function makeTeacher(email: string) {
  const { data: created, error: userError } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (userError) throw userError;
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: `Moderation ${email}` }).select("id").single();
  if (orgError) throw orgError;
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: org.id, user_id: created.user!.id, role: "owner" });
  if (memberError) throw memberError;
  return { userId: created.user!.id, organizationId: org.id };
}

const metadata = {
  educationLevel: "PRIMARY" as const,
  grade: 3,
  subjectId: "11111111-1111-1111-1111-111111111111",
  title: "Mẫu moderation",
  topic: "Phép cộng",
  durationMinutes: 90,
  curriculumVersion: null,
  textbookSeries: null,
};
describe("lesson template moderation lifecycle", () => {
  it("publishes the first revision and keeps the old pointer public while a new revision is pending", async () => {
    const teacher = await makeTeacher(`lesson_template_moderation_${Date.now()}@t.test`);
    const { data: lesson, error: lessonError } = await admin.from("lesson_plans").insert({
      organization_id: teacher.organizationId,
      owner_user_id: teacher.userId,
      title: "Nguồn moderation",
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
    const { data: moderator, error: moderatorError } = await admin.auth.admin.createUser({ email: `lesson_template_reviewer_${Date.now()}@t.test`, password: "Passw0rd!", email_confirm: true });
    if (moderatorError) throw moderatorError;
    const { error: roleError } = await admin.from("platform_user_roles").insert({ user_id: moderator.user!.id, role: "content_reviewer" });
    if (roleError) throw roleError;

    await admin.from("lesson_template_revisions").update({ status: "PENDING_REVIEW", ai_precheck: { decision: "PASS", flags: [] } }).eq("id", created.revisionId);
    await admin.from("lesson_templates").update({ status: "PENDING_REVIEW", visibility: "PRIVATE" }).eq("id", created.templateId);
    const first = await moderateTemplateRevision(admin, moderator.user!.id, created.revisionId, "APPROVE", "Đạt");
    expect(first.status).toBe("PUBLISHED");
    const { data: published } = await admin.from("lesson_templates").select("status, visibility, current_published_revision_id").eq("id", created.templateId).single();
    expect(published).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", current_published_revision_id: created.revisionId });

    const second = await createTemplateRevision(admin, teacher.userId, created.templateId, { structuredContent: fixturePlan, sourceSnapshot: { source: "revision-2" } });
    await admin.from("lesson_template_revisions").update({ status: "PENDING_REVIEW", ai_precheck: { decision: "FLAG", flags: [{ code: "needs_review", severity: "LOW", message: "Kiểm tra thêm" }] } }).eq("id", second.revisionId);
    const { data: whilePending } = await admin.from("lesson_templates").select("status, visibility, current_published_revision_id").eq("id", created.templateId).single();
    expect(whilePending).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", current_published_revision_id: created.revisionId });
    const requested = await moderateTemplateRevision(admin, moderator.user!.id, second.revisionId, "NEEDS_CHANGES", "Bổ sung minh chứng");
    expect(requested.status).toBe("PUBLISHED");
    const { data: afterChanges } = await admin.from("lesson_templates").select("current_published_revision_id").eq("id", created.templateId).single();
    expect(afterChanges?.current_published_revision_id).toBe(created.revisionId);

    await admin.from("template_moderation_events").delete().eq("template_id", created.templateId);
    await admin.from("lesson_templates").delete().eq("id", created.templateId);
    await admin.from("lesson_plans").delete().eq("id", lesson.id);
    await admin.from("platform_user_roles").delete().eq("user_id", moderator.user!.id);
  });
});
