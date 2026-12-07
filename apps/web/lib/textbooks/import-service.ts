import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  educationLevelForGrade,
  parseTextbookImportBatch,
  type EducationLevelCode,
  type ReserveTextbookImportInput,
  TEXTBOOK_RESOURCE_LIMITS,
} from "@soanday/domain";
import { enqueueTextbookJob, isTextbookPermanentFailureCode } from "@soanday/db";
import { reconcileTextbookOutbox } from "./job-dispatch.js";
import { withTextbookTransaction } from "./postgres.js";

const TEXTBOOK_BUCKET = "textbooks";
const TEXTBOOK_BUCKET_MIME_TYPES = ["application/pdf", "image/png"] as const;
const PIPELINE_VERSION = "textbook-ingest-v1" as const;

export type TextbookImportErrorCode =
  | "invalid_manifest"
  | "invalid_file"
  | "unknown_subject"
  | "duplicate_file"
  | "idempotency_conflict"
  | "upload_missing"
  | "upload_metadata_mismatch"
  | "reservation_expired"
  | "reservation_adoption_required"
  | "reservation_abandoned"
  | "internal_error";

export type TextbookHttpErrorCode = TextbookImportErrorCode | "unauthorized" | "forbidden";

export class TextbookImportError extends Error {
  readonly code: TextbookImportErrorCode;

  constructor(code: TextbookImportErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookImportError";
    this.code = code;
  }
}

export interface ReservedTextbookImport {
  editionId: string;
  fileId: string;
  storagePath: string;
  uploadToken: string;
  uploadExpiresAt: string;
  canComplete: false;
}

export type RecoverableTextbookImport = ReservedRow & { error: "signed_upload_failed"; canComplete: false };
export type UploadedTextbookImport = ReservedRow & { canComplete: true };
export type TextbookImportBatchItem = ReservedTextbookImport | RecoverableTextbookImport;

export type TextbookStorageService = Pick<SupabaseClient, "storage">;

export interface CompleteTextbookImportDependencies {
  /** Test seam for the detached best-effort fast path; durable outbox is authoritative. */
  dispatchOutbox?: () => Promise<void>;
  logDispatchFailure?: (reasonCode: "textbook_outbox_dispatch_failed") => void;
}

interface PreparedImport {
  input: ReserveTextbookImportInput;
  subjectId: string;
  educationLevelCode: EducationLevelCode;
  safeFilename: string;
  reservationFingerprint: string;
}

interface ReservedRow {
  editionId: string;
  fileId: string;
  storagePath: string;
}

export function textbookImportErrorStatus(code: TextbookHttpErrorCode): number {
  switch (code) {
    case "unauthorized":
      return 401;
    case "forbidden":
      return 403;
    case "invalid_manifest":
    case "invalid_file":
    case "unknown_subject":
      return 400;
    case "duplicate_file":
    case "idempotency_conflict":
    case "upload_missing":
    case "upload_metadata_mismatch":
    case "reservation_expired":
    case "reservation_adoption_required":
    case "reservation_abandoned":
      return 409;
    case "internal_error":
      return 500;
  }
}

export async function reserveTextbookImport(
  db: SupabaseClient,
  service: TextbookStorageService,
  actorUserId: string,
  input: unknown,
  reservationKey: string,
): Promise<ReservedTextbookImport | RecoverableTextbookImport> {
  const parsed = parseReservationRows([input]);
  const prepared = await prepareRows(db, parsed);
  const [reserved] = await reserveRows(actorUserId, prepared, [normalizeReservationKey(reservationKey)]);
  if (!reserved) throw new TextbookImportError("internal_error");

  await ensurePrivateTextbookBucket(service);
  try {
    const issuedAt = await databaseClockNow();
    const uploadToken = await createUploadToken(service, reserved.storagePath);
    const uploadExpiresAt = await markUploadTokenIssued(reserved.fileId, actorUserId, issuedAt);
    return { ...reserved, uploadToken, uploadExpiresAt, canComplete: false };
  } catch (error) {
    await markSignedUploadFailed([reserved.fileId]);
    return { ...reserved, error: "signed_upload_failed", canComplete: false };
  }
}

