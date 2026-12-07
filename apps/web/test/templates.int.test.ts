import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createTemplate, deleteTemplate, getTemplate, listTemplates, TemplateAuthorizationError, updateTemplate } from "../lib/templates/template-service.js";
import { createLessonDraft } from "../lib/lessons/create-draft.js";

const fixturePlan = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"));

const input = {
  name: "Mẫu cộng lớp 1",
  description: "",
  gradeId: 3,
  subjectId: "11111111-1111-1111-1111-111111111111",
  educationLevelCode: "primary" as const,
  durationMinutes: 90,
  inputConfig: { topicMode: "free_topic", topic: "Phép cộng" },
  content: fixturePlan,
};

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

async function makeTeacher(email: string) {
  const { data: user, error: userError } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (userError) throw userError;
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: email }).select("id").single();
  if (orgError) throw orgError;
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: org!.id, user_id: user.user!.id, role: "owner" });
  if (memberError) throw memberError;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signInError) throw signInError;
  return { client, userId: user.user!.id, organizationId: org!.id as string };
}

async function makeMember(email: string, organizationId: string) {
  const { data: user, error: userError } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (userError) throw userError;
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: user.user!.id, role: "teacher" });
  if (memberError) throw memberError;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signInError) throw signInError;
  return { client, userId: user.user!.id };
}

describe("template service", () => {
  it("lets a teacher create, list, update, apply, and delete only their organization template", async () => {
    const teacher = await makeTeacher(`template_service_${Date.now()}@t.test`);
    const other = await makeTeacher(`template_other_${Date.now()}@t.test`);
    const colleague = await makeMember(`template_member_${Date.now()}@t.test`, teacher.organizationId);
    const result = await createTemplate(teacher.client, teacher.userId, input);

    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await listTemplates(teacher.client)).map((row) => row.id)).toContain(result.id);
    await expect(updateTemplate(teacher.client, result.id, { ...input, name: "Mẫu cộng đã sửa" })).resolves.toEqual({ id: result.id });
    await expect(getTemplate(teacher.client, result.id)).resolves.toMatchObject({ id: result.id, name: "Mẫu cộng đã sửa", input_config: input.inputConfig });
    await expect(getTemplate(other.client, result.id)).resolves.toBeNull();
    await expect(updateTemplate(colleague.client, result.id, input)).rejects.toBeInstanceOf(TemplateAuthorizationError);
    const draft = await createLessonDraft(teacher.client, teacher.userId, {
      title: "Bài áp dụng mẫu",
      gradeId: 3,
      subjectId: input.subjectId,
      durationMinutes: 90,
      inputConfig: { templateId: result.id },
    });
    const { data: applied } = await teacher.client.from("lesson_plans").select("working_content, input_config").eq("id", draft.id).single();
    expect(applied?.working_content).toMatchObject({ metadata: { title: fixturePlan.metadata.title } });
    expect(applied?.input_config).toMatchObject({ templateId: result.id });
    expect(draft.templateContentApplied).toBe(true);
    const mismatchedDraft = await createLessonDraft(teacher.client, teacher.userId, {
      title: "Bài không khớp cấu hình mẫu",
      gradeId: 2,
      subjectId: input.subjectId,
      durationMinutes: 90,
      inputConfig: { templateId: result.id },
    });
    const { data: mismatch } = await teacher.client.from("lesson_plans").select("working_content").eq("id", mismatchedDraft.id).single();
    expect(mismatch?.working_content).toBeNull();
    expect(mismatchedDraft.templateContentApplied).toBe(false);
    const contradictoryContent = structuredClone(fixturePlan);
    contradictoryContent.metadata.durationMinutes = 45;
    const { error: corruptTemplateError } = await admin
      .from("lesson_templates")
      .update({ content: contradictoryContent })
      .eq("id", result.id);
    expect(corruptTemplateError).toBeNull();
    const corruptedDraft = await createLessonDraft(teacher.client, teacher.userId, {
      title: "Bài không dùng nội dung mẫu mâu thuẫn",
      gradeId: 3,
      subjectId: input.subjectId,
      durationMinutes: 90,
      inputConfig: { templateId: result.id },
    });
    const { data: corrupted } = await teacher.client.from("lesson_plans").select("working_content").eq("id", corruptedDraft.id).single();
    expect(corrupted?.working_content).toBeNull();
    expect(corruptedDraft.templateContentApplied).toBe(false);
    const restoreTemplate = await admin.from("lesson_templates").update({ content: fixturePlan }).eq("id", result.id);
    if (restoreTemplate.error) throw restoreTemplate.error;

    const revision = await admin.from("lesson_template_revisions").insert({
      template_id: result.id,
      revision_no: 1,
      structured_content: fixturePlan,
      source_snapshot: { source: "legacy-test" },
      status: "PUBLISHED",
      created_by: teacher.userId,
    }).select("id").single();
    if (revision.error) throw revision.error;
    const published = await admin.from("lesson_templates").update({
      status: "PUBLISHED",
      visibility: "PUBLIC",
      current_published_revision_id: revision.data.id,
    }).eq("id", result.id);
    if (published.error) throw published.error;
    const provenanceDraft = await createLessonDraft(teacher.client, teacher.userId, {
      title: "Bài giữ provenance mẫu",
      gradeId: 3,
      subjectId: input.subjectId,
      durationMinutes: 90,
      inputConfig: { templateId: result.id },
    });
    const { data: provenance } = await teacher.client.from("lesson_plans")
      .select("origin_type, origin_template_id, origin_template_revision_id")
      .eq("id", provenanceDraft.id)
      .single();
    expect(provenance).toMatchObject({
      origin_type: "LESSON_TEMPLATE",
      origin_template_id: result.id,
      origin_template_revision_id: revision.data.id,
    });
    await expect(deleteTemplate(other.client, result.id)).resolves.toBe(false);
    await expect(deleteTemplate(teacher.client, result.id)).resolves.toBe(true);

    const { data: row, error } = await teacher.client.from("lesson_templates").select("name, organization_id").eq("id", result.id).single();
    expect(error).not.toBeNull();
    expect(row).toBeNull();
    expect(teacher.organizationId).toBeTruthy();
  });
});
