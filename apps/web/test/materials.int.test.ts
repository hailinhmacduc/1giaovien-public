import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  deleteMaterial,
  retryMaterialExtraction,
  updateMaterialMetadata,
} from "../lib/materials/material-lifecycle.js";
import { resolveMaterialDownload } from "../lib/materials/material-download.js";
import { resolveMaterialPreview } from "../lib/materials/material-preview.js";
import { extractMaterial } from "../../worker/src/jobs/extract-material.js";
import { reconcileMaterialRecoveries } from "../../worker/src/material-recovery-reconciler.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const BUCKET = "materials";
const userIds: string[] = [];
const organizationIds: string[] = [];
const storagePaths: string[] = [];

async function makeTeacher(label: string) {
  const email = `material_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;
  userIds.push(userId);
  const { data: organization, error: organizationError } = await admin.from("organizations").insert({ name: `Org ${label}` }).select("id").single();
  if (organizationError) throw organizationError;
  const organizationId = organization!.id as string;
  organizationIds.push(organizationId);
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
  if (memberError) throw memberError;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signInError) throw signInError;
  return { client, userId, organizationId };
}

async function addTeacherToOrganization(organizationId: string, label: string, role: "owner" | "admin" | "teacher" = "teacher") {
  const email = `material_member_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;
  userIds.push(userId);
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role });
  if (memberError) throw memberError;
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { error: signInError } = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signInError) throw signInError;
  return { client, userId, organizationId };
}

async function seedMaterial(
  teacher: { userId: string; organizationId: string },
  status: "ready" | "failed",
  errorCode: string | null = null,
) {
  const id = crypto.randomUUID();
  const storagePath = `${teacher.organizationId}/${id}/nguon.pdf`;
  storagePaths.push(storagePath);
  const { error: bucketError } = await admin.storage.createBucket(BUCKET, { public: false });
  if (bucketError && !/already exists/i.test(bucketError.message)) throw bucketError;
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(storagePath, Buffer.from("private material"), { contentType: "application/pdf" });
  if (uploadError) throw uploadError;
  const { error } = await admin.from("source_documents").insert({
    id,
    organization_id: teacher.organizationId,
    uploaded_by_user_id: teacher.userId,
    filename: "nguon.pdf",
    mime_type: "application/pdf",
    size_bytes: 16,
    storage_path: storagePath,
    status,
    error_code: errorCode,
  });
  if (error) throw error;
  return { id, storagePath };
}

