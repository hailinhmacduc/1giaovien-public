import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReserveTextbookImportInput } from "@soanday/domain";

vi.mock("server-only", () => ({}));

import { closeQueues, getQueue, QUEUE } from "../lib/queue.js";
import { reconcileTextbookOutbox } from "../lib/textbooks/job-dispatch.js";
import {
  abandonTextbookReservation,
  adoptLegacyTextbookReservation,
  completeTextbookImport,
  isReservedTextbookStoragePath,
  renewTextbookImportUpload,
  reserveTextbookImport,
  reserveTextbookImportBatch,
  textbookImportErrorStatus,
  type TextbookStorageService,
} from "../lib/textbooks/import-service.js";
// @ts-ignore Plain ESM operational script.
import { reconcileExpiredTextbookReservations } from "../../../packages/db/scripts/textbook-reservation-reconcile.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

type Fixture = {
  userIds: string[];
  seriesSlugs: string[];
  storagePaths: string[];
  jobIds: string[];
};

const fixtures: Fixture[] = [];

function newFixture(): Fixture {
  const fixture = { userIds: [], seriesSlugs: [], storagePaths: [], jobIds: [] };
  fixtures.push(fixture);
  return fixture;
}

async function makeContentAdmin(fixture: Fixture, suffix: string) {
  const email = `textbook_import_${suffix}@t.test`;
  const created = await service.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (created.error || !created.data.user) throw created.error ?? new Error("user creation failed");
  fixture.userIds.push(created.data.user.id);
  const assigned = await service
    .from("platform_user_roles")
    .insert({ user_id: created.data.user.id, role: "content_admin" });
  if (assigned.error) throw assigned.error;

  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signedIn.error) throw signedIn.error;
  return { client, userId: created.data.user.id };
}

function makeInput(suffix: string, overrides: Partial<ReserveTextbookImportInput> = {}): ReserveTextbookImportInput {
  const bytes = `textbook-${suffix}`;
  return {
    manifest: {
      schemaVersion: "textbook-import-v1",
      seriesSlug: `series-${suffix}`,
      seriesNameVi: "Bộ sách kiểm thử",
      publisherName: "NXB Giáo dục Việt Nam",
      gradeId: 3,
      subjectSlug: "toan",
      title: "Toán 3",
      volume: null,
      editionLabel: "Bản in 2026",
      publicationYear: 2026,
      rightsStatus: "licensed",
    },
    originalFilename: `Toán 3 – ${suffix}.pdf`,
    sizeBytes: 1024,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    ...overrides,
  };
}

async function cleanupFixture(fixture: Fixture) {
  for (const jobId of fixture.jobIds) {
    const job = await getQueue(QUEUE.textbookIngest).getJob(jobId);
    await job?.remove();
  }
  if (fixture.storagePaths.length > 0) {
    await service.storage.from("textbooks").remove(fixture.storagePaths);
  }

  for (const seriesSlug of fixture.seriesSlugs) {
    const series = await service.from("textbook_series").select("id").eq("slug", seriesSlug).maybeSingle();
    if (!series.data) continue;
    const textbooks = await service.from("textbooks").select("id").eq("series_id", series.data.id);
    const textbookIds = (textbooks.data ?? []).map((row) => row.id as string);
    if (textbookIds.length > 0) {
      const editions = await service.from("textbook_editions").select("id").in("textbook_id", textbookIds);
      const editionIds = (editions.data ?? []).map((row) => row.id as string);
      if (editionIds.length > 0) {
        const files = await service.from("textbook_files").select("id").in("edition_id", editionIds);
        const fileIds = (files.data ?? []).map((row) => row.id as string);
        if (fileIds.length > 0) {
          await service.from("textbook_ingestion_runs").delete().in("file_id", fileIds);
          await service.from("textbook_files").delete().in("id", fileIds);
        }
        await service.from("textbook_editions").delete().in("id", editionIds);
      }
      await service.from("textbooks").delete().in("id", textbookIds);
    }
    await service.from("textbook_series").delete().eq("id", series.data.id);
  }

  for (const userId of fixture.userIds) {
    await service.from("platform_user_roles").delete().eq("user_id", userId);
    await service.auth.admin.deleteUser(userId);
  }
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await cleanupFixture(fixture);
  await closeQueues();
});