export async function reserveTextbookImportBatch(
  db: SupabaseClient,
  service: TextbookStorageService,
  actorUserId: string,
  input: unknown,
  reservationKey: string,
): Promise<{ items: TextbookImportBatchItem[] }> {
  const parsed = parseReservationRows(input);
  const preparedRows = await prepareRows(db, parsed);
  const batchFingerprint = createHash("sha256")
    .update(JSON.stringify(preparedRows.map((row) => row.reservationFingerprint)))
    .digest("hex");
  const prepared = preparedRows.map((row, index) => ({
    ...row,
    reservationFingerprint: createHash("sha256")
      .update(`${batchFingerprint}:${index}:${row.reservationFingerprint}`)
      .digest("hex"),
  }));
  const baseKey = normalizeReservationKey(reservationKey);
  const baseHash = createHash("sha256").update(baseKey).digest("hex");
  const keys = prepared.map((_row, index) => `batch:${baseHash}:${index}`);
  const reserved = await reserveRows(actorUserId, prepared, keys);
  try {
    await ensurePrivateTextbookBucket(service);
  } catch {
    await markSignedUploadFailed(reserved.map((row) => row.fileId));
    return { items: reserved.map((row) => ({ ...row, error: "signed_upload_failed" as const, canComplete: false as const })) };
  }

  const items: TextbookImportBatchItem[] = [];
  for (const row of reserved) {
    try {
      const issuedAt = await databaseClockNow();
      const uploadToken = await createUploadToken(service, row.storagePath);
      const uploadExpiresAt = await markUploadTokenIssued(row.fileId, actorUserId, issuedAt);
      items.push({ ...row, uploadToken, uploadExpiresAt, canComplete: false });
    } catch {
      await markSignedUploadFailed([row.fileId]);
      items.push({ ...row, error: "signed_upload_failed", canComplete: false });
    }
  }
  return { items };
}

