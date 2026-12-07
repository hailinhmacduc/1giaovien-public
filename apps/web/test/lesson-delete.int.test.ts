import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { softDeleteLesson } from "../lib/lessons/delete-lesson.js";
import { resolveArtifactDownload } from "../lib/artifacts/resolve-download.js";
import { resolveDerivativeDownload } from "../lib/derivatives/derivative-download.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const organizationIds: string[] = [];
const userIds: string[] = [];

async function makeTeacher(label: string) {
  const email = `lesson_delete_${label}_${Date.now()}_${crypto.randomUUID()}@t.test`;
  const password = "Passw0rd!";
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user!.id;
  userIds.push(userId);

  const organization = await admin.from("organizations").insert({ name: `Lesson delete ${label}` }).select("id").single();
  if (organization.error) throw organization.error;
  const organizationId = organization.data.id as string;
  organizationIds.push(organizationId);

  const membership = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
  if (membership.error) throw membership.error;

  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { client, organizationId, userId };
}

async function seedLesson(teacher: Awaited<ReturnType<typeof makeTeacher>>, title: string) {
  const lesson = await admin.from("lesson_plans").insert({
    organization_id: teacher.organizationId,
    owner_user_id: teacher.userId,
    title,
    grade_id: 3,
    subject_id: SUBJECT_ID,
    education_level_code: "primary",
    duration_minutes: 45,
    status: "ready",
  }).select("id").single();
  if (lesson.error) throw lesson.error;

  const version = await admin.from("lesson_plan_versions").insert({
    lesson_plan_id: lesson.data.id,
    version_number: 1,
    content: { title },
    source_snapshot: {},
  }).select("id").single();
  if (version.error) throw version.error;
  return { lessonId: lesson.data.id as string, versionId: version.data.id as string };
}

afterAll(async () => {
  if (organizationIds.length > 0) {
    const deleted = await admin.from("organizations").delete().in("id", organizationIds);
    if (deleted.error) throw deleted.error;
  }
  for (const userId of userIds) {
    const deleted = await admin.auth.admin.deleteUser(userId);
    if (deleted.error) throw deleted.error;
  }
});

describe("softDeleteLesson", () => {
  it("soft-deletes only the RLS-visible active lesson and revokes child downloads", async () => {
    const owner = await makeTeacher("owner");
    const other = await makeTeacher("other");
    const deletedLesson = await seedLesson(owner, "Giáo án xóa mềm");
    const activeSibling = await seedLesson(owner, "Giáo án còn hoạt động");

    const artifact = await admin.from("artifacts").insert({
      organization_id: owner.organizationId,
      lesson_plan_version_id: deletedLesson.versionId,
      type: "docx",
      status: "ready",
      storage_path: `${owner.organizationId}/${deletedLesson.versionId}/lesson.docx`,
    }).select("id").single();
    if (artifact.error) throw artifact.error;

    const derivative = await admin.from("derivative_outputs").insert({
      organization_id: owner.organizationId,
      lesson_plan_version_id: deletedLesson.versionId,
      created_by_user_id: owner.userId,
      kind: "slide",
      status: "ready",
      config: {},
      config_hash: crypto.randomUUID(),
      content: { slides: [] },
      storage_path: `${owner.organizationId}/${deletedLesson.versionId}/deck.pptx`,
    }).select("id").single();
    if (derivative.error) throw derivative.error;

    await expect(softDeleteLesson(other.client, admin, deletedLesson.lessonId)).resolves.toEqual({ status: "not_found" });
    await expect(softDeleteLesson(owner.client, admin, deletedLesson.lessonId)).resolves.toEqual({ status: "deleted" });
    await expect(softDeleteLesson(owner.client, admin, deletedLesson.lessonId)).resolves.toEqual({ status: "not_found" });

    await expect(resolveArtifactDownload(owner.client, admin, artifact.data.id)).resolves.toEqual({ status: "not_found" });
    await expect(resolveDerivativeDownload(owner.client, admin, derivative.data.id)).resolves.toEqual({ status: "not_found" });

    const sibling = await owner.client.from("lesson_plans").select("id").eq("id", activeSibling.lessonId);
    expect(sibling.error).toBeNull();
    expect(sibling.data).toEqual([{ id: activeSibling.lessonId }]);
  });
});