describe("textbook import reservation", () => {
  const reservedEditionId = "11111111-1111-4111-8111-111111111111";
  const reservedFileId = "22222222-2222-4222-8222-222222222222";

  it("accepts only the canonical reserved Storage path", () => {
    expect(
      isReservedTextbookStoragePath(
        `${reservedEditionId}/${reservedFileId}/toan-3.pdf`,
        reservedEditionId,
        reservedFileId,
      ),
    ).toBe(true);
  });

  it.each([
    ["literal parent segment", `${reservedEditionId}/${reservedFileId}/../outside.pdf`],
    ["forward-slash encoding", `${reservedEditionId}/${reservedFileId}/%2e%2e%2foutside.pdf`],
    ["backslash", `${reservedEditionId}/${reservedFileId}/..\\outside.pdf`],
    ["backslash encoding", `${reservedEditionId}/${reservedFileId}/%2e%2e%5coutside.pdf`],
    ["mixed slash encoding", `${reservedEditionId}/${reservedFileId}/%2e%2e\\%2foutside.pdf`],
    ["double-encoded slash", `${reservedEditionId}/${reservedFileId}/%252e%252e%252foutside.pdf`],
    ["double-encoded backslash", `${reservedEditionId}/${reservedFileId}/%252e%252e%255coutside.pdf`],
    ["nested segment", `${reservedEditionId}/${reservedFileId}/nested/outside.pdf`],
    ["fraction slash", `${reservedEditionId}/${reservedFileId}/..\u2044outside.pdf`],
    ["division slash", `${reservedEditionId}/${reservedFileId}/..\u2215outside.pdf`],
    ["full-width slash", `${reservedEditionId}/${reservedFileId}/..\uFF0Foutside.pdf`],
    ["decomposed Unicode filename", `${reservedEditionId}/${reservedFileId}/toa\u0301n.pdf`],
    ["NUL control", `${reservedEditionId}/${reservedFileId}/toan\u0000.pdf`],
    ["newline control", `${reservedEditionId}/${reservedFileId}/toan\n.pdf`],
    ["tab control", `${reservedEditionId}/${reservedFileId}/toan\t.pdf`],
    ["POSIX absolute path", `/etc/passwd`],
    ["Windows absolute path", `C:\\Windows\\outside.pdf`],
    ["URI absolute form", `file:///etc/passwd`],
    ["leading slash", `/${reservedEditionId}/${reservedFileId}/toan-3.pdf`],
    ["wrong file UUID", `${reservedEditionId}/33333333-3333-4333-8333-333333333333/toan-3.pdf`],
  ])("rejects non-canonical Storage path: %s", (_label, candidate) => {
    expect(isReservedTextbookStoragePath(candidate, reservedEditionId, reservedFileId)).toBe(false);
  });

  it("rejects a catalog fallback to a retired series under the locked row", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const series = await service.from("textbook_series").insert({
      slug: input.manifest.seriesSlug,
      name_vi: input.manifest.seriesNameVi,
      publisher_name: input.manifest.publisherName,
      status: "retired",
    });
    if (series.error) throw series.error;

    await expect(reserveTextbookImport(
      actor.client,
      service,
      actor.userId,
      input,
      `retired-${suffix}`,
    )).rejects.toMatchObject({ code: "idempotency_conflict" });
    const files = await service.from("textbook_files").select("id").eq("sha256", input.sha256);
    expect(files.data).toEqual([]);
  });

  it("rejects a catalog fallback to a wrong-language textbook under the locked row", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const series = await service.from("textbook_series").insert({
      slug: input.manifest.seriesSlug,
      name_vi: input.manifest.seriesNameVi,
      publisher_name: input.manifest.publisherName,
    }).select("id").single();
    const subject = await service.from("subjects").select("id").eq("slug", input.manifest.subjectSlug).single();
    if (series.error || subject.error) throw series.error ?? subject.error;
    const book = await service.from("textbooks").insert({
      series_id: series.data.id,
      education_level_code: "primary",
      grade_id: input.manifest.gradeId,
      subject_id: subject.data.id,
      title: input.manifest.title,
      normalized_title: input.manifest.title.trim().normalize("NFC").toLocaleLowerCase("vi-VN"),
      volume: input.manifest.volume,
      language_code: "en",
    });
    if (book.error) throw book.error;

    await expect(reserveTextbookImport(
      actor.client,
      service,
      actor.userId,
      input,
      `wrong-language-${suffix}`,
    )).rejects.toMatchObject({ code: "idempotency_conflict" });
    const files = await service.from("textbook_files").select("id").eq("sha256", input.sha256);
    expect(files.data).toEqual([]);
  });

  it("adopts an actorless legacy reservation, retains abandonment, and permits SHA reuse", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const originalActor = await makeContentAdmin(fixture, `${suffix}-original`);
    const adoptingActor = await makeContentAdmin(fixture, `${suffix}-adopter`);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const original = await reserveTextbookImport(
      originalActor.client,
      service,
      originalActor.userId,
      input,
      `legacy-${suffix}`,
    );
    const madeLegacy = await service.from("textbook_files").update({
      upload_state: "adoption_required",
      reservation_actor_user_id: null,
    }).eq("id", original.fileId);
    if (madeLegacy.error) throw madeLegacy.error;

    await expect(renewTextbookImportUpload(service, originalActor.userId, original.fileId))
      .rejects.toMatchObject({ code: "invalid_file" });
    await adoptLegacyTextbookReservation(adoptingActor.userId, original.fileId);
    await abandonTextbookReservation(adoptingActor.userId, original.fileId, "operator_cancelled");
    const replacement = await reserveTextbookImport(
      adoptingActor.client,
      service,
      adoptingActor.userId,
      input,
      `replacement-${suffix}`,
    );

    const rows = await service.from("textbook_files")
      .select("id, sha256, upload_state, reservation_actor_user_id, adopted_by_user_id, abandoned_by_user_id, abandonment_reason")
      .eq("sha256", input.sha256).order("created_at");
    if (rows.error) throw rows.error;
    expect(rows.data).toEqual([
      expect.objectContaining({
        id: original.fileId,
        upload_state: "abandoned",
        reservation_actor_user_id: adoptingActor.userId,
        adopted_by_user_id: adoptingActor.userId,
        abandoned_by_user_id: adoptingActor.userId,
        abandonment_reason: "operator_cancelled",
      }),
      expect.objectContaining({ id: replacement.fileId, upload_state: "reserved" }),
    ]);
  });

  it("uses the database clock to expire a locked reservation before renewal or completion", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `expiry-${suffix}`);
    const expired = await service.from("textbook_files")
      .update({
        created_at: new Date(Date.now() - 48 * 60 * 60_000).toISOString(),
        reservation_expires_at: new Date(Date.now() - 24 * 60 * 60_000).toISOString(),
      })
      .eq("id", reserved.fileId);
    if (expired.error) throw expired.error;

    await expect(renewTextbookImportUpload(service, actor.userId, reserved.fileId))
      .rejects.toMatchObject({ code: "reservation_expired" });
    await expect(completeTextbookImport(service, reserved.fileId, actor.userId))
      .rejects.toMatchObject({ code: "reservation_expired" });

    const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await database.connect();
    try {
      await expect(reconcileExpiredTextbookReservations(database, { apply: true, limit: 10 }))
        .resolves.toMatchObject({ candidates: expect.arrayContaining([reserved.fileId]), abandoned: expect.arrayContaining([reserved.fileId]) });
    } finally {
      await database.end();
    }
    const stored = await service.from("textbook_files")
      .select("upload_state, abandoned_at, abandonment_reason, error_code")
      .eq("id", reserved.fileId).single();
    if (stored.error) throw stored.error;
    expect(stored.data).toMatchObject({
      upload_state: "abandoned",
      abandoned_at: expect.any(String),
      abandonment_reason: "reservation_expired",
      error_code: "reservation_expired",
    });
    await expect(completeTextbookImport(service, reserved.fileId, actor.userId))
      .rejects.toMatchObject({ code: "reservation_abandoned" });
  });

  it("reserves an immutable private upload path and returns only its signed token", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);

    expect(reserved).toMatchObject({
      fileId: expect.any(String),
      editionId: expect.any(String),
      storagePath: expect.stringMatching(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+\.pdf$/),
      uploadToken: expect.any(String),
      uploadExpiresAt: expect.any(String),
      canComplete: false,
    });
    expect(Object.keys(reserved).sort()).toEqual(["canComplete", "editionId", "fileId", "storagePath", "uploadExpiresAt", "uploadToken"]);
    const bucket = await service.storage.getBucket("textbooks");
    expect(bucket.error).toBeNull();
    expect(bucket.data?.public).toBe(false);
    expect(bucket.data?.allowed_mime_types).toEqual(["application/pdf", "image/png"]);
  });

  it("rejects the same SHA-256 without creating a second file row", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    const first = await reserveTextbookImport(actor.client, service, actor.userId, input, `first-${suffix}`);
    fixture.storagePaths.push(first.storagePath);
    await expect(reserveTextbookImport(actor.client, service, actor.userId, input, `second-${suffix}`)).rejects.toMatchObject({
      code: "duplicate_file",
    });

    const files = await service.from("textbook_files").select("id").eq("sha256", input.sha256);
    expect(files.error).toBeNull();
    expect(files.data).toHaveLength(1);
  });

  it("replays a lost reservation response and renews an expired token without new rows", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    const reservationKey = `reservation-${crypto.randomUUID()}`;
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    const first = await reserveTextbookImport(actor.client, service, actor.userId, input, reservationKey);
    fixture.storagePaths.push(first.storagePath);
    const replay = await reserveTextbookImport(actor.client, service, actor.userId, input, reservationKey);
    const renewed = await renewTextbookImportUpload(service, actor.userId, first.fileId);

    expect(replay).toMatchObject({ editionId: first.editionId, fileId: first.fileId, storagePath: first.storagePath });
    expect(renewed).toMatchObject({ editionId: first.editionId, fileId: first.fileId, storagePath: first.storagePath });
    expect("uploadToken" in replay && replay.uploadToken).toEqual(expect.any(String));
    expect("uploadToken" in renewed && renewed.uploadToken).toEqual(expect.any(String));
    const files = await service.from("textbook_files").select("id, reservation_key").eq("sha256", input.sha256);
    expect(files.data).toEqual([{ id: first.fileId, reservation_key: reservationKey }]);
  });

  it("serializes concurrent first-use idempotency keys to one recoverable reservation", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    const reservationKey = `concurrent-${crypto.randomUUID()}`;
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    const [first, second] = await Promise.all([
      reserveTextbookImport(actor.client, service, actor.userId, input, reservationKey),
      reserveTextbookImport(actor.client, service, actor.userId, input, reservationKey),
    ]);
    fixture.storagePaths.push(first.storagePath);
    expect(second).toMatchObject({ editionId: first.editionId, fileId: first.fileId, storagePath: first.storagePath });
    const files = await service.from("textbook_files").select("id").eq("sha256", input.sha256);
    expect(files.data).toHaveLength(1);
  });

  it("rejects a missing service-layer idempotency key before reserving rows", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    await expect(reserveTextbookImport(actor.client, service, actor.userId, input, ""))
      .rejects.toMatchObject({ code: "invalid_file" });
    const series = await service.from("textbook_series").select("id").eq("slug", input.manifest.seriesSlug);
    expect(series.data).toEqual([]);
  });

  it("rejects reuse of an idempotency key when any canonical request field changes", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    const reservationKey = `reservation-${crypto.randomUUID()}`;
    fixture.seriesSlugs.push(input.manifest.seriesSlug);

    const first = await reserveTextbookImport(actor.client, service, actor.userId, input, reservationKey);
    fixture.storagePaths.push(first.storagePath);
    await expect(reserveTextbookImport(actor.client, service, actor.userId, {
      ...input,
      originalFilename: `changed-${suffix}.pdf`,
    }, reservationKey)).rejects.toMatchObject({ code: "idempotency_conflict" });
    expect(textbookImportErrorStatus("idempotency_conflict")).toBe(409);
  });

  it("recovers the same reservation after signing failure and returns identifiers in batch errors", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    const reservationKey = `reservation-${crypto.randomUUID()}`;
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    let failSigning = true;
    const storage = {
      storage: {
        getBucket: async () => ({ data: { public: false, allowed_mime_types: ["application/pdf", "image/png"], file_size_limit: 67_108_864 }, error: null }),
        createBucket: async () => ({ data: null, error: null }),
        updateBucket: async () => ({ data: null, error: null }),
        from: () => ({
          createSignedUploadUrl: async () => failSigning
            ? { data: null, error: new Error("signing unavailable") }
            : { data: { token: "renewed-token" }, error: null },
          exists: async () => ({ data: false, error: null }),
        }),
      },
    } as unknown as TextbookStorageService;

    const failed = await reserveTextbookImport(actor.client, storage, actor.userId, input, reservationKey);
    expect(failed).toMatchObject({ error: "signed_upload_failed", fileId: expect.any(String), editionId: expect.any(String) });
    const stored = await service.from("textbook_files").select("id, edition_id, storage_path, extraction_status, error_code").eq("sha256", input.sha256).single();
    expect(stored.data).toMatchObject({ extraction_status: "pending", error_code: "signed_upload_failed" });
    failSigning = false;
    const recovered = await reserveTextbookImport(actor.client, storage, actor.userId, input, reservationKey);
    fixture.storagePaths.push(recovered.storagePath);
    expect(recovered).toMatchObject({
      fileId: stored.data!.id,
      editionId: stored.data!.edition_id,
      storagePath: stored.data!.storage_path,
      uploadToken: "renewed-token",
    });
  });

  it("preflights the whole batch so one invalid row reserves zero database rows", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const rows = [makeInput(`${suffix}-a`), makeInput(`${suffix}-b`), makeInput(`${suffix}-c`)];
    rows[1] = { ...rows[1]!, manifest: { ...rows[1]!.manifest, subjectSlug: "khong-ton-tai" } };
    fixture.seriesSlugs.push(...rows.map((row) => row.manifest.seriesSlug));

    await expect(reserveTextbookImportBatch(actor.client, service, actor.userId, rows, `batch-${suffix}`)).rejects.toMatchObject({
      code: "unknown_subject",
    });

    const series = await service.from("textbook_series").select("id").in("slug", fixture.seriesSlugs);
    expect(series.error).toBeNull();
    expect(series.data).toEqual([]);
  });

  it("binds a batch idempotency key to the complete ordered row set", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const rows = [makeInput(`${suffix}-a`), makeInput(`${suffix}-b`)];
    const appended = [...rows, makeInput(`${suffix}-c`)];
    const batchKey = `batch-${crypto.randomUUID()}`;
    fixture.seriesSlugs.push(...appended.map((row) => row.manifest.seriesSlug));

    const first = await reserveTextbookImportBatch(actor.client, service, actor.userId, rows, batchKey);
    fixture.storagePaths.push(...first.items.map((item) => item.storagePath));
    await expect(reserveTextbookImportBatch(actor.client, service, actor.userId, appended, batchKey))
      .rejects.toMatchObject({ code: "idempotency_conflict" });

    const files = await service.from("textbook_files").select("id").in("sha256", appended.map((row) => row.sha256));
    expect(files.data).toHaveLength(2);
  });

  it("keeps committed audit rows and fails only the row whose signed token cannot be created", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const rows = [makeInput(`${suffix}-a`), makeInput(`${suffix}-b`), makeInput(`${suffix}-c`)];
    fixture.seriesSlugs.push(...rows.map((row) => row.manifest.seriesSlug));
    let signedCount = 0;
    const storageFailure = {
      storage: {
        getBucket: async () => ({ data: { public: false, allowed_mime_types: ["application/pdf", "image/png"], file_size_limit: 67_108_864 }, error: null }),
        createBucket: async () => ({ data: null, error: null }),
        updateBucket: async () => ({ data: null, error: null }),
        from: () => ({
          createSignedUploadUrl: async (path: string) => {
            signedCount += 1;
            return signedCount === 2
              ? { data: null, error: new Error("signing unavailable") }
              : { data: { path, signedUrl: "https://storage.invalid", token: `token-${signedCount}` }, error: null };
          },
          exists: async () => ({ data: false, error: null }),
        }),
      },
    } as unknown as TextbookStorageService;

    const result = await reserveTextbookImportBatch(actor.client, storageFailure, actor.userId, rows, `batch-${suffix}`);
    const successfulPaths = result.items.flatMap((item) => ("storagePath" in item ? [item.storagePath] : []));
    fixture.storagePaths.push(...successfulPaths);

    expect(result.items).toHaveLength(3);
    expect(result.items[1]).toMatchObject({
      error: "signed_upload_failed",
      editionId: expect.any(String),
      fileId: expect.any(String),
      storagePath: expect.any(String),
    });
    const files = await service
      .from("textbook_files")
      .select("sha256, extraction_status, error_code")
      .in("sha256", rows.map((row) => row.sha256))
      .order("sha256");
    expect(files.error).toBeNull();
    expect(files.data).toHaveLength(3);
    expect(files.data?.filter((row) => row.error_code === "signed_upload_failed")).toEqual([
      expect.objectContaining({ extraction_status: "pending" }),
    ]);
  });

  it("fails closed and records the file when the existing textbook bucket is public", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const publicBucket = {
      storage: {
        getBucket: async () => ({ data: { public: true, allowed_mime_types: ["application/pdf", "image/png"] }, error: null }),
        createBucket: async () => ({ data: null, error: null }),
        from: () => ({
          createSignedUploadUrl: async () => {
            throw new Error("must not sign into a public bucket");
          },
          exists: async () => ({ data: false, error: null }),
        }),
      },
    } as unknown as TextbookStorageService;

    await expect(reserveTextbookImport(actor.client, publicBucket, actor.userId, input, `reservation-${suffix}`)).rejects.toMatchObject({
      code: "internal_error",
    });
    const file = await service
      .from("textbook_files")
      .select("extraction_status, error_code")
      .eq("sha256", input.sha256)
      .single();
    expect(file.error).toBeNull();
    expect(file.data).toEqual({ extraction_status: "pending", error_code: null });
  });

  it("returns per-row failures and records every file when batch bucket validation fails", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const rows = [makeInput(`${suffix}-a`), makeInput(`${suffix}-b`)];
    fixture.seriesSlugs.push(...rows.map((row) => row.manifest.seriesSlug));
    const publicBucket = {
      storage: {
        getBucket: async () => ({ data: { public: true, allowed_mime_types: ["application/pdf", "image/png"] }, error: null }),
        createBucket: async () => ({ data: null, error: null }),
        from: () => ({
          createSignedUploadUrl: async () => {
            throw new Error("must not sign into a public bucket");
          },
          exists: async () => ({ data: false, error: null }),
        }),
      },
    } as unknown as TextbookStorageService;

    await expect(
      reserveTextbookImportBatch(actor.client, publicBucket, actor.userId, rows, `batch-${suffix}`),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({ error: "signed_upload_failed", editionId: expect.any(String), fileId: expect.any(String) }),
        expect.objectContaining({ error: "signed_upload_failed", editionId: expect.any(String), fileId: expect.any(String) }),
      ],
    });
    const files = await service
      .from("textbook_files")
      .select("extraction_status, error_code")
      .in("sha256", rows.map((row) => row.sha256));
    expect(files.error).toBeNull();
    expect(files.data).toEqual([
      { extraction_status: "pending", error_code: "signed_upload_failed" },
      { extraction_status: "pending", error_code: "signed_upload_failed" },
    ]);
  });

  it("rejects completion when the exact reserved object is absent", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);

    await expect(completeTextbookImport(service, reserved.fileId, actor.userId)).rejects.toMatchObject({
      code: "upload_missing",
    });
    const runs = await service.from("textbook_ingestion_runs").select("id").eq("file_id", reserved.fileId);
    expect(runs.data).toEqual([]);
  });

  it("rejects completion when Storage metadata does not match the reserved byte size", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);
    const uploaded = await service.storage.from("textbooks").upload(
      reserved.storagePath,
      Buffer.alloc(input.sizeBytes - 1, 1),
      { contentType: "application/pdf", upsert: false },
    );
    expect(uploaded.error).toBeNull();

    await expect(completeTextbookImport(service, reserved.fileId, actor.userId)).rejects.toMatchObject({
      code: "upload_metadata_mismatch",
    });
    const runs = await service.from("textbook_ingestion_runs").select("id").eq("file_id", reserved.fileId);
    expect(runs.data).toEqual([]);
  });

  it("does not mark an existing wrong-size object complete during token renewal", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);
    const uploaded = await service.storage.from("textbooks").upload(
      reserved.storagePath,
      Buffer.alloc(input.sizeBytes - 1, 1),
      { contentType: "application/pdf", upsert: false },
    );
    expect(uploaded.error).toBeNull();

    await expect(renewTextbookImportUpload(service, actor.userId, reserved.fileId))
      .rejects.toMatchObject({ code: "upload_metadata_mismatch" });
    const file = await service.from("textbook_files").select("upload_state, uploaded_at").eq("id", reserved.fileId).single();
    expect(file.data).toEqual({ upload_state: "reserved", uploaded_at: null });
  });

  it("completes idempotently with one stable BullMQ job and one ingestion run", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);
    const pdfBytes = Buffer.alloc(input.sizeBytes, 0);
    pdfBytes.set([0x25, 0x50, 0x44, 0x46]);
    const uploaded = await service.storage
      .from("textbooks")
      .upload(reserved.storagePath, pdfBytes, {
        contentType: "application/pdf",
        upsert: false,
      });
    expect(uploaded.error).toBeNull();

    const detachedTestDispatcher = { dispatchOutbox: async () => undefined };
    const first = await completeTextbookImport(service, reserved.fileId, actor.userId, detachedTestDispatcher);
    const second = await completeTextbookImport(service, reserved.fileId, actor.userId, detachedTestDispatcher);
    const jobId = `ingest:${reserved.fileId}:textbook-ingest-v1`;
    const bullJobId = jobId.replace(/:/g, "__");
    fixture.jobIds.push(bullJobId);

    expect(second).toEqual(first);
    expect(first.ingestionRunId).toEqual(expect.any(String));
    const runs = await service
      .from("textbook_ingestion_runs")
      .select("id, job_id")
      .eq("file_id", reserved.fileId);
    expect(runs.error).toBeNull();
    expect(runs.data).toEqual([{ id: first.ingestionRunId, job_id: jobId }]);
    await reconcileTextbookOutbox();
    const job = await getQueue(QUEUE.textbookIngest).getJob(bullJobId);
    expect(job?.data).toEqual({
      fileId: reserved.fileId,
      ingestionRunId: first.ingestionRunId,
      pipelineVersion: "textbook-ingest-v1",
    });

    const completed = await service
      .from("textbook_ingestion_runs")
      .update({ status: "cancelled", stage: "cancelled", completed_at: new Date().toISOString() })
      .eq("id", first.ingestionRunId);
    expect(completed.error).toBeNull();
    await job?.remove();

    await expect(completeTextbookImport(service, reserved.fileId, actor.userId, detachedTestDispatcher)).resolves.toEqual(first);
    expect(await getQueue(QUEUE.textbookIngest).getJob(bullJobId)).toBeUndefined();
  });

  it("returns after the database commit when Redis dispatch hangs and leaves a recoverable durable outbox", async () => {
    const fixture = newFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const actor = await makeContentAdmin(fixture, suffix);
    const input = makeInput(suffix);
    fixture.seriesSlugs.push(input.manifest.seriesSlug);
    const reserved = await reserveTextbookImport(actor.client, service, actor.userId, input, `reservation-${suffix}`);
    fixture.storagePaths.push(reserved.storagePath);
    const pdfBytes = Buffer.alloc(input.sizeBytes, 0);
    pdfBytes.set([0x25, 0x50, 0x44, 0x46]);
    const uploaded = await service.storage.from("textbooks").upload(reserved.storagePath, pdfBytes, {
      contentType: "application/pdf",
      upsert: false,
    });
    expect(uploaded.error).toBeNull();

    let dispatchStarted = false;
    const neverSettles = new Promise<void>(() => undefined);
    const startedAt = performance.now();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const completion = await Promise.race([
      completeTextbookImport(service, reserved.fileId, actor.userId, {
        dispatchOutbox: () => {
          dispatchStarted = true;
          return neverSettles;
        },
        logDispatchFailure: vi.fn(),
      }),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error("import_completion_blocked_on_redis")), 250);
      }),
    ]).finally(() => clearTimeout(timeout));
    expect(dispatchStarted).toBe(true);
    expect(performance.now() - startedAt).toBeLessThan(250);
    expect(completion.ingestionRunId).toEqual(expect.any(String));

    const pending = await service.from("textbook_job_outbox")
      .select("status, dispatch_attempts")
      .eq("ingestion_run_id", completion.ingestionRunId)
      .eq("job_kind", "ingest")
      .single();
    expect(pending.error).toBeNull();
    expect(pending.data).toEqual({ status: "pending", dispatch_attempts: 0 });

    const logDispatchFailure = vi.fn();
    await completeTextbookImport(service, reserved.fileId, actor.userId, {
      dispatchOutbox: async () => {
        throw new Error("raw Redis connection detail must not reach the log");
      },
      logDispatchFailure,
    });
    await vi.waitFor(() => {
      expect(logDispatchFailure).toHaveBeenCalledWith("textbook_outbox_dispatch_failed");
    });

    const bullJobId = `ingest__${reserved.fileId}__textbook-ingest-v1`;
    fixture.jobIds.push(bullJobId);
    await reconcileTextbookOutbox();
    const recovered = await service.from("textbook_job_outbox")
      .select("status")
      .eq("ingestion_run_id", completion.ingestionRunId)
      .eq("job_kind", "ingest")
      .single();
    expect(recovered.data).toEqual({ status: "dispatched" });
    expect(await getQueue(QUEUE.textbookIngest).getJob(bullJobId)).toBeDefined();
  });
});

describe("textbook import HTTP error contract", () => {
  it.each([
    ["unauthorized", 401],
    ["forbidden", 403],
    ["invalid_manifest", 400],
    ["invalid_file", 400],
    ["unknown_subject", 400],
    ["duplicate_file", 409],
    ["upload_missing", 409],
    ["internal_error", 500],
  ] as const)("maps %s to %i", (code, status) => {
    expect(textbookImportErrorStatus(code)).toBe(status);
  });
});