export async function completeTextbookImport(
  service: SupabaseClient,
  fileId: string,
  actorUserId: string,
  dependencies: CompleteTextbookImportDependencies = {},
): Promise<{ ingestionRunId: string }> {
  if (!isUuid(fileId) || !isUuid(actorUserId)) throw new TextbookImportError("invalid_file");
  await ensurePrivateTextbookBucket(service);

  const fileResult = await service
    .from("textbook_files")
    .select("id, edition_id, storage_path, mime_type, size_bytes, upload_state, reservation_expires_at")
    .eq("id", fileId)
    .eq("reservation_actor_user_id", actorUserId)
    .maybeSingle();
  if (fileResult.error) throw new TextbookImportError("internal_error", { cause: fileResult.error });
  if (!fileResult.data) throw new TextbookImportError("invalid_file");
  if (fileResult.data.upload_state === "abandoned") throw new TextbookImportError("reservation_abandoned");
  if (fileResult.data.upload_state === "adoption_required") throw new TextbookImportError("reservation_adoption_required");

  const { edition_id: editionId, storage_path: storagePath } = fileResult.data;
  if (!isReservedTextbookStoragePath(storagePath, editionId, fileId)) {
    throw new TextbookImportError("internal_error");
  }

  const jobId = `ingest:${fileId}:${PIPELINE_VERSION}`;
  const completion = await withTextbookTransaction(async (client) => {
    const locked = await client.query<{
      edition_id: string; storage_path: string; mime_type: string; size_bytes: string;
      reservation_actor_user_id: string | null; upload_state: string; reservation_expired: boolean;
    }>(
      `select edition_id, storage_path, mime_type, size_bytes, reservation_actor_user_id, upload_state,
              reservation_expires_at <= clock_timestamp() as reservation_expired
         from textbook_files
        where id = $1
        for update`,
      [fileId],
    );
    const current = locked.rows[0];
    if (!current || current.reservation_actor_user_id !== actorUserId) throw new TextbookImportError("invalid_file");
    if (current.upload_state === "adoption_required") throw new TextbookImportError("reservation_adoption_required");
    if (current.upload_state === "abandoned") throw new TextbookImportError("reservation_abandoned");
    if (current.upload_state === "reserved" && current.reservation_expired) throw new TextbookImportError("reservation_expired");
    if (!['reserved', 'uploaded'].includes(current.upload_state)
      || current.edition_id !== editionId || current.storage_path !== storagePath) throw new TextbookImportError("internal_error");
    const currentSizeBytes = Number(current.size_bytes);
    if (current.mime_type !== "application/pdf" || !Number.isSafeInteger(currentSizeBytes)
      || currentSizeBytes < 1 || currentSizeBytes > TEXTBOOK_RESOURCE_LIMITS.sourceBytes) {
      throw new TextbookImportError("upload_metadata_mismatch");
    }
    await client.query(
      `select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('textbooks:' || $1::text, 0))`,
      [storagePath],
    );
    const finalInfo = await service.storage.from(TEXTBOOK_BUCKET).info(storagePath);
    if (!finalInfo.data) throw new TextbookImportError("upload_missing");
    if (finalInfo.data.contentType !== current.mime_type || finalInfo.data.size !== currentSizeBytes) {
      throw new TextbookImportError("upload_metadata_mismatch");
    }

    const inserted = await client.query<{ id: string }>(
      `insert into textbook_ingestion_runs
         (file_id, pipeline_version, status, stage, job_id)
       values ($1, $2, 'queued', 'queued', $3)
       on conflict (job_id) do nothing
       returning id`,
      [fileId, PIPELINE_VERSION, jobId],
    );
    let runId = inserted.rows[0]?.id;
    const isNew = Boolean(runId);
    if (!runId) {
      const existing = await client.query<{
        id: string;
        file_id: string;
        status: string;
        stage: string;
        error_code: string | null;
        ingest_attempt_count: number;
      }>(
        `select id, file_id, status, stage, error_code, ingest_attempt_count
           from textbook_ingestion_runs where job_id = $1`,
        [jobId],
      );
      const run = existing.rows[0];
      if (!run || run.file_id !== fileId) throw new TextbookImportError("internal_error");
      runId = run.id;
      const ingestRetryable = run.status === "queued"
        || (run.status === "failed" && run.stage === "failed"
          && run.ingest_attempt_count < 3
          && !isTextbookPermanentFailureCode(run.error_code ?? ""));
      if (!ingestRetryable) return { ingestionRunId: runId, shouldDispatch: false };
      await enqueueTextbookJob(client, {
        aggregateId: runId,
        jobKind: "ingest",
        jobId,
        payload: { fileId, ingestionRunId: runId, pipelineVersion: PIPELINE_VERSION },
      });
      return { ingestionRunId: runId, shouldDispatch: true };
    }

    if (isNew) {
      await client.query(
        `update textbook_files
            set extraction_status = 'extracting',
                upload_state = 'uploaded',
                uploaded_at = coalesce(uploaded_at, now()),
                error_code = null,
                current_ingestion_run_id = $1
          where id = $2`,
        [runId, fileId],
      );
      await client.query(
        `update textbook_editions
            set content_status = 'processing',
                active_ingestion_run_id = $1
          where id = $2`,
        [runId, editionId],
      );
    }
    await enqueueTextbookJob(client, {
      aggregateId: runId,
      jobKind: "ingest",
      jobId,
      payload: { fileId, ingestionRunId: runId, pipelineVersion: PIPELINE_VERSION },
    });
    return { ingestionRunId: runId, shouldDispatch: true };
  });

  if (completion.shouldDispatch) {
    const dispatch = dependencies.dispatchOutbox ?? reconcileTextbookOutbox;
    const logFailure = dependencies.logDispatchFailure ?? (() => {
      console.warn("[textbook-import] textbook_outbox_dispatch_failed");
    });
    void Promise.resolve().then(dispatch).catch(() => logFailure("textbook_outbox_dispatch_failed"));
  }
  return { ingestionRunId: completion.ingestionRunId };
}

