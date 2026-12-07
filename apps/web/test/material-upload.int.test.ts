import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  ensureMaterialsBucket,
  stageMaterialUploadRecovery,
  storeMaterial,
  uploadAndEnqueueMaterial,
} from "../lib/materials/material-upload.js";
import { extractMaterial } from "../../worker/src/jobs/extract-material.js";
import { reconcileMaterialRecoveries } from "../../worker/src/material-recovery-reconciler.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];
const organizationIds: string[] = [];
const storagePaths: string[] = [];

async function fixture(label: string) {
  const { data: user, error: userError } = await admin.auth.admin.createUser({
    email: `material_upload_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`,
    email_confirm: true,
  });
  if (userError) throw userError;
  userIds.push(user.user!.id);
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: `Upload ${label}` }).select("id").single();
  if (orgError) throw orgError;
  organizationIds.push(org!.id as string);
  return {
    service: admin,
    organizationId: org!.id as string,
    userId: user.user!.id,
    meta: { filename: "nguon.pdf", mimeType: "application/pdf" as const, sizeBytes: 12 },
    scope: { gradeId: null, subjectId: null },
    bytes: Buffer.from("private-data"),
  };
}

afterAll(async () => {
  if (storagePaths.length) await admin.storage.from("materials").remove(storagePaths);
  if (organizationIds.length) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("material upload lifecycle", () => {
  it("stores the original file as ready without enqueueing extraction", async () => {
    const input = await fixture("storage_only");
    const enqueue = vi.fn(async () => undefined);
    const result = await storeMaterial({ ...input, idempotencyKey: "material-store-00000001" });
    expect(result).toMatchObject({ status: "stored", replayed: false });
    expect(enqueue).not.toHaveBeenCalled();
    const row = await admin.from("source_documents").select("status, error_code, extracted_text").eq("organization_id", input.organizationId).single();
    expect(row.error).toBeNull();
    expect(row.data).toEqual({ status: "ready", error_code: null, extracted_text: null });
  });

  it("fails closed when an existing materials bucket is public", async () => {
    const service = {
      storage: {
        getBucket: vi.fn(async () => ({ data: { id: "materials", name: "materials", public: true }, error: null })),
        createBucket: vi.fn(),
      },
    } as unknown as SupabaseClient;
    await expect(ensureMaterialsBucket(service)).rejects.toThrow("materials_bucket_not_private");
    expect(service.storage.createBucket).not.toHaveBeenCalled();
  });

  it("keeps a crash-safe non-pending recovery row before object upload or enqueue", async () => {
    const input = await fixture("staged");
    const staged = await stageMaterialUploadRecovery({ ...input, idempotencyKey: "material-stage-00000001" });
    expect(staged.disposition).toBe("owned");
    if (staged.disposition !== "owned") throw new Error("expected owned stage");
    const row = await admin.from("source_documents").select("status, error_code, storage_path").eq("id", staged.id).single();
    expect(row.error).toBeNull();
    expect(row.data).toEqual({ status: "failed", error_code: "upload_recovery_required", storage_path: staged.storagePath });
  });

  it("exposes pending only after exact upload and enqueue, then replays a lost response idempotently", async () => {
    const input = await fixture("idempotent");
    const enqueue = vi.fn(async (documentId: string) => {
      const during = await admin.from("source_documents").select("status, error_code, storage_path").eq("id", documentId).single();
      if (during.error) throw during.error;
      expect(during.data?.status).toBe("failed");
      expect(during.data?.error_code).toBe("enqueue_pending");
      storagePaths.push(during.data!.storage_path as string);
    });
    const idempotencyKey = "material-upload-00000001";
    const first = await uploadAndEnqueueMaterial({ ...input, idempotencyKey, enqueue });
    expect(first).toMatchObject({ status: "queued", replayed: false });
    const second = await uploadAndEnqueueMaterial({ ...input, idempotencyKey, enqueue });
    expect(second).toEqual({ status: "queued", documentId: (first as { documentId: string }).documentId, replayed: true });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const rows = await admin.from("source_documents").select("id, status").eq("organization_id", input.organizationId).eq("upload_idempotency_key", idempotencyKey);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(1);
    expect(rows.data?.[0]?.status).toBe("pending");
  });

  it("removes the exact object and records a terminal failed row when enqueue fails", async () => {
    const input = await fixture("enqueue_failure");
    const result = await uploadAndEnqueueMaterial({
      ...input,
      idempotencyKey: "material-upload-00000002",
      enqueue: async () => { throw new Error("redis unavailable"); },
    });
    expect(result.status).toBe("enqueue_failed");
    const row = await admin.from("source_documents").select("status, error_code, storage_path").eq("organization_id", input.organizationId).single();
    expect(row.error).toBeNull();
    expect(row.data?.status).toBe("failed");
    expect(row.data?.error_code).toBe("enqueue_failed");
    const object = await admin.storage.from("materials").download(row.data!.storage_path as string);
    expect(object.data).toBeNull();
    expect(object.error).not.toBeNull();
  });

  it("reclaims a legacy decomposed-Unicode upload failure with a canonical Storage path", async () => {
    const base = await fixture("nfc_recovery");
    const filename = "Giải đề cương GT3.pdf";
    const decomposedFilename = filename.normalize("NFD");
    const bytes = Buffer.from("private-data");
    const idempotencyKey = "material-upload-nfc-0001";
    const documentId = crypto.randomUUID();
    const legacyStoragePath = `${base.organizationId}/${documentId}/${decomposedFilename}`;
    const canonicalStoragePath = `${base.organizationId}/${documentId}/source.pdf`;
    const inserted = await admin.from("source_documents").insert({
      id: documentId,
      organization_id: base.organizationId,
      uploaded_by_user_id: base.userId,
      filename: decomposedFilename,
      mime_type: "application/pdf",
      size_bytes: bytes.length,
      storage_path: legacyStoragePath,
      status: "failed",
      error_code: "upload_failed",
      upload_idempotency_key: idempotencyKey,
      upload_content_sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(inserted.error).toBeNull();

    const enqueue = vi.fn(async (id: string) => {
      const staged = await admin.from("source_documents").select("status, error_code, storage_path").eq("id", id).single();
      expect(staged.data).toMatchObject({ status: "failed", error_code: "enqueue_pending", storage_path: canonicalStoragePath });
      storagePaths.push(canonicalStoragePath);
    });
    const result = await uploadAndEnqueueMaterial({
      ...base,
      bytes,
      meta: { filename, mimeType: "application/pdf", sizeBytes: bytes.length },
      idempotencyKey,
      enqueue,
    });

    expect(result).toMatchObject({ status: "queued", documentId });
    const row = await admin.from("source_documents").select("filename, storage_path, status, error_code").eq("id", documentId).single();
    expect(row.data).toEqual({ filename, storage_path: canonicalStoragePath, status: "pending", error_code: null });
  });

  it("keeps enqueue staging non-claimable and never replays a terminal extraction failure to pending", async () => {
    const base = await fixture("terminal_replay");
    const bytes = Buffer.from("%PDF-1.4\n%%EOF");
    const input = { ...base, bytes, meta: { ...base.meta, sizeBytes: bytes.length } };
    const idempotencyKey = "material-upload-terminal-0001";
    let documentId = "";
    const first = await uploadAndEnqueueMaterial({
      ...input,
      idempotencyKey,
      enqueue: async (id) => {
        documentId = id;
        const staging = await admin.from("source_documents").select("status, error_code, storage_path").eq("id", id).single();
        if (staging.error) throw staging.error;
        storagePaths.push(staging.data!.storage_path as string);
        expect(staging.data).toMatchObject({ status: "failed", error_code: "enqueue_pending" });
        await extractMaterial({ documentId: id }, admin);
        const stillStaging = await admin.from("source_documents").select("status, error_code").eq("id", id).single();
        expect(stillStaging.data).toEqual({ status: "failed", error_code: "enqueue_pending" });
      },
    });
    expect(first).toMatchObject({ status: "queued", documentId });

    await expect(extractMaterial({ documentId }, admin)).rejects.toThrow("no_text_extracted");
    const failed = await admin.from("source_documents").select("status, error_code").eq("id", documentId).single();
    expect(failed.data).toEqual({ status: "failed", error_code: "no_text_extracted" });

    const replayEnqueue = vi.fn(async () => undefined);
    const replay = await uploadAndEnqueueMaterial({ ...input, idempotencyKey, enqueue: replayEnqueue });
    expect(replay).toEqual({ status: "existing_failed", documentId, errorCode: "no_text_extracted" });
    expect(replayEnqueue).not.toHaveBeenCalled();
    const unchanged = await admin.from("source_documents").select("status, error_code").eq("id", documentId).single();
    expect(unchanged.data).toEqual({ status: "failed", error_code: "no_text_extracted" });
  });

  it("serializes concurrent same-key attempts so a loser cannot delete the winner object", async () => {
    const input = await fixture("concurrent_same_key");
    const idempotencyKey = "material-upload-concurrent-0001";
    let releaseWinner!: () => void;
    const winnerGate = new Promise<void>((resolve) => { releaseWinner = resolve; });
    let winnerEnqueueStarted!: () => void;
    const winnerStarted = new Promise<void>((resolve) => { winnerEnqueueStarted = resolve; });

    const winnerPromise = uploadAndEnqueueMaterial({
      ...input,
      idempotencyKey,
      enqueue: async () => {
        winnerEnqueueStarted();
        await winnerGate;
      },
    });
    await winnerStarted;
    const loserEnqueue = vi.fn(async () => { throw new Error("loser must not enqueue"); });
    const loser = await uploadAndEnqueueMaterial({ ...input, idempotencyKey, enqueue: loserEnqueue });
    expect(loser).toMatchObject({ status: "upload_in_progress" });
    expect(loserEnqueue).not.toHaveBeenCalled();

    releaseWinner();
    const winner = await winnerPromise;
    expect(winner).toMatchObject({ status: "queued", replayed: false });
    const documentId = (winner as { documentId: string }).documentId;
    const row = await admin.from("source_documents").select("status, error_code, storage_path").eq("id", documentId).single();
    expect(row.data).toMatchObject({ status: "pending", error_code: null });
    storagePaths.push(row.data!.storage_path as string);
    const object = await admin.storage.from("materials").download(row.data!.storage_path as string);
    expect(object.error).toBeNull();
    expect(Buffer.from(await object.data!.arrayBuffer())).toEqual(input.bytes);
  });

  it("recovers an upload when the post-enqueue pending transition fails", async () => {
    const input = await fixture("post_enqueue_upload_db_failure");
    const bytes = Buffer.from("%PDF-1.4\nBT\n(Post-enqueue upload recovery) Tj\nET\n%%EOF");
    const uploadInput = { ...input, bytes, meta: { ...input.meta, sizeBytes: bytes.length } };
    const idempotencyKey = "material-upload-post-enqueue-01";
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
    let documentId = "";
    try {
      const first = await uploadAndEnqueueMaterial({
        ...uploadInput,
        idempotencyKey,
        enqueue: async (id) => {
          documentId = id;
          const row = await realFrom("source_documents").select("status, error_code, storage_path").eq("id", id).single();
          expect(row.data).toMatchObject({ status: "failed", error_code: "enqueue_pending" });
          storagePaths.push(row.data!.storage_path as string);
        },
      });
      expect(first).toEqual({ status: "enqueue_recovery_required", documentId });
    } finally {
      fromSpy.mockRestore();
    }

    const staged = await admin.from("source_documents").select("status, error_code").eq("id", documentId).single();
    expect(staged.data).toEqual({ status: "failed", error_code: "enqueue_pending" });
    const aged = await admin.from("source_documents")
      .update({ processing_recovery_at: "2000-01-01T00:00:00.000Z" })
      .eq("id", documentId)
      .eq("error_code", "enqueue_pending");
    expect(aged.error).toBeNull();
    const otherPending = await admin.from("source_documents").select("id").eq("status", "pending").neq("id", documentId);
    if (otherPending.error) throw otherPending.error;
    for (const row of otherPending.data ?? []) {
      const parked = await admin.from("source_documents").update({ processing_recovery_at: "2999-01-01T00:00:00.000Z" }).eq("id", row.id);
      expect(parked.error).toBeNull();
    }

    const dispatched: string[] = [];
    await expect(reconcileMaterialRecoveries({
      connectionString: process.env.DATABASE_URL!,
      redispatchDelayMs: 0,
      enqueue: async ({ documentId: id, jobId }) => {
        dispatched.push(jobId);
        await extractMaterial({ documentId: id }, admin);
      },
    })).resolves.toBe(1);
    expect(dispatched[0]).toMatch(`material-recovery-${documentId}-enqueue-`);
    const recovered = await admin.from("source_documents").select("status, error_code, extracted_text").eq("id", documentId).single();
    expect(recovered.data).toMatchObject({ status: "ready", error_code: null });
    expect(recovered.data?.extracted_text).toContain("Post-enqueue upload recovery");
  });
});
