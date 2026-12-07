import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import pg from "pg";
import {
  claimSystemCertificationJob,
  completeSystemCertification,
  enqueueSystemCertificationJobs,
  reconcileSystemCertificationJobs,
  type SystemCertificationJobPayload,
} from "@soanday/db";

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, "../../../.env") });

const METADATA_PATH = path.resolve(here, "../.e2e/sgk-system-fixture.json");
type EvidenceKind = "formula" | "diagram";

type FixtureMetadata = {
  subjectId: string | null;
  reviewerId: string;
  seriesId: string;
  textbookId: string;
  editionId: string;
  fileId: string;
  ingestionRunId: string;
  preparationRunId: string;
  lessonIds: string[];
  pageIds: string[];
  chunkIds: string[];
  validationIds: string[];
};

type SourcePage = {
  id: string;
  number: number;
  contentHash: string;
  imageHash: string;
};

type SourceChunk = {
  id: string;
  pageId: string;
  kind: "text" | "formula";
  contentHash: string;
};

type SourceAsset = {
  validationId: string;
  pageId: string;
  kind: EvidenceKind;
  contentHash: string;
  validationVersion: string;
};

export async function seedSgkSystemGroundingFixture(): Promise<void> {
  const connectionString = requireLocalDatabaseUrl();
  await cleanupSgkSystemGroundingFixture();

  const suffix = randomUUID().replaceAll("-", "");
  const metadata: FixtureMetadata = {
    subjectId: null,
    reviewerId: randomUUID(),
    seriesId: randomUUID(),
    textbookId: randomUUID(),
    editionId: randomUUID(),
    fileId: randomUUID(),
    ingestionRunId: randomUUID(),
    preparationRunId: randomUUID(),
    lessonIds: [randomUUID(), randomUUID()],
    pageIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID()],
    chunkIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()],
    validationIds: [randomUUID(), randomUUID()],
  };
  writeMetadata(metadata);

  const pages: SourcePage[] = [10, 11, 20, 21].map((number, index) => ({
    id: metadata.pageIds[index]!,
    number,
    contentHash: sha256(`sgk-e2e:${suffix}:page:${number}`),
    imageHash: sha256(`sgk-e2e:${suffix}:image:${number}`),
  }));
  const chunkSpecs: Array<{ page: number; kind: "text" | "formula"; text: string }> = [
    { page: 10, kind: "text", text: "Ứng dụng đạo hàm để khảo sát chiều biến thiên của hàm số." },
    { page: 11, kind: "text", text: "Ví dụ áp dụng đạo hàm trong bài toán thực tế." },
    { page: 11, kind: "formula", text: "Đạo hàm f'(x) = 2x + 1" },
    { page: 20, kind: "text", text: "Đọc biểu đồ chuyển động theo thời gian." },
    { page: 21, kind: "text", text: "Nhận xét các giai đoạn chuyển động trên biểu đồ." },
  ];
  const chunks: SourceChunk[] = chunkSpecs.map((spec, index) => ({
    id: metadata.chunkIds[index]!,
    pageId: pages.find((page) => page.number === spec.page)!.id,
    kind: spec.kind,
    contentHash: sha256(`sgk-e2e:${suffix}:chunk:${index}`),
  }));

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const subject = await client.query<{ id: string }>(
      "select id from subjects where slug='toan' order by id",
    );
    if (subject.rowCount !== 1) {
      throw new Error(`SGK E2E fixture requires exactly one current subjects.slug=toan row, received ${subject.rowCount ?? 0}`);
    }
    const subjectId = subject.rows[0]!.id;
    metadata.subjectId = subjectId;
    writeMetadata(metadata);
    const pendingBefore = await client.query<{ count: number }>(
      `select count(*)::int as count
         from textbook_system_certification_jobs
        where status in ('pending','dispatching','dispatched','processing')`,
    );
    if (pendingBefore.rows[0]!.count !== 0) {
      throw new Error("SGK E2E fixture refuses a local database with pre-existing active certification jobs");
    }

    await client.query("begin");
    try {
      // Foundational corpus rows are disposable source fixtures. Certification
      // authority itself is created only by the repository below.
      await client.query("set local session_replication_role = replica");
      await client.query("insert into auth.users (id) values ($1)", [metadata.reviewerId]);
      await client.query(
        "insert into textbook_series (id,slug,name_vi) values ($1,$2,'Kết nối tri thức')",
        [metadata.seriesId, `sgk-e2e-${suffix}`],
      );
      await client.query(
        `insert into textbooks
           (id,series_id,education_level_code,grade_id,subject_id,title,normalized_title,volume)
         values ($1,$2,'upper_secondary',12,$3,'Toán 12',$4,'Tập 1')`,
        [metadata.textbookId, metadata.seriesId, subjectId, `toan-12-sgk-e2e-${suffix}`],
      );
      await client.query(
        `insert into textbook_editions
           (id,textbook_id,edition_label,rights_status,content_status,active_ingestion_run_id)
         values ($1,$2,'Tái bản 2025','licensed','review',$3)`,
        [metadata.editionId, metadata.textbookId, metadata.ingestionRunId],
      );
      await client.query(
        `insert into textbook_files
           (id,edition_id,storage_path,original_filename,mime_type,size_bytes,sha256,page_count,
            extraction_status,extraction_version,upload_state,uploaded_at,current_ingestion_run_id,
            reservation_key,reservation_expires_at,ai_source_revision)
         values ($1,$2,$3,'sgk-e2e.pdf','application/pdf',4096,$4,21,'ready','textbook-ingest-v1',
           'uploaded',clock_timestamp(),$5,$6,clock_timestamp()+interval '1 day',1)`,
        [metadata.fileId, metadata.editionId, `${metadata.editionId}/${metadata.fileId}/sgk-e2e.pdf`,
          sha256(`sgk-e2e:${suffix}:file`), metadata.ingestionRunId, `sgk-e2e:${suffix}`],
      );
      await client.query(
        `insert into textbook_ingestion_runs
           (id,file_id,pipeline_version,status,stage,job_id,structure_revision,structure_hash,
            approved_structure_revision,approved_structure_hash,approved_source_hash,
            approved_by_user_id,approved_at,completed_at)
         values ($1,$2,'textbook-ingest-v1','completed','completed',$3,1,$4,1,$4,$5,$6,
           clock_timestamp(),clock_timestamp())`,
        [metadata.ingestionRunId, metadata.fileId, `sgk-e2e:${suffix}`,
          sha256(`sgk-e2e:${suffix}:structure`), sha256(`sgk-e2e:${suffix}:source`), metadata.reviewerId],
      );
      await client.query(
        `insert into textbook_lessons
           (id,edition_id,chapter_title,lesson_code,lesson_title,page_start,page_end,sort_order,source)
         values ($1,$3,'Chương I','Bài 1','Ứng dụng đạo hàm',10,11,0,'manual'),
                ($2,$3,'Chương II','Bài 2','Đọc biểu đồ chuyển động',20,21,1,'manual')`,
        [metadata.lessonIds[0], metadata.lessonIds[1], metadata.editionId],
      );
      for (const page of pages) {
        await client.query(
          `insert into textbook_pages
             (id,edition_id,file_id,ingestion_run_id,pdf_page_number,raw_text,normalized_text,
              layout,ocr_used,ocr_confidence,rendered_image_path,rendered_image_size_bytes,
              rendered_image_sha256,content_hash)
           values ($1,$2,$3,$4,$5,$6,$6,
             '{"coordinateSpace":{"width":100,"height":100},"blocks":[]}',true,0.99,$7,256,$8,$9)`,
          [page.id, metadata.editionId, metadata.fileId, metadata.ingestionRunId, page.number,
            `Nội dung SGK E2E trang ${page.number}`,
            `${metadata.editionId}/${metadata.ingestionRunId}/pages/${page.number}.png`,
            page.imageHash, page.contentHash],
        );
      }
      const sourceFingerprint = (await client.query<{ fingerprint: string }>(
        "select private.textbook_ai_preparation_revision_fingerprint($1,$2,1) as fingerprint",
        [metadata.fileId, metadata.ingestionRunId],
      )).rows[0]!.fingerprint;
      await client.query(
        `insert into textbook_ai_preparation_runs
           (id,edition_id,file_id,ingestion_run_id,normalization_version,source_fingerprint,
            source_revision,status,attempt_count,completed_at)
         values ($1,$2,$3,$4,'sgk-ai-prep-v1',$5,1,'completed',1,clock_timestamp())`,
        [metadata.preparationRunId, metadata.editionId, metadata.fileId, metadata.ingestionRunId, sourceFingerprint],
      );
      for (const [index, chunk] of chunks.entries()) {
        const spec = chunkSpecs[index]!;
        const page = pages.find((candidate) => candidate.id === chunk.pageId)!;
        await client.query(
          `insert into textbook_ai_prepared_chunks
             (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,
              pdf_page_number,source_char_start,source_char_end,source_text,content,normalized_content,
              content_hash,token_count,quality_status,quality_reasons,retrieval_eligible)
           values ($1,$2,$3,$4,$5,$6,0,$7,$8,$8,$8,$9,12,'clean',$10::text[],true)`,
          [chunk.id, metadata.preparationRunId, index, chunk.pageId, page.contentHash, page.number,
            spec.text.length, spec.text, chunk.contentHash,
            spec.kind === "formula" ? ["formula_source_unreviewed"] : []],
        );
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }

    const assetSpecs: Array<{ page: SourcePage; kind: EvidenceKind; text: string; id: string }> = [
      { page: pages[1]!, kind: "formula", text: "f'(x) = 2x + 1", id: metadata.validationIds[0]! },
      { page: pages[3]!, kind: "diagram", text: "Biểu đồ quãng đường theo thời gian", id: metadata.validationIds[1]! },
    ];
    const assets: SourceAsset[] = [];
    for (const [index, asset] of assetSpecs.entries()) {
      const contentHash = sha256(`sgk-e2e:${suffix}:asset:${index}`);
      const validationVersion = `sgk-e2e-${suffix.slice(0, 16)}-${index}`;
      await client.query(
        `insert into textbook_machine_visual_validations
           (id,page_id,validation_version,source_page_content_hash,source_rendered_image_sha256,
            status,assets,validation_hash)
         values ($1,$2,$3,$4,$5,'verified',$6::jsonb,$7)`,
        [asset.id, asset.page.id, validationVersion, asset.page.contentHash, asset.page.imageHash,
          JSON.stringify([{ assetType: asset.kind, text: asset.text,
            bbox: { x: 5, y: 8, width: 60, height: 30 }, confidence: 0.99,
            modelHashes: { layout: "a".repeat(64), content: "b".repeat(64) }, contentHash }]),
          "0".repeat(64)],
      );
      assets.push({ validationId: asset.id, pageId: asset.page.id, kind: asset.kind,
        contentHash, validationVersion });
    }

    const enqueued = await enqueueSystemCertificationJobs(client, {
      editionIds: [metadata.editionId],
      limit: 2,
    });
    if (enqueued.created !== 2 || enqueued.jobs.length !== 2) {
      throw new Error(`SGK E2E fixture expected two repository jobs, received ${enqueued.created}`);
    }
    const payloads: SystemCertificationJobPayload[] = [];
    const dispatched = await reconcileSystemCertificationJobs({
      connectionString,
      limit: 2,
      dispatch: async (job) => { payloads.push(job.payload); },
    });
    if (dispatched.dispatched !== 2 || dispatched.failed !== 0 || payloads.length !== 2) {
      throw new Error("SGK E2E fixture could not dispatch both exact certification jobs");
    }

    for (const payload of payloads) {
      const claimed = await claimSystemCertificationJob(client, payload);
      if (claimed.status !== "claimed") throw new Error(`SGK E2E fixture claim returned ${claimed.status}`);
      const lessonIndex = metadata.lessonIds.indexOf(payload.lessonId);
      const selectedPages = lessonIndex === 0 ? pages.slice(0, 2) : pages.slice(2, 4);
      const pageIds = new Set(selectedPages.map((page) => page.id));
      const selectedChunks = chunks.filter((chunk) => pageIds.has(chunk.pageId));
      const selectedAssets = assets.filter((asset) => pageIds.has(asset.pageId));
      await completeSystemCertification(client, {
        source: claimed.source,
        pages: selectedPages.map((page) => ({
          pageId: page.id,
          pageNumber: page.number,
          contentHash: page.contentHash,
          renderedImageSha256: page.imageHash,
          capabilities: ["text"],
        })),
        chunks: selectedChunks.map((chunk) => ({
          preparedChunkId: chunk.id,
          sourcePageId: chunk.pageId,
          evidenceKind: chunk.kind,
          contentHash: chunk.contentHash,
        })),
        assets: selectedAssets.map((asset) => ({
          validationId: asset.validationId,
          sourcePageId: asset.pageId,
          evidenceKind: asset.kind,
          contentHash: asset.contentHash,
          validationVersion: asset.validationVersion,
        })),
        capabilities: lessonIndex === 0 ? ["text", "formula"] : ["text", "visual"],
        qualityReport: { passed: true, fixture: "sgk-system-grounding-e2e" },
      });
    }

    const certified = await client.query<{ count: number }>(
      "select count(*)::int as count from textbook_system_lesson_certifications where edition_id=$1 and status='certified'",
      [metadata.editionId],
    );
    if (certified.rows[0]!.count !== 2) throw new Error("SGK E2E fixture certification read-back failed");
  } catch (error) {
    await client.end().catch(() => undefined);
    await cleanupSgkSystemGroundingFixture();
    throw error;
  }
  await client.end();
}