export async function renewTextbookImportUpload(
  service: SupabaseClient,
  actorUserId: string,
  fileId: string,
): Promise<ReservedTextbookImport | UploadedTextbookImport> {
  if (!isUuid(actorUserId) || !isUuid(fileId)) throw new TextbookImportError("invalid_file");
  await ensurePrivateTextbookBucket(service);
  const reserved = await withTextbookTransaction(async (client) => {
    const result = await client.query<ReservedRow & {
      expectedMimeType: string; expectedSizeBytes: number | string; uploadState: string; reservationExpired: boolean;
    }>(
      `select file.id as "fileId", file.edition_id as "editionId", file.storage_path as "storagePath",
              file.mime_type as "expectedMimeType", file.size_bytes as "expectedSizeBytes",
              file.upload_state as "uploadState",
              file.reservation_expires_at <= clock_timestamp() as "reservationExpired"
         from textbook_files file
         left join textbook_ingestion_runs run on run.file_id = file.id
        where file.id = $1
          and file.reservation_actor_user_id = $2
          and file.abandoned_at is null
          and run.id is null
        for update of file`,
      [fileId, actorUserId],
    );
    const row = result.rows[0];
    if (!row) throw new TextbookImportError("invalid_file");
    if (row.uploadState === "abandoned") throw new TextbookImportError("reservation_abandoned");
    if (row.uploadState === "adoption_required") throw new TextbookImportError("reservation_adoption_required");
    if (row.uploadState !== "reserved") throw new TextbookImportError("invalid_file");
    if (row.reservationExpired) throw new TextbookImportError("reservation_expired");
    return row;
  });
  if (!isReservedTextbookStoragePath(reserved.storagePath, reserved.editionId, reserved.fileId)) {
    throw new TextbookImportError("internal_error");
  }
  const { expectedMimeType, expectedSizeBytes: expectedSize, uploadState: _uploadState,
    reservationExpired: _reservationExpired, ...reservation } = reserved;
  const info = await service.storage.from(TEXTBOOK_BUCKET).info(reserved.storagePath);
  if (info.data) {
    const expectedSizeBytes = Number(expectedSize);
    if (
      expectedMimeType !== "application/pdf"
      || info.data.contentType !== expectedMimeType
      || info.data.size !== expectedSizeBytes
      || !Number.isSafeInteger(expectedSizeBytes)
      || expectedSizeBytes < 1
      || expectedSizeBytes > TEXTBOOK_RESOURCE_LIMITS.sourceBytes
    ) {
      throw new TextbookImportError("upload_metadata_mismatch");
    }
    await markUploadPresent(reserved.fileId, actorUserId);
    return { ...reservation, canComplete: true };
  }
  if (info.error && !isStorageNotFound(info.error)) {
    throw new TextbookImportError("internal_error", { cause: info.error });
  }
  const issuedAt = await databaseClockNow();
  const uploadToken = await createUploadToken(service, reserved.storagePath);
  const uploadExpiresAt = await markUploadTokenIssued(reserved.fileId, actorUserId, issuedAt);
  return { ...reservation, uploadToken, uploadExpiresAt, canComplete: false };
}

export async function adoptLegacyTextbookReservation(actorUserId: string, fileId: string): Promise<void> {
  if (!isUuid(actorUserId) || !isUuid(fileId)) throw new TextbookImportError("invalid_file");
  await withTextbookTransaction(async (client) => {
    const adopted = await client.query(
      `update textbook_files
          set upload_state = 'reserved', reservation_actor_user_id = $2,
              adopted_at = clock_timestamp(), adopted_by_user_id = $2,
              reservation_expires_at = clock_timestamp() + interval '24 hours',
              error_code = null
        where id = $1 and upload_state = 'adoption_required'
          and reservation_actor_user_id is null and current_ingestion_run_id is null
          and not exists (select 1 from textbook_ingestion_runs run where run.file_id = textbook_files.id)
        returning id`,
      [fileId, actorUserId],
    );
    if (adopted.rowCount !== 1) throw new TextbookImportError("reservation_adoption_required");
  });
}