afterAll(async () => {
  if (storagePaths.length > 0) await admin.storage.from(BUCKET).remove(storagePaths);
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("private material lifecycle", () => {
  it("keeps list, edit, delete, retry, and signed download scoped to one organization", async () => {
    const owner = await makeTeacher("owner");
    const other = await makeTeacher("other");
    const material = await seedMaterial(owner, "ready");

    const ownerList = await owner.client.from("source_documents").select("id, filename, status").eq("id", material.id);
    const otherList = await other.client.from("source_documents").select("id, filename, status").eq("id", material.id);
    expect(ownerList.data).toHaveLength(1);
    expect(otherList.data).toHaveLength(0);
    expect(ownerList.data?.[0]).not.toHaveProperty("storage_path");

    await expect(updateMaterialMetadata(other.client, admin, material.id, {
      action: "metadata",
      filename: "foreign.pdf",
      gradeId: 3,
      subjectId: SUBJECT_ID,
    })).resolves.toEqual({ status: "not_found" });
    await expect(deleteMaterial(other.client, admin, material.id)).resolves.toEqual({ status: "not_found" });
    const foreignEnqueue = vi.fn(async () => undefined);
    await expect(retryMaterialExtraction(other.client, admin, material.id, foreignEnqueue)).resolves.toEqual({ status: "not_found" });
    expect(foreignEnqueue).not.toHaveBeenCalled();
    await expect(resolveMaterialDownload(other.client, admin, material.id)).resolves.toEqual({ status: "not_found" });
    await expect(resolveMaterialPreview(other.client, admin, material.id)).resolves.toEqual({ status: "not_found" });

    const ownDownload = await resolveMaterialDownload(owner.client, admin, material.id);
    expect(ownDownload.status).toBe("ready");
    if (ownDownload.status === "ready") expect(ownDownload.url).toMatch(/^http/);

    const ownPreview = await resolveMaterialPreview(owner.client, admin, material.id);
    expect(ownPreview.status).toBe("ready");
    if (ownPreview.status === "ready") {
      expect(ownPreview.mimeType).toBe("application/pdf");
      await expect(ownPreview.body.text()).resolves.toBe("private material");
    }
    const failed = await seedMaterial(owner, "failed", "no_text_extracted");
    const failedPreview = await resolveMaterialPreview(owner.client, admin, failed.id);
    expect(failedPreview.status).toBe("ready");

    await expect(updateMaterialMetadata(owner.client, admin, material.id, {
      action: "metadata",
      filename: "Nguồn Toán 3.pdf",
      gradeId: 3,
      subjectId: SUBJECT_ID,
    })).resolves.toMatchObject({ status: "updated", item: { filename: "Nguồn Toán 3.pdf", grade_id: 3, subject_id: SUBJECT_ID } });
  });

  it("claims a failed extraction once and enqueues one bounded retry", async () => {
    const owner = await makeTeacher("retry");
    const material = await seedMaterial(owner, "failed", "no_text_extracted");
    const enqueue = vi.fn(async () => undefined);

    await expect(retryMaterialExtraction(owner.client, admin, material.id, enqueue)).resolves.toEqual({ status: "queued", documentId: material.id });
    await expect(retryMaterialExtraction(owner.client, admin, material.id, enqueue)).resolves.toEqual({ status: "not_retryable" });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const { data, error } = await admin.from("source_documents").select("status, error_code").eq("id", material.id).single();
    if (error) throw error;
    expect(data).toEqual({ status: "pending", error_code: null });
  });

  it("recovers a retry when the post-enqueue pending transition fails", async () => {
    const owner = await makeTeacher("retry_post_enqueue_failure");
    const material = await seedMaterial(owner, "failed", "no_text_extracted");
    const replacement = Buffer.from("%PDF-1.4\nBT\n(Post-enqueue retry recovery) Tj\nET\n%%EOF");
    const { error: replaceError } = await admin.storage.from(BUCKET).update(material.storagePath, replacement, { contentType: "application/pdf" });
    expect(replaceError).toBeNull();
    const realFrom = admin.from.bind(admin);
    let failPendingUpdate = true;
    const fromSpy = vi.spyOn(admin, "from").mockImplementation(((table: string) => {
      const builder = realFrom(table);
      if (table !== "source_documents") return builder;
      return new Proxy(builder, {
        get(target, property, receiver) {
          if (property !== "update") return Reflect.get(target, property, receiver);
          return (values: Record<string, unknown>) => {
            const update = Reflect.get(target, property, receiver).call(target, values);
            if (!failPendingUpdate || values.status !== "pending") return update;
            failPendingUpdate = false;
            const failed = {
              eq: () => failed,
              select: () => failed,
              maybeSingle: async () => ({ data: null, error: { code: "injected_post_enqueue_db_failure", message: "injected" } }),
            };
            return failed;
          };
        },
      });
    }) as typeof admin.from);
    try {
      await expect(retryMaterialExtraction(owner.client, admin, material.id, async () => undefined)).resolves.toEqual({
        status: "enqueue_recovery_required",
        documentId: material.id,
      });
    } finally {
      fromSpy.mockRestore();
    }

    const staged = await admin.from("source_documents").select("status, error_code").eq("id", material.id).single();
    expect(staged.data).toEqual({ status: "failed", error_code: "retry_enqueue_pending" });
    const aged = await admin.from("source_documents")
      .update({ processing_recovery_at: "2000-01-01T00:00:00.000Z" })
      .eq("id", material.id)
      .eq("error_code", "retry_enqueue_pending");
    expect(aged.error).toBeNull();
    const otherPending = await admin.from("source_documents").select("id").eq("status", "pending").neq("id", material.id);
    if (otherPending.error) throw otherPending.error;
    for (const row of otherPending.data ?? []) {
      const parked = await admin.from("source_documents").update({ processing_recovery_at: "2999-01-01T00:00:00.000Z" }).eq("id", row.id);
      expect(parked.error).toBeNull();
    }

    await expect(reconcileMaterialRecoveries({
      connectionString: process.env.DATABASE_URL!,
      redispatchDelayMs: 0,
      enqueue: async ({ documentId }) => { await extractMaterial({ documentId }, admin); },
    })).resolves.toBe(1);
    const recovered = await admin.from("source_documents").select("status, error_code, extracted_text").eq("id", material.id).single();
    expect(recovered.data).toMatchObject({ status: "ready", error_code: null });
    expect(recovered.data?.extracted_text).toContain("Post-enqueue retry recovery");
  });

  it("retains the row when exact Storage deletion fails, then removes object and row on retry", async () => {
    const owner = await makeTeacher("delete");
    const material = await seedMaterial(owner, "ready");
    const remove = vi.fn(async (paths: string[]) => {
      expect(paths).toEqual([material.storagePath]);
      return { data: null, error: new Error("storage unavailable") };
    });
    const failingStorage = {
      storage: { from: () => ({ remove }) },
      from: admin.from.bind(admin),
    } as unknown as SupabaseClient;

    await expect(deleteMaterial(owner.client, failingStorage, material.id)).resolves.toEqual({ status: "storage_failed" });
    const retained = await owner.client.from("source_documents").select("id, error_code").eq("id", material.id).maybeSingle();
    expect(retained.data).toEqual({ id: material.id, error_code: "cleanup_required" });

    await expect(deleteMaterial(owner.client, admin, material.id)).resolves.toEqual({ status: "deleted" });
    await expect(deleteMaterial(owner.client, admin, material.id)).resolves.toEqual({ status: "not_found" });
    const missing = await admin.from("source_documents").select("id").eq("id", material.id).maybeSingle();
    expect(missing.data).toBeNull();
  });

  it("authorizes delete before Storage so a same-org non-uploader cannot erase the object", async () => {
    const owner = await makeTeacher("delete_owner");
    const member = await addTeacherToOrganization(owner.organizationId, "delete_member");
    const material = await seedMaterial(owner, "ready");

    await expect(deleteMaterial(member.client, admin, material.id)).resolves.toEqual({ status: "forbidden" });
    const row = await admin.from("source_documents").select("id").eq("id", material.id).maybeSingle();
    expect(row.error).toBeNull();
    expect(row.data?.id).toBe(material.id);
    const object = await admin.storage.from(BUCKET).download(material.storagePath);
    expect(object.error).toBeNull();
    expect(Buffer.from(await object.data!.arrayBuffer()).toString()).toBe("private material");
  });

  it("blocks direct authenticated mutation of authoritative lifecycle columns", async () => {
    const owner = await makeTeacher("direct_guard");
    const material = await seedMaterial(owner, "failed", "no_text_extracted");

    const direct = await owner.client.from("source_documents").update({
      status: "ready",
      error_code: null,
      extracted_text: "forged",
      storage_path: `${owner.organizationId}/${material.id}/forged.pdf`,
    }).eq("id", material.id);
    expect(direct.error).not.toBeNull();
    const unchanged = await admin.from("source_documents").select("status, error_code, extracted_text, storage_path").eq("id", material.id).single();
    expect(unchanged.error).toBeNull();
    expect(unchanged.data).toEqual({
      status: "failed",
      error_code: "no_text_extracted",
      extracted_text: null,
      storage_path: material.storagePath,
    });

    const forgedId = crypto.randomUUID();
    const forged = await owner.client.from("source_documents").insert({
      id: forgedId,
      organization_id: owner.organizationId,
      uploaded_by_user_id: owner.userId,
      filename: "forged.pdf",
      mime_type: "application/pdf",
      size_bytes: 10,
      storage_path: `${owner.organizationId}/${forgedId}/forged.pdf`,
      status: "ready",
      extracted_text: "forged",
    });
    expect(forged.error).not.toBeNull();
    const missing = await admin.from("source_documents").select("id").eq("id", forgedId).maybeSingle();
    expect(missing.data).toBeNull();
  });

});