export async function cleanupSgkSystemGroundingFixture(): Promise<void> {
  const metadata = readMetadata();
  if (!metadata) return;
  const client = new pg.Client({ connectionString: requireLocalDatabaseUrl() });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      "delete from textbook_system_certification_assets where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)",
      [metadata.editionId],
    );
    await client.query(
      "delete from textbook_system_certification_chunks where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)",
      [metadata.editionId],
    );
    await client.query(
      "delete from textbook_system_certification_pages where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)",
      [metadata.editionId],
    );
    await client.query(
      "delete from textbook_system_certification_jobs where certification_id in (select id from textbook_system_lesson_certifications where edition_id=$1)",
      [metadata.editionId],
    );
    await client.query("delete from textbook_system_lesson_certifications where edition_id=$1", [metadata.editionId]);
    await client.query("delete from textbook_system_source_classifications where edition_id=$1", [metadata.editionId]);
    await client.query("delete from textbook_machine_visual_validations where id=any($1::uuid[])", [metadata.validationIds]);
    await client.query("delete from textbook_ai_prepared_chunks where id=any($1::uuid[])", [metadata.chunkIds]);
    await client.query("delete from textbook_ai_preparation_runs where id=$1", [metadata.preparationRunId]);
    await client.query("delete from textbook_pages where id=any($1::uuid[])", [metadata.pageIds]);
    await client.query("delete from textbook_lessons where id=any($1::uuid[])", [metadata.lessonIds]);
    await client.query("delete from textbook_ingestion_runs where id=$1", [metadata.ingestionRunId]);
    await client.query("delete from textbook_files where id=$1", [metadata.fileId]);
    await client.query("delete from textbook_editions where id=$1", [metadata.editionId]);
    await client.query("delete from textbooks where id=$1", [metadata.textbookId]);
    await client.query("delete from textbook_series where id=$1", [metadata.seriesId]);
    await client.query("delete from auth.users where id=$1", [metadata.reviewerId]);
    await client.query("commit");

    const remaining = await client.query<{ count: number }>(
      `select (
        (select count(*) from textbook_series where id=$1) +
        (select count(*) from textbooks where id=$2) +
        (select count(*) from textbook_editions where id=$3) +
        (select count(*) from textbook_files where id=$4) +
        (select count(*) from textbook_ingestion_runs where id=$5) +
        (select count(*) from textbook_ai_preparation_runs where id=$6) +
        (select count(*) from textbook_lessons where id=any($7::uuid[])) +
        (select count(*) from textbook_pages where id=any($8::uuid[])) +
        (select count(*) from textbook_ai_prepared_chunks where id=any($9::uuid[])) +
        (select count(*) from textbook_machine_visual_validations where id=any($10::uuid[]))
        + (select count(*) from auth.users where id=$11)
      )::int as count`,
      [metadata.seriesId, metadata.textbookId, metadata.editionId, metadata.fileId,
        metadata.ingestionRunId, metadata.preparationRunId, metadata.lessonIds,
        metadata.pageIds, metadata.chunkIds, metadata.validationIds, metadata.reviewerId],
    );
    if (remaining.rows[0]!.count !== 0) throw new Error("SGK E2E fixture exact cleanup read-back failed");
    fs.rmSync(METADATA_PATH, { force: true });
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function requireLocalDatabaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("SGK E2E fixture requires DATABASE_URL");
  const hostname = new URL(value).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
    throw new Error(`SGK E2E fixture refuses non-local database host ${hostname}`);
  }
  return value;
}

function writeMetadata(metadata: FixtureMetadata): void {
  fs.mkdirSync(path.dirname(METADATA_PATH), { recursive: true });
  fs.writeFileSync(METADATA_PATH, `${JSON.stringify(metadata)}\n`, { mode: 0o600 });
}

function readMetadata(): FixtureMetadata | null {
  if (!fs.existsSync(METADATA_PATH)) return null;
  return JSON.parse(fs.readFileSync(METADATA_PATH, "utf8")) as FixtureMetadata;
}

const action = process.argv[2];
if (action === "seed") {
  await seedSgkSystemGroundingFixture();
} else if (action === "cleanup") {
  await cleanupSgkSystemGroundingFixture();
} else {
  throw new Error("SGK E2E fixture command must be seed or cleanup");
}