export async function abandonTextbookReservation(
  actorUserId: string,
  fileId: string,
  reason = "cancelled_by_actor",
): Promise<void> {
  if (!isUuid(actorUserId) || !isUuid(fileId) || !/^[a-z][a-z0-9_]{2,63}$/u.test(reason)) {
    throw new TextbookImportError("invalid_file");
  }
  await withTextbookTransaction(async (client) => {
    const abandoned = await client.query(
      `update textbook_files
          set upload_state = 'abandoned', abandoned_at = clock_timestamp(),
              abandoned_by_user_id = $2, abandonment_reason = $3,
              upload_token_issued_at = null, upload_token_expires_at = null,
              upload_token_issue_count = 0, error_code = 'reservation_abandoned'
        where id = $1 and reservation_actor_user_id = $2 and upload_state = 'reserved'
          and current_ingestion_run_id is null
          and not exists (select 1 from textbook_ingestion_runs run where run.file_id = textbook_files.id)
        returning id`,
      [fileId, actorUserId, reason],
    );
    if (abandoned.rowCount !== 1) throw new TextbookImportError("reservation_abandoned");
  });
}

function parseReservationRows(input: unknown): ReserveTextbookImportInput[] {
  try {
    return parseTextbookImportBatch(input);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = /filename|size|sha-?256/i.test(message) ? "invalid_file" : "invalid_manifest";
    throw new TextbookImportError(code, { cause: error });
  }
}

async function prepareRows(db: SupabaseClient, rows: ReserveTextbookImportInput[]): Promise<PreparedImport[]> {
  if (rows.length === 0) throw new TextbookImportError("invalid_manifest");

  const subjectSlugs = [...new Set(rows.map((row) => row.manifest.subjectSlug))];
  const gradeIds = [...new Set(rows.map((row) => row.manifest.gradeId))];
  const [subjects, grades] = await Promise.all([
    db.from("subjects").select("id, slug").in("slug", subjectSlugs),
    db.from("grades").select("id, education_level_code").in("id", gradeIds),
  ]);
  if (subjects.error || grades.error) {
    throw new TextbookImportError("internal_error", { cause: subjects.error ?? grades.error });
  }

  const subjectsBySlug = new Map((subjects.data ?? []).map((row) => [row.slug as string, row.id as string]));
  const gradesById = new Map(
    (grades.data ?? []).map((row) => [Number(row.id), row.education_level_code as EducationLevelCode]),
  );

  return rows.map((input) => {
    const subjectId = subjectsBySlug.get(input.manifest.subjectSlug);
    if (!subjectId) throw new TextbookImportError("unknown_subject");
    const educationLevelCode = educationLevelForGrade(input.manifest.gradeId);
    if (gradesById.get(input.manifest.gradeId) !== educationLevelCode) {
      throw new TextbookImportError("invalid_manifest");
    }
    const safeFilename = safePdfFilename(input.originalFilename);
    const reservationFingerprint = createHash("sha256").update(JSON.stringify({
      input,
      subjectId,
      educationLevelCode,
      safeFilename,
    })).digest("hex");
    return {
      input,
      subjectId,
      educationLevelCode,
      safeFilename,
      reservationFingerprint,
    };
  });
}

