import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";

const mocks = vi.hoisted(() => ({
  sessionDb: null as SupabaseClient | null,
  queue: {
    add: vi.fn(async () => ({})),
    getJob: vi.fn(async () => null),
  },
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: vi.fn(async () => mocks.sessionDb) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: vi.fn(() => admin) }));
vi.mock("../lib/queue.js", () => ({ getQueue: vi.fn(() => mocks.queue) }));

import { POST } from "../app/api/derivatives/route.js";
import { DELETE as DELETE_DERIVATIVE } from "../app/api/derivatives/[id]/route.js";
import { resolveDerivativeDownload } from "../lib/derivatives/derivative-download.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const userIds: string[] = [];
const organizationIds: string[] = [];
const derivativeStoragePaths: string[] = [];

async function makeTeacher(label: string) {
  const email = `derivative_api_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const password = "Passw0rd!";
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user!.id;
  userIds.push(userId);
  const organization = await admin.from("organizations").insert({ name: `Derivative ${label}` }).select("id").single();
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
    title: "Bản đóng băng",
    grade_id: 2,
    subject_id: SUBJECT_ID,
    education_level_code: "primary",
    duration_minutes: 45,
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

async function seedSource(teacher: Awaited<ReturnType<typeof makeTeacher>>, status: "ready" | "processing") {
  const id = crypto.randomUUID();
  const inserted = await admin.from("source_documents").insert({
    id,
    organization_id: teacher.organizationId,
    uploaded_by_user_id: teacher.userId,
    filename: `${id}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 10,
    storage_path: `${teacher.organizationId}/${id}/${id}.pdf`,
    status,
    ...(status === "processing" ? {
      processing_started_at: new Date().toISOString(),
      processing_lease_token: crypto.randomUUID(),
      processing_lease_expires_at: new Date(Date.now() + 300_000).toISOString(),
      processing_recovery_at: new Date(Date.now() + 300_000).toISOString(),
    } : {}),
  });
  if (inserted.error) throw inserted.error;
  return id;
}

