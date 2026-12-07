import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

async function makeTeacher(email: string, organizationId?: string, role: "owner" | "teacher" = "owner") {
  const { data: user, error: userError } = await admin.auth.admin.createUser({
    email,
    password: "Passw0rd!",
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = user.user!.id;
  let resolvedOrganizationId = organizationId;
  if (!resolvedOrganizationId) {
    const { data: organization, error: organizationError } = await admin.from("organizations").insert({ name: email }).select("id").single();
    if (organizationError) throw organizationError;
    resolvedOrganizationId = organization!.id;
  }
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: resolvedOrganizationId, user_id: userId, role });
  if (memberError) throw memberError;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signInError) throw signInError;
  return { client, userId, organizationId: resolvedOrganizationId };
}

describe("library RLS", () => {
  it("prevents a same-organization teacher from taking over or deleting another teacher's template", async () => {
    const suffix = Date.now();
    const owner = await makeTeacher(`template_takeover_owner_${suffix}@t.test`);
    const peer = await makeTeacher(`template_takeover_peer_${suffix}@t.test`, owner.organizationId, "teacher");
    const { data: template, error: createError } = await owner.client
      .from("lesson_templates")
      .insert({
        organization_id: owner.organizationId,
        owner_user_id: owner.userId,
        name: "Mẫu của giáo viên sở hữu",
        grade_id: 1,
        subject_id: "11111111-1111-1111-1111-111111111111",
        education_level_code: "primary",
        duration_minutes: 40,
        input_config: { topicMode: "free_topic" },
      })
      .select("id, owner_user_id")
      .single();
    expect(createError).toBeNull();
    expect(template).toMatchObject({ owner_user_id: owner.userId });

    const takeover = await peer.client
      .from("lesson_templates")
      .update({ owner_user_id: peer.userId })
      .eq("id", template!.id)
      .select("id, owner_user_id");
    expect(takeover.error).toBeNull();
    expect(takeover.data).toEqual([]);

    const foreignDelete = await peer.client.from("lesson_templates").delete().eq("id", template!.id).select("id");
    expect(foreignDelete.error).toBeNull();
    expect(foreignDelete.data).toEqual([]);

    const ownerUpdate = await owner.client
      .from("lesson_templates")
      .update({ name: "Mẫu đã cập nhật" })
      .eq("id", template!.id)
      .select("id, owner_user_id, name")
      .single();
    expect(ownerUpdate.error).toBeNull();
    expect(ownerUpdate.data).toMatchObject({ id: template!.id, owner_user_id: owner.userId, name: "Mẫu đã cập nhật" });

    const ownerDelete = await owner.client.from("lesson_templates").delete().eq("id", template!.id).select("id").single();
    expect(ownerDelete.error).toBeNull();
    expect(ownerDelete.data).toMatchObject({ id: template!.id });
  });

  it("does not expose a template to a different organization", async () => {
    const owner = await makeTeacher(`template_owner_${Date.now()}@t.test`);
    const other = await makeTeacher(`template_other_${Date.now()}@t.test`);
    const { data: template, error } = await admin
      .from("lesson_templates")
      .insert({
        organization_id: owner.organizationId,
        owner_user_id: owner.userId,
        name: "Mẫu cộng trong phạm vi 10",
        grade_id: 1,
        subject_id: "11111111-1111-1111-1111-111111111111",
        education_level_code: "primary",
        duration_minutes: 40,
        input_config: { topicMode: "free_topic" },
      })
      .select("id")
      .single();
    if (error) throw error;

    const own = await owner.client.from("lesson_templates").select("id").eq("id", template!.id);
    const foreign = await other.client.from("lesson_templates").select("id").eq("id", template!.id);
    expect(own.data).toHaveLength(1);
    expect(foreign.data).toHaveLength(0);
  });

  it("keeps source documents scoped to their organization", async () => {
    const owner = await makeTeacher(`material_owner_${Date.now()}@t.test`);
    const other = await makeTeacher(`material_other_${Date.now()}@t.test`);
    const id = crypto.randomUUID();
    const { error } = await admin.from("source_documents").insert({
      id,
      organization_id: owner.organizationId,
      uploaded_by_user_id: owner.userId,
      filename: "nguon.pdf",
      mime_type: "application/pdf",
      size_bytes: 10,
      storage_path: `${owner.organizationId}/${id}/nguon.pdf`,
      status: "ready",
    });
    if (error) throw error;
    const own = await owner.client.from("source_documents").select("id").eq("id", id);
    const foreign = await other.client.from("source_documents").select("id").eq("id", id);
    expect(own.data).toHaveLength(1);
    expect(foreign.data).toHaveLength(0);
  });
});