async function reserveRows(actorUserId: string, rows: PreparedImport[], reservationKeys: string[]): Promise<ReservedRow[]> {
  try {
    return await withTextbookTransaction(async (client) => {
      for (const reservationKey of [...new Set(reservationKeys)].sort()) {
        await client.query(
          "select pg_advisory_xact_lock(hashtextextended($1, 0))",
          [`textbook-upload-reservation:${actorUserId}:${reservationKey}`],
        );
      }
      const existing = await client.query<{
        sha256: string;
        reservation_key: string;
        reservation_fingerprint: string;
        reservation_actor_user_id: string | null;
        extraction_status: string;
        error_code: string | null;
        run_id: string | null;
        file_id: string;
        edition_id: string;
        storage_path: string;
        upload_state: string;
        reservation_expired: boolean;
      }>(
        `select file.sha256, file.reservation_key, file.reservation_fingerprint, file.reservation_actor_user_id,
                file.extraction_status, file.error_code, run.id as run_id,
                file.id as file_id, file.edition_id, file.storage_path, file.upload_state,
                file.reservation_expires_at <= clock_timestamp() as reservation_expired
           from textbook_files file
           left join textbook_ingestion_runs run on run.file_id = file.id
          where (file.sha256 = any($1::text[]) and file.upload_state <> 'abandoned')
             or (file.reservation_actor_user_id = $2 and file.reservation_key = any($3::text[]))
          for update of file`,
        [rows.map((row) => row.input.sha256), actorUserId, reservationKeys],
      );

      const existingByKey = new Map(existing.rows.map((row) => [row.reservation_key, row]));
      const existingBySha = new Map(existing.rows.map((row) => [row.sha256, row]));

      const reserved: ReservedRow[] = [];
      for (const [index, row] of rows.entries()) {
        const key = reservationKeys[index]!;
        const replay = existingByKey.get(key);
        if (replay) {
          if (replay.reservation_actor_user_id !== actorUserId || replay.run_id) {
            throw new TextbookImportError("duplicate_file");
          }
          if (replay.upload_state === "abandoned") throw new TextbookImportError("reservation_abandoned");
          if (replay.upload_state === "adoption_required") throw new TextbookImportError("reservation_adoption_required");
          if (replay.reservation_expired) throw new TextbookImportError("reservation_expired");
          if (replay.sha256 !== row.input.sha256 || replay.reservation_fingerprint !== row.reservationFingerprint) {
            throw new TextbookImportError("idempotency_conflict");
          }
          reserved.push({ fileId: replay.file_id, editionId: replay.edition_id, storagePath: replay.storage_path });
          continue;
        }
        if (existingBySha.has(row.input.sha256)) throw new TextbookImportError("duplicate_file");
        reserved.push(await insertReservation(client, actorUserId, row, key));
      }
      return reserved;
    });
  } catch (error) {
    if (error instanceof TextbookImportError) throw error;
    if (isPgUniqueViolation(error)) throw new TextbookImportError("duplicate_file", { cause: error });
    throw new TextbookImportError("internal_error", { cause: error });
  }
}

