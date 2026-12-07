import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { extractMaterial } from "../src/jobs/extract-material.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];
const organizationIds: string[] = [];
const storagePaths: string[] = [];

async function seedLiveProcessing(recoveryAt: Date) {
  const { data: user, error: userError } = await admin.auth.admin.createUser({
    email: `material_recovery_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`,
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = user.user!.id;
  userIds.push(userId);
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: "Material recovery" }).select("id").single();
  if (orgError) throw orgError;
  const organizationId = org!.id as string;
  organizationIds.push(organizationId);
  const documentId = crypto.randomUUID();
  const storagePath = `${organizationId}/${documentId}/recovery.pdf`;
  storagePaths.push(storagePath);
  const bytes = Buffer.from("%PDF-1.4\nBT\n(Durable recovery text) Tj\nET\n%%EOF");
  const bucket = await admin.storage.createBucket("materials", { public: false });
  if (bucket.error && !/already exists/i.test(bucket.error.message)) throw bucket.error;
  const upload = await admin.storage.from("materials").upload(storagePath, bytes, { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  const insert = await admin.from("source_documents").insert({
    id: documentId,
    organization_id: organizationId,
    uploaded_by_user_id: userId,
    filename: "recovery.pdf",
    mime_type: "application/pdf",
    size_bytes: bytes.length,
    storage_path: storagePath,
    status: "processing",
    processing_started_at: new Date().toISOString(),
    processing_lease_token: crypto.randomUUID(),
    processing_lease_expires_at: recoveryAt.toISOString(),
    processing_attempt_count: 1,
    processing_recovery_at: recoveryAt.toISOString(),
  });
  if (insert.error) throw insert.error;
  return documentId;
}

afterAll(async () => {
  if (storagePaths.length) await admin.storage.from("materials").remove(storagePaths);
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("material recovery reconciler", () => {
  it("redispatches a live-lease redelivery after its durable DB deadline without manual aging", async () => {
    const recoveryModule = await import("../src/material-recovery-reconciler.js").catch(() => null);
    expect(recoveryModule, "material recovery reconciler must exist").not.toBeNull();
    if (!recoveryModule) return;

    const documentId = await seedLiveProcessing(new Date(Date.now() + 1_000));
    await extractMaterial({ documentId }, admin);
    const live = await admin.from("source_documents").select("status, processing_attempt_count").eq("id", documentId).single();
    expect(live.data).toEqual({ status: "processing", processing_attempt_count: 1 });

    const dispatched: string[] = [];
    const enqueue = async (job: { documentId: string; jobId: string }) => {
      dispatched.push(job.jobId);
      await extractMaterial({ documentId: job.documentId }, admin);
    };
    const early = await recoveryModule.reconcileMaterialRecoveries({ connectionString: process.env.DATABASE_URL!, enqueue });
    expect(early).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const due = await recoveryModule.reconcileMaterialRecoveries({ connectionString: process.env.DATABASE_URL!, enqueue });
    expect(due).toBe(1);
    expect(dispatched).toEqual([`material-recovery-${documentId}-processing-1-1`]);

    const recovered = await admin.from("source_documents")
      .select("status, extracted_text, processing_attempt_count, processing_lease_token, processing_recovery_at")
      .eq("id", documentId)
      .single();
    expect(recovered.data).toMatchObject({
      status: "ready",
      processing_attempt_count: 2,
      processing_lease_token: null,
      processing_recovery_at: null,
    });
    expect(recovered.data?.extracted_text).toContain("Durable recovery text");
  });

  it("finishes a stale cleanup_pending row after a crash between the CAS and Storage delete", async () => {
    const documentId = await seedLiveProcessing(new Date(Date.now() + 60_000));
    const staged = await admin.from("source_documents").update({
      status: "failed",
      error_code: "cleanup_pending",
      processing_started_at: null,
      processing_lease_token: null,
      processing_lease_expires_at: null,
      processing_recovery_at: "2000-01-01T00:00:00.000Z",
      upload_attempt_token: crypto.randomUUID(),
      upload_attempt_started_at: "2000-01-01T00:00:00.000Z",
    }).eq("id", documentId);
    expect(staged.error).toBeNull();
    const recoveryModule = await import("../src/material-recovery-reconciler.js");
    await expect(recoveryModule.reconcileMaterialRecoveries({
      connectionString: process.env.DATABASE_URL!,
      enqueue: async () => undefined,
    })).resolves.toBe(1);
    const row = await admin.from("source_documents").select("id").eq("id", documentId).maybeSingle();
    expect(row.data).toBeNull();
    const object = await admin.storage.from("materials").download(`${organizationIds[organizationIds.length - 1]}/${documentId}/recovery.pdf`);
    expect(object.data).toBeNull();
  });
});
