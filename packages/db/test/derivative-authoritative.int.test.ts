import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const userIds: string[] = [];
const organizationIds: string[] = [];

async function makeTeacher(label: string) {
  const email = `derivative_authority_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const password = "Passw0rd!";
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user!.id;
  userIds.push(userId);
  const organization = await admin.from("organizations").insert({ name: `Derivative authority ${label}` }).select("id").single();
  if (organization.error) throw organization.error;
  const organizationId = organization.data.id as string;
  organizationIds.push(organizationId);
  const member = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
  if (member.error) throw member.error;
  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { client, userId, organizationId };
}

async function seedVersion(teacher: Awaited<ReturnType<typeof makeTeacher>>) {
  const lesson = await admin.from("lesson_plans").insert({
    organization_id: teacher.organizationId,
    owner_user_id: teacher.userId,
    title: "Derivative authority lesson",
    grade_id: 1,
    subject_id: SUBJECT_ID,
    education_level_code: "primary",
    duration_minutes: 35,
    status: "ready",
    working_revision: 1,
  }).select("id").single();
  if (lesson.error) throw lesson.error;
  const version = await admin.from("lesson_plan_versions").insert({
    lesson_plan_id: lesson.data.id,
    version_number: 1,
    content: { immutable: true },
    source_snapshot: {},
  }).select("id").single();
  if (version.error) throw version.error;
  return version.data.id as string;
}

afterAll(async () => {
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("derivative authoritative writes", () => {
  it("blocks authenticated insert and arbitrary update while preserving service-role writes", async () => {
    const teacher = await makeTeacher("direct-client");
    const versionId = await seedVersion(teacher);
    const derivativeId = crypto.randomUUID();
    const insert = await teacher.client.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: teacher.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: teacher.userId,
      kind: "quiz",
      status: "ready",
      config: { sourceDocumentIds: [] },
      config_hash: "attacker-config-hash",
      content: { forged: true },
      answer_key: [{ forged: true }],
      storage_path: "attacker/forged.docx",
    });
    expect(insert.error).toBeTruthy();

    const serviceInsert = await admin.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: teacher.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: teacher.userId,
      kind: "quiz",
      status: "queued",
      config: { sourceDocumentIds: [] },
      config_hash: `service-${derivativeId}`,
    }).select("id").single();
    if (serviceInsert.error) throw serviceInsert.error;

    const update = await teacher.client.from("derivative_outputs").update({
      status: "ready",
      config: { forged: true },
      config_hash: "forged-hash",
      content: { forged: true },
      answer_key: [{ forged: true }],
      storage_path: "attacker/forged.docx",
    }).eq("id", derivativeId);
    expect(update.error).toBeTruthy();

    const stored = await admin.from("derivative_outputs").select("status, config, config_hash, content, answer_key, storage_path").eq("id", derivativeId).single();
    if (stored.error) throw stored.error;
    expect(stored.data).toMatchObject({
      status: "queued",
      config: { sourceDocumentIds: [] },
      config_hash: `service-${derivativeId}`,
      content: null,
      answer_key: null,
      storage_path: null,
    });
  });

  it("defaults pptx_stale to false and allows service-role updates via the authoritative trigger", async () => {
    const teacher = await makeTeacher("pptx-stale");
    const versionId = await seedVersion(teacher);
    const derivativeId = crypto.randomUUID();

    const serviceInsert = await admin.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: teacher.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: teacher.userId,
      kind: "quiz",
      status: "queued",
      config: { sourceDocumentIds: [] },
      config_hash: `service-${derivativeId}`,
    }).select("pptx_stale").single();
    if (serviceInsert.error) throw serviceInsert.error;
    expect(serviceInsert.data.pptx_stale).toBe(false);

    const serviceUpdate = await admin.from("derivative_outputs")
      .update({ pptx_stale: true })
      .eq("id", derivativeId)
      .select("pptx_stale")
      .single();
    if (serviceUpdate.error) throw serviceUpdate.error;
    expect(serviceUpdate.data.pptx_stale).toBe(true);
  });
});