function post(body: unknown) {
  return POST(new Request("http://localhost/api/derivatives", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

function removeDerivative(id: string) {
  return DELETE_DERIVATIVE(new Request(`http://localhost/api/derivatives/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  mocks.queue.add.mockReset();
  mocks.queue.add.mockResolvedValue({});
  mocks.queue.getJob.mockReset();
  mocks.queue.getJob.mockResolvedValue(null);
});

afterAll(async () => {
  if (derivativeStoragePaths.length > 0) await admin.storage.from("derivatives").remove(derivativeStoragePaths);
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("POST /api/derivatives", () => {
  it("persists the requested historical version instead of the current or another lesson version", async () => {
    const teacher = await makeTeacher("historical-version");
    const otherTeacher = await makeTeacher("historical-other");
    mocks.sessionDb = teacher.client;
    const historicalVersionId = await seedVersion(teacher);
    const unrelatedVersionId = await seedVersion(otherTeacher);
    const historical = await admin.from("lesson_plan_versions").select("lesson_plan_id, content").eq("id", historicalVersionId).single();
    if (historical.error) throw historical.error;
    const current = await admin.from("lesson_plan_versions").insert({
      lesson_plan_id: historical.data.lesson_plan_id,
      version_number: 2,
      content: historical.data.content,
      source_snapshot: {},
    }).select("id").single();
    if (current.error) throw current.error;
    const promoted = await admin.from("lesson_plans").update({ current_version_id: current.data.id }).eq("id", historical.data.lesson_plan_id);
    if (promoted.error) throw promoted.error;

    const response = await post({ versionId: historicalVersionId, kind: "quiz", config: { questionCount: 3 } });
    expect(response.status).toBe(202);
    const body = await response.json() as { derivativeId: string };
    const persisted = await admin.from("derivative_outputs").select("organization_id, lesson_plan_version_id").eq("id", body.derivativeId).single();
    if (persisted.error) throw persisted.error;
    expect(persisted.data).toEqual({ organization_id: teacher.organizationId, lesson_plan_version_id: historicalVersionId });
    expect(persisted.data.lesson_plan_version_id).not.toBe(current.data.id);
    expect(persisted.data.lesson_plan_version_id).not.toBe(unrelatedVersionId);
  });

  it("rejects a slide request without creating a derivative", async () => {
    const teacher = await makeTeacher("slide-rejected");
    mocks.sessionDb = teacher.client;
    const versionId = await seedVersion(teacher);
    mocks.queue.add.mockClear();

    const response = await post({ versionId, kind: "slide", config: {} });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_input" });
    const rows = await admin.from("derivative_outputs").select("id").eq("lesson_plan_version_id", versionId);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(0);
    expect(mocks.queue.add).not.toHaveBeenCalled();
  });

  it("returns the stable invalid_input error for out-of-range counts", async () => {
    const teacher = await makeTeacher("count-bounds");
    mocks.sessionDb = teacher.client;
    const response = await post({ versionId: "not-read-because-input-is-invalid", kind: "quiz", config: { questionCount: 51 } });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_input" });
    expect(mocks.queue.add).not.toHaveBeenCalled();
  });

  it("reuses one durable row for canonical config, creates a row for changed config, and never requeues ready output", async () => {
    const teacher = await makeTeacher("idempotent");
    mocks.sessionDb = teacher.client;
    const versionId = await seedVersion(teacher);
    const sourceA = await seedSource(teacher, "ready");
    const sourceB = await seedSource(teacher, "ready");

    const first = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [sourceB, sourceA], questionCount: 8 } });
    expect(first.status).toBe(202);
    const firstBody = await first.json() as { derivativeId: string; config: { questionCount: number; sourceDocumentIds: string[] }; configHash: string };
    expect(firstBody.config).toMatchObject({ questionCount: 8, sourceDocumentIds: [sourceA, sourceB].sort() });
    expect(firstBody.configHash).toMatch(/^[a-f0-9]{64}$/);
    const duplicate = await post({ versionId, kind: "quiz", config: { questionCount: 8, sourceDocumentIds: [sourceA, sourceB, sourceA] } });
    const duplicateBody = await duplicate.json() as { derivativeId: string; configHash: string };
    expect(duplicateBody.derivativeId).toBe(firstBody.derivativeId);
    expect(duplicateBody.configHash).toBe(firstBody.configHash);

    const changed = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [sourceA, sourceB], questionCount: 9 } });
    const changedBody = await changed.json() as { derivativeId: string };
    expect(changedBody.derivativeId).not.toBe(firstBody.derivativeId);
    const rows = await admin.from("derivative_outputs").select("id").eq("organization_id", teacher.organizationId).eq("lesson_plan_version_id", versionId);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(2);

    const ready = await admin.from("derivative_outputs").update({ status: "ready", content: { ready: true }, storage_path: `${teacher.organizationId}/${firstBody.derivativeId}.docx` }).eq("id", firstBody.derivativeId);
    if (ready.error) throw ready.error;
    mocks.queue.add.mockClear();
    const readyDuplicate = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [sourceA, sourceB], questionCount: 8 } });
    expect((await readyDuplicate.json() as { derivativeId: string }).derivativeId).toBe(firstBody.derivativeId);
    expect(mocks.queue.add).not.toHaveBeenCalled();

    const failed = await admin.from("derivative_outputs").update({ status: "failed", error_code: "storage_upload_failed" }).eq("id", changedBody.derivativeId);
    if (failed.error) throw failed.error;
    mocks.queue.add.mockClear();
    const retry = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [sourceB, sourceA], questionCount: 9 } });
    const retryBody = await retry.json() as { derivativeId: string; status: string };
    expect(retryBody).toMatchObject({ derivativeId: changedBody.derivativeId, status: "queued" });
    expect(mocks.queue.add).toHaveBeenCalledTimes(1);
  });

  it("returns 400 for a non-ready source and 403 for a cross-tenant source", async () => {
    const owner = await makeTeacher("scope-owner");
    const other = await makeTeacher("scope-other");
    mocks.sessionDb = owner.client;
    const versionId = await seedVersion(owner);
    const processing = await seedSource(owner, "processing");
    const foreign = await seedSource(other, "ready");

    const notReady = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [processing] } });
    expect(notReady.status).toBe(400);
    await expect(notReady.json()).resolves.toEqual({ error: "source_not_ready" });

    const forbidden = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [foreign] } });
    expect(forbidden.status).toBe(403);
    await expect(forbidden.json()).resolves.toEqual({ error: "source_forbidden" });
    expect(mocks.queue.add).not.toHaveBeenCalled();
  });

  it("waits for an active failed attempt to become terminal before resetting and re-enqueueing the stable job id", async () => {
    const teacher = await makeTeacher("active-race");
    mocks.sessionDb = teacher.client;
    const versionId = await seedVersion(teacher);
    const created = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [], questionCount: 6 } });
    const createdBody = await created.json() as { derivativeId: string };
    const failed = await admin.from("derivative_outputs").update({ status: "failed", error_code: "storage_upload_failed" }).eq("id", createdBody.derivativeId);
    if (failed.error) throw failed.error;

    const job = {
      getState: vi.fn()
        .mockResolvedValueOnce("active")
        .mockResolvedValueOnce("active")
        .mockResolvedValueOnce("failed"),
      remove: vi.fn(async () => undefined),
    };
    mocks.queue.getJob.mockResolvedValueOnce(job as never).mockResolvedValueOnce(null);
    mocks.queue.add.mockClear();

    const retried = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [], questionCount: 6 } });
    const body = await retried.json() as { derivativeId: string; status: string };
    expect(body).toMatchObject({ derivativeId: createdBody.derivativeId, status: "queued" });
    expect(job.getState).toHaveBeenCalledTimes(3);
    expect(job.remove).toHaveBeenCalledTimes(1);
    expect(mocks.queue.add).toHaveBeenCalledWith(expect.any(String), { derivativeId: createdBody.derivativeId }, expect.objectContaining({ jobId: createdBody.derivativeId }));
    const row = await admin.from("derivative_outputs").select("status, error_code").eq("id", createdBody.derivativeId).single();
    expect(row.data).toEqual({ status: "queued", error_code: null });
  });

  it("removes an unknown failed job before re-enqueueing the same stable job id", async () => {
    const teacher = await makeTeacher("unknown-failed");
    mocks.sessionDb = teacher.client;
    const versionId = await seedVersion(teacher);
    const created = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [], questionCount: 14 } });
    const createdBody = await created.json() as { derivativeId: string };
    const failed = await admin.from("derivative_outputs").update({ status: "failed", error_code: "storage_upload_failed" }).eq("id", createdBody.derivativeId);
    if (failed.error) throw failed.error;

    const unknownJob = { getState: vi.fn(async () => "unknown"), remove: vi.fn(async () => undefined) };
    mocks.queue.getJob.mockResolvedValueOnce(unknownJob as never).mockResolvedValueOnce(null);
    mocks.queue.add.mockClear();

    const retried = await post({ versionId, kind: "quiz", config: { sourceDocumentIds: [], questionCount: 14 } });
    expect(await retried.json()).toMatchObject({ derivativeId: createdBody.derivativeId, status: "queued" });
    expect(unknownJob.remove).toHaveBeenCalledTimes(1);
    expect(mocks.queue.add).toHaveBeenCalledWith(expect.any(String), { derivativeId: createdBody.derivativeId }, expect.objectContaining({ jobId: createdBody.derivativeId }));
  });

  it("removes an unknown stale-processing job before recovering the same stable job id", async () => {
    const teacher = await makeTeacher("unknown-stale");
    mocks.sessionDb = teacher.client;
    const versionId = await seedVersion(teacher);
    const created = await post({ versionId, kind: "worksheet", config: { sourceDocumentIds: [], taskCount: 14 } });
    const createdBody = await created.json() as { derivativeId: string };
    const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await database.connect();
    try {
      await database.query("begin");
      await database.query("set local session_replication_role = replica");
      await database.query("update derivative_outputs set status = 'processing', updated_at = now() - interval '6 minutes' where id = $1", [createdBody.derivativeId]);
      await database.query("commit");
    } catch (error) {
      await database.query("rollback");
      throw error;
    } finally {
      await database.end();
    }

    const unknownJob = { getState: vi.fn(async () => "unknown"), remove: vi.fn(async () => undefined) };
    mocks.queue.getJob.mockResolvedValueOnce(unknownJob as never).mockResolvedValueOnce(null);
    mocks.queue.add.mockClear();

    const recovered = await post({ versionId, kind: "worksheet", config: { sourceDocumentIds: [], taskCount: 14 } });
    expect(await recovered.json()).toMatchObject({ derivativeId: createdBody.derivativeId, status: "queued" });
    expect(unknownJob.remove).toHaveBeenCalledTimes(1);
    expect(mocks.queue.add).toHaveBeenCalledWith(expect.any(String), { derivativeId: createdBody.derivativeId }, expect.objectContaining({ jobId: createdBody.derivativeId }));
    const row = await admin.from("derivative_outputs").select("status, error_code").eq("id", createdBody.derivativeId).single();
    expect(row.data).toEqual({ status: "queued", error_code: "processing_stalled" });
  });

  it("signs a ready attempt path only after the session client can see the row", async () => {
    const owner = await makeTeacher("download-owner");
    const other = await makeTeacher("download-other");
    const versionId = await seedVersion(owner);
    const derivativeId = crypto.randomUUID();
    const storagePath = `${owner.organizationId}/${derivativeId}/attempt-${crypto.randomUUID()}.docx`;
    derivativeStoragePaths.push(storagePath);
    const bucket = await admin.storage.createBucket("derivatives", { public: false });
    if (bucket.error && !/already exists/i.test(bucket.error.message)) throw bucket.error;
    const upload = await admin.storage.from("derivatives").upload(storagePath, Buffer.from("private derivative"), { contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    if (upload.error) throw upload.error;
    const row = await admin.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: owner.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: owner.userId,
      kind: "quiz",
      status: "ready",
      config: {},
      config_hash: `download-${derivativeId}`,
      content: { title: "Private" },
      answer_key: [],
      storage_path: storagePath,
    });
    if (row.error) throw row.error;

    await expect(resolveDerivativeDownload(other.client, admin, derivativeId)).resolves.toEqual({ status: "not_found" });
    const own = await resolveDerivativeDownload(owner.client, admin, derivativeId);
    expect(own.status).toBe("ready");
    if (own.status === "ready") expect(own.url).toMatch(/^http/);
  });

  it("deletes an owned ready slide and its private PPTX after exact-id confirmation", async () => {
    const owner = await makeTeacher("delete-owned-slide");
    mocks.sessionDb = owner.client;
    const versionId = await seedVersion(owner);
    const derivativeId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const storagePath = `${owner.organizationId}/${derivativeId}/attempt-${attemptId}.pptx`;
    derivativeStoragePaths.push(storagePath);
    const bucket = await admin.storage.createBucket("derivatives", { public: false });
    if (bucket.error && !/already exists/i.test(bucket.error.message)) throw bucket.error;
    const upload = await admin.storage.from("derivatives").upload(storagePath, Buffer.from("private slide"), {
      contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
    if (upload.error) throw upload.error;
    const inserted = await admin.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: owner.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: owner.userId,
      kind: "slide",
      status: "ready",
      config: {},
      config_hash: `delete-${derivativeId}`,
      content: { title: "Slide riêng tư" },
      answer_key: null,
      storage_path: storagePath,
    });
    if (inserted.error) throw inserted.error;

    const response = await removeDerivative(derivativeId);

    expect(response.status).toBe(204);
    const row = await admin.from("derivative_outputs").select("id").eq("id", derivativeId).maybeSingle();
    expect(row.data).toBeNull();
    const object = await admin.storage.from("derivatives").download(storagePath);
    expect(object.error).toBeTruthy();
  });

  it("does not let a non-owner organization member delete another teacher's slide", async () => {
    const owner = await makeTeacher("delete-owner");
    const colleague = await makeTeacher("delete-colleague");
    const membership = await admin.from("organization_members").insert({
      organization_id: owner.organizationId,
      user_id: colleague.userId,
      role: "teacher",
    });
    if (membership.error) throw membership.error;
    const versionId = await seedVersion(owner);
    const derivativeId = crypto.randomUUID();
    const inserted = await admin.from("derivative_outputs").insert({
      id: derivativeId,
      organization_id: owner.organizationId,
      lesson_plan_version_id: versionId,
      created_by_user_id: owner.userId,
      kind: "slide",
      status: "failed",
      config: {},
      config_hash: `keep-${derivativeId}`,
      content: null,
      answer_key: null,
      storage_path: null,
    });
    if (inserted.error) throw inserted.error;
    mocks.sessionDb = colleague.client;

    const response = await removeDerivative(derivativeId);

    expect(response.status).toBe(404);
    const row = await admin.from("derivative_outputs").select("id").eq("id", derivativeId).maybeSingle();
    expect(row.data?.id).toBe(derivativeId);
  });
});