async function insertReservation(
  client: PoolClient,
  actorUserId: string,
  prepared: PreparedImport,
  reservationKey: string,
): Promise<ReservedRow> {
  const { input, subjectId, educationLevelCode, safeFilename, reservationFingerprint } = prepared;
  const { manifest } = input;
  const insertedSeries = await client.query<{ id: string; name_vi: string; publisher_name: string; status: string }>(
    `insert into textbook_series (slug, name_vi, publisher_name)
     values ($1, $2, $3)
     on conflict (slug) do nothing
     returning id, name_vi, publisher_name, status`,
    [manifest.seriesSlug, manifest.seriesNameVi, manifest.publisherName],
  );
  const series = insertedSeries.rows[0] ?? (await client.query<{ id: string; name_vi: string; publisher_name: string; status: string }>(
    "select id, name_vi, publisher_name, status from textbook_series where slug = $1 for update",
    [manifest.seriesSlug],
  )).rows[0];
  if (!series) throw new TextbookImportError("internal_error");
  if (series.status !== "active" || series.name_vi !== manifest.seriesNameVi || series.publisher_name !== manifest.publisherName) {
    throw new TextbookImportError("idempotency_conflict");
  }
  const seriesId = series.id;

  const insertedTextbook = await client.query<{
    id: string;
    title: string;
    education_level_code: string;
    language_code: string;
  }>(
    `insert into textbooks
       (series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (series_id, grade_id, subject_id, volume, normalized_title) do nothing
     returning id, title, education_level_code, language_code`,
    [
      seriesId,
      educationLevelCode,
      manifest.gradeId,
      subjectId,
      manifest.title,
      normalizeTitle(manifest.title),
      manifest.volume,
    ],
  );
  const textbook = insertedTextbook.rows[0] ?? (await client.query<{
    id: string;
    title: string;
    education_level_code: string;
    language_code: string;
  }>(
    `select id, title, education_level_code, language_code
       from textbooks
      where series_id = $1 and grade_id = $2 and subject_id = $3
        and volume is not distinct from $4 and normalized_title = $5
      for update`,
    [seriesId, manifest.gradeId, subjectId, manifest.volume, normalizeTitle(manifest.title)],
  )).rows[0];
  if (!textbook) throw new TextbookImportError("internal_error");
  if (textbook.language_code !== "vi" || textbook.title !== manifest.title || textbook.education_level_code !== educationLevelCode) {
    throw new TextbookImportError("idempotency_conflict");
  }
  const textbookId = textbook.id;

  const editionId = randomUUID();
  const fileId = randomUUID();
  const storagePath = `${editionId}/${fileId}/${safeFilename}`;
  await client.query(
    `insert into textbook_editions
       (id, textbook_id, edition_label, publication_year, publisher_name, rights_status, created_by_user_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      editionId,
      textbookId,
      manifest.editionLabel,
      manifest.publicationYear,
      manifest.publisherName,
      manifest.rightsStatus,
      actorUserId,
    ],
  );
  await client.query(
    `insert into textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, extraction_version,
        reservation_key, reservation_fingerprint, reservation_actor_user_id, reservation_expires_at)
     values ($1, $2, $3, $4, 'application/pdf', $5, $6, $7, $8, $9, $10, now() + interval '24 hours')`,
    [fileId, editionId, storagePath, input.originalFilename, input.sizeBytes, input.sha256, PIPELINE_VERSION, reservationKey, reservationFingerprint, actorUserId],
  );
  return { editionId, fileId, storagePath };
}

async function ensurePrivateTextbookBucket(service: TextbookStorageService): Promise<void> {
  const existing = await service.storage.getBucket(TEXTBOOK_BUCKET);
  if (existing.data) {
    if (existing.data.public !== false) throw new TextbookImportError("internal_error");
    const allowedMimeTypes = [...(existing.data.allowed_mime_types ?? [])].sort();
    if (
      allowedMimeTypes.length !== TEXTBOOK_BUCKET_MIME_TYPES.length ||
      allowedMimeTypes.some((value, index) => value !== TEXTBOOK_BUCKET_MIME_TYPES[index]) ||
      Number(existing.data.file_size_limit) !== TEXTBOOK_RESOURCE_LIMITS.sourceBytes
    ) {
      throw new TextbookImportError("internal_error");
    }
    return;
  }
  if (existing.error && !isStorageNotFound(existing.error)) {
    throw new TextbookImportError("internal_error", { cause: existing.error });
  }

  const created = await service.storage.createBucket(TEXTBOOK_BUCKET, {
    public: false,
    allowedMimeTypes: [...TEXTBOOK_BUCKET_MIME_TYPES],
    fileSizeLimit: TEXTBOOK_RESOURCE_LIMITS.sourceBytes,
  });
  if (!created.error) return;

  if (!/already exists/i.test(created.error.message)) {
    throw new TextbookImportError("internal_error", { cause: created.error });
  }
  const raced = await service.storage.getBucket(TEXTBOOK_BUCKET);
  const racedMimeTypes = [...(raced.data?.allowed_mime_types ?? [])].sort();
  if (
    raced.error ||
    raced.data?.public !== false ||
    Number(raced.data?.file_size_limit) !== TEXTBOOK_RESOURCE_LIMITS.sourceBytes ||
    racedMimeTypes.length !== TEXTBOOK_BUCKET_MIME_TYPES.length ||
    racedMimeTypes.some((value, index) => value !== TEXTBOOK_BUCKET_MIME_TYPES[index])
  ) {
    throw new TextbookImportError("internal_error", { cause: raced.error ?? created.error });
  }
}

async function createUploadToken(service: TextbookStorageService, storagePath: string): Promise<string> {
  const signed = await service.storage
    .from(TEXTBOOK_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: false });
  if (signed.error || !signed.data?.token) throw signed.error ?? new Error("signed upload token missing");
  return signed.data.token;
}

async function markSignedUploadFailed(fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return;
  await withTextbookTransaction(async (client) => {
    await client.query(
      `update textbook_files
          set extraction_status = 'pending', error_code = 'signed_upload_failed'
        where id = any($1::uuid[])
          and not exists (select 1 from textbook_ingestion_runs run where run.file_id = textbook_files.id)`,
      [fileIds],
    );
  });
}

async function databaseClockNow(): Promise<Date> {
  return withTextbookTransaction(async (client) => {
    const result = await client.query<{ now: Date }>("select clock_timestamp() as now");
    const now = result.rows[0]?.now;
    if (!now) throw new TextbookImportError("internal_error");
    return now;
  });
}

async function markUploadTokenIssued(fileId: string, actorUserId: string, issuedAt: Date): Promise<string> {
  return withTextbookTransaction(async (client) => {
    const issued = await client.query<{ expires_at: Date }>(
      `update textbook_files
          set upload_token_issued_at = $3::timestamptz, reservation_expires_at = now() + interval '24 hours',
              upload_token_expires_at = $3::timestamptz + interval '2 hours',
              upload_token_issue_count = upload_token_issue_count + 1,
              extraction_status = 'pending', error_code = null
        where id = $1
          and reservation_actor_user_id = $2
          and upload_state = 'reserved'
          and reservation_expires_at > clock_timestamp()
          and abandoned_at is null
          and not exists (select 1 from textbook_ingestion_runs run where run.file_id = textbook_files.id)
        returning upload_token_expires_at as expires_at`,
      [fileId, actorUserId, issuedAt],
    );
    const expiresAt = issued.rows[0]?.expires_at;
    if (!expiresAt) throw new TextbookImportError("invalid_file");
    return expiresAt.toISOString();
  });
}

async function markUploadPresent(fileId: string, actorUserId: string): Promise<void> {
  await withTextbookTransaction(async (client) => {
    const updated = await client.query(
      `update textbook_files
          set upload_state = 'uploaded', uploaded_at = coalesce(uploaded_at, now()), error_code = null
        where id = $1
          and reservation_actor_user_id = $2
          and upload_state = 'reserved'
          and reservation_expires_at > clock_timestamp()
          and abandoned_at is null
          and not exists (
          select 1 from textbook_ingestion_runs run where run.file_id = textbook_files.id
        )
        returning id`,
      [fileId, actorUserId],
    );
    if (updated.rowCount !== 1) throw new TextbookImportError("invalid_file");
  });
}

function normalizeReservationKey(value: string): string {
  if (typeof value !== "string") throw new TextbookImportError("invalid_file");
  const key = value.trim();
  if (key.length < 8 || key.length > 200 || /[\u0000-\u001f\u007f]/u.test(key)) {
    throw new TextbookImportError("invalid_file");
  }
  return key;
}

function safePdfFilename(originalFilename: string): string {
  const normalized = originalFilename.trim().normalize("NFC");
  if (
    normalized.length === 0 ||
    normalized.length > 255 ||
    /[\\/\u0000-\u001f\u007f]/.test(normalized) ||
    !/\.pdf$/i.test(normalized)
  ) {
    throw new TextbookImportError("invalid_file");
  }

  const stem = normalized
    .slice(0, -4)
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 180);
  return `${stem || "textbook"}.pdf`;
}

/**
 * Revalidates the database value before Storage access. Reservation emits
 * exactly three canonical path segments; a later service-role drift must not
 * turn completion into a traversal-capable object lookup.
 */
export function isReservedTextbookStoragePath(storagePath: string, editionId: string, fileId: string): boolean {
  const segments = storagePath.split("/");
  if (segments.length !== 3 || segments[0] !== editionId || segments[1] !== fileId) return false;
  const filename = segments[2];
  return Boolean(
    filename &&
    filename === filename.normalize("NFC") &&
    filename.length <= 184 &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/i.test(filename),
  );
}

function normalizeTitle(title: string): string {
  return title.trim().normalize("NFC").toLocaleLowerCase("vi-VN").replace(/\s+/g, " ");
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isStorageNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { status?: number; statusCode?: string; message?: string };
  // Storage's HEAD/exists contract reports an absent object as either 400 or
  // 404 depending on the deployed Storage API version.
  return (
    candidate.status === 400 ||
    candidate.status === 404 ||
    candidate.statusCode === "400" ||
    candidate.statusCode === "404" ||
    /not found/i.test(candidate.message ?? "")
  );
}

function isPgUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505");
}
