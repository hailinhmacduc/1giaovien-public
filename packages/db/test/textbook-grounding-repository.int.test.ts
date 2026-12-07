import { createHash } from "node:crypto";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { resolveGroundingPack } from "../src/textbook-grounding-repository.js";
import { admin } from "./helpers.js";

const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const createdSeriesIds: string[] = [];
const createdUserIds: string[] = [];

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function createGroundingFixture(input: {
  publishedLesson: boolean;
  systemCertification?: boolean;
  systemPageCapabilities?: string[];
  humanChunkCount?: number;
}) {
  const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const series = await admin.from("textbook_series")
    .insert({ slug: `grounding-repo-${suffix}`, name_vi: "Bộ SGK grounding kiểm thử" })
    .select("id").single();
  if (series.error) throw series.error;
  createdSeriesIds.push(series.data.id as string);

  const textbook = await admin.from("textbooks")
    .insert({
      series_id: series.data.id,
      education_level_code: "upper_secondary",
      grade_id: 12,
      subject_id: SUBJECT_ID,
      title: "Toán 12 kiểm thử grounding",
      normalized_title: `toan-12-grounding-${suffix}`,
      volume: "Tập 1",
    })
    .select("id").single();
  if (textbook.error) throw textbook.error;

  const edition = await admin.from("textbook_editions")
    .insert({
      textbook_id: textbook.data.id,
      edition_label: "Bản kiểm thử",
      rights_status: "licensed",
    })
    .select("id").single();
  if (edition.error) throw edition.error;

  const fileId = crypto.randomUUID();
  const file = await admin.from("textbook_files")
    .insert({
      id: fileId,
      edition_id: edition.data.id,
      storage_path: `${edition.data.id}/${fileId}/${suffix}.pdf`,
      original_filename: `${suffix}.pdf`,
      mime_type: "application/pdf",
      size_bytes: 1024,
      sha256: hash(`file:${suffix}`),
      extraction_version: "textbook-ingest-v1",
      reservation_key: `grounding-repo:${suffix}`,
      reservation_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      upload_state: "uploaded",
      uploaded_at: new Date().toISOString(),
      page_count: 52,
      extraction_status: "ready",
    })
    .select("id").single();
  if (file.error) throw file.error;

  const run = await admin.from("textbook_ingestion_runs")
    .insert({ file_id: file.data.id, pipeline_version: "textbook-ingest-v1", stage: "queued", job_id: `grounding-repo:${suffix}` })
    .select("id").single();
  if (run.error) throw run.error;

  const activeFile = await admin.from("textbook_files").update({ current_ingestion_run_id: run.data.id }).eq("id", file.data.id);
  if (activeFile.error) throw activeFile.error;
  const activeEdition = await admin.from("textbook_editions").update({ active_ingestion_run_id: run.data.id }).eq("id", edition.data.id);
  if (activeEdition.error) throw activeEdition.error;

  const startProcessing = await admin.from("textbook_ingestion_runs").update({
    status: "processing",
    stage: "download",
    lease_token: crypto.randomUUID(),
    lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
    attempt_count: 1,
    ingest_attempt_count: 1,
  }).eq("id", run.data.id);
  if (startProcessing.error) throw startProcessing.error;

  const editionProcessing = await admin.from("textbook_editions").update({ content_status: "processing" }).eq("id", edition.data.id);
  if (editionProcessing.error) throw editionProcessing.error;

  const page = await admin.from("textbook_pages")
    .insert({
      edition_id: edition.data.id,
      file_id: file.data.id,
      ingestion_run_id: run.data.id,
      pdf_page_number: 34,
      raw_text: "Tích phân xác định và diện tích hình phẳng.",
      normalized_text: "tích phân xác định và diện tích hình phẳng",
      layout: {
        version: 2,
        coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
        blocks: [{ text: "Tích phân xác định và diện tích hình phẳng.", x: 10, y: 20, width: 300, height: 20 }],
      },
      rendered_image_path: `${edition.data.id}/${run.data.id}/pages/34.png`,
      rendered_image_size_bytes: 256,
      rendered_image_sha256: hash(`render:${suffix}`),
      content_hash: hash(`page:${suffix}`),
    })
    .select("id, content_hash, rendered_image_sha256").single();
  if (page.error) throw page.error;

  const reviewer = await admin.auth.admin.createUser({
    email: `grounding-reviewer-${suffix}@t.test`,
    password: "Passw0rd!",
    email_confirm: true,
  });
  if (reviewer.error) throw reviewer.error;
  createdUserIds.push(reviewer.data.user.id);
  const reviewerRole = await admin.from("platform_user_roles")
    .insert({ user_id: reviewer.data.user.id, role: "content_reviewer" });
  if (reviewerRole.error) throw reviewerRole.error;

  const unit = await admin.from("textbook_units")
    .insert({
      edition_id: edition.data.id,
      ingestion_run_id: run.data.id,
      unit_type: "lesson",
      title: "Bài tích phân xác định",
      page_start: 34,
      page_end: 34,
      path: `/lesson-${suffix}`,
      depth: 0,
      sort_order: 0,
      review_status: "reviewed",
      confidence: "high",
      content_hash: hash(`unit:${suffix}`),
      provenance: {
        ingestionRunId: run.data.id,
        fileId: file.data.id,
        pageId: page.data.id,
        pageNumber: 34,
        pageContentHash: page.data.content_hash,
        blockIndex: 0,
        sourceText: "Tích phân xác định và diện tích hình phẳng.",
        bbox: { x: 10, y: 20, width: 300, height: 20 },
        headingKind: "lesson_marker",
        reviewed: true,
        reviewedByUserId: reviewer.data.user.id,
      },
    })
    .select("id").single();
  if (unit.error) throw unit.error;

  const lesson = await admin.from("textbook_lessons")
    .insert({
      edition_id: edition.data.id,
      lesson_title: "Bài tích phân xác định",
      page_start: 34,
      page_end: 34,
      source: "manual",
    })
    .select("id").single();
  if (lesson.error) throw lesson.error;

  const reviewRun = await admin.from("textbook_ingestion_runs").update({
    status: "review",
    stage: "structure_review",
    lease_token: null,
    lease_expires_at: null,
  }).eq("id", run.data.id);
  if (reviewRun.error) throw reviewRun.error;

  const approved = await admin.from("textbook_ingestion_runs").update({
    structure_revision: 1,
    structure_hash: hash(`structure:${suffix}`),
    approved_structure_revision: 1,
    approved_structure_hash: hash(`structure:${suffix}`),
    approved_source_hash: hash(`source:${suffix}`),
    approved_by_user_id: reviewer.data.user.id,
    approved_at: new Date().toISOString(),
  }).eq("id", run.data.id);
  if (approved.error) throw approved.error;

  const chunk = await admin.from("textbook_chunks")
    .insert({
      edition_id: edition.data.id,
      unit_id: unit.data.id,
      ingestion_run_id: run.data.id,
      chunk_index: 0,
      page_start: 34,
      page_end: 34,
      heading_path: ["Bài tích phân xác định"],
      content: "Tích phân xác định và diện tích hình phẳng.",
      normalized_content: "tích phân xác định và diện tích hình phẳng",
      token_count: 12,
      content_kind: "formula",
      content_hash: hash(`chunk:${suffix}`),
      chunking_version: "textbook-chunk-v2",
      search_vector: "tích phân xác định diện tích hình phẳng",
      structure_revision: 1,
      structure_hash: hash(`structure:${suffix}`),
      source_hash: hash(`source:${suffix}`),
      section_ids: [],
      source_provenance: [{
        pageId: page.data.id,
        pdfPageNumber: 34,
        pageContentHash: page.data.content_hash,
        blockIndex: 0,
        sectionId: null,
        charStart: 0,
        charEnd: 43,
        separatorBefore: "",
      }],
    })
    .select("id").single();
  if (chunk.error) throw chunk.error;
  const humanChunkIds = [chunk.data.id as string];
  const humanChunkCount = input.humanChunkCount ?? 1;
  for (let start = 1; start < humanChunkCount; start += 250) {
    const rows = Array.from({ length: Math.min(250, humanChunkCount - start) }, (_, offset) => {
      const chunkIndex = start + offset;
      return {
        edition_id: edition.data.id,
        unit_id: unit.data.id,
        ingestion_run_id: run.data.id,
        chunk_index: chunkIndex,
        page_start: 34,
        page_end: 34,
        heading_path: ["Bài tích phân xác định"],
        content: "Tích phân xác định và diện tích hình phẳng.",
        normalized_content: "tích phân xác định và diện tích hình phẳng",
        token_count: 12,
        content_kind: "formula",
        content_hash: hash(`chunk:${suffix}:${chunkIndex}`),
        chunking_version: "textbook-chunk-v2",
        search_vector: "tích phân xác định diện tích hình phẳng",
        structure_revision: 1,
        structure_hash: hash(`structure:${suffix}`),
        source_hash: hash(`source:${suffix}`),
        section_ids: [],
        source_provenance: [{
          pageId: page.data.id,
          pdfPageNumber: 34,
          pageContentHash: page.data.content_hash,
          blockIndex: 0,
          sectionId: null,
          charStart: 0,
          charEnd: 43,
          separatorBefore: "",
        }],
      };
    });
    const inserted = await admin.from("textbook_chunks").insert(rows).select("id");
    if (inserted.error) throw inserted.error;
    humanChunkIds.push(...inserted.data.map((row) => row.id as string));
  }

  const asset = await admin.from("textbook_assets")
    .insert({
      page_id: page.data.id,
      asset_type: "diagram",
      label: "Hình 4.1",
      caption_text: "Diện tích hình phẳng giới hạn bởi đồ thị.",
      extracted_text: "Miền phẳng giới hạn bởi đồ thị hàm số.",
      bbox: { x: 20, y: 80, width: 280, height: 160 },
      content_hash: hash(`asset:${suffix}`),
      review_status: "unreviewed",
    })
    .select("id").single();
  if (asset.error) throw asset.error;

  let humanPublicationId: string | null = null;
  if (input.publishedLesson) {
    const scopeReview = await admin.from("textbook_lesson_scope_reviews").insert({
      edition_id: edition.data.id,
      lesson_id: lesson.data.id,
      file_id: file.data.id,
      ingestion_run_id: run.data.id,
      lesson_title: "Bài tích phân xác định",
      chapter_title: null,
      lesson_code: null,
      page_start: 34,
      page_end: 34,
      reviewed_by_user_id: reviewer.data.user.id,
      reviewed_at: new Date().toISOString(),
      review_hash: hash(`scope-review:${suffix}`),
    });
    if (scopeReview.error) throw scopeReview.error;
    const startChunking = await admin.from("textbook_ingestion_runs").update({
      status: "processing",
      stage: "chunking",
      lease_token: crypto.randomUUID(),
      lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
      attempt_count: 2,
      chunk_attempt_count: 1,
    }).eq("id", run.data.id);
    if (startChunking.error) throw startChunking.error;
    const completeRun = await admin.from("textbook_ingestion_runs").update({
      status: "completed",
      stage: "completed",
      lease_token: null,
      lease_expires_at: null,
      completed_at: new Date().toISOString(),
    }).eq("id", run.data.id);
    if (completeRun.error) throw completeRun.error;
    const reviewEdition = await admin.from("textbook_editions").update({ content_status: "review" }).eq("id", edition.data.id);
    if (reviewEdition.error) throw reviewEdition.error;
    const reviewAsset = await admin.from("textbook_assets").update({
      review_status: "reviewed",
      reviewed_by_user_id: reviewer.data.user.id,
    }).eq("id", asset.data.id);
    if (reviewAsset.error) throw reviewAsset.error;
    await attestPageAssets({
      pageId: page.data.id,
      expectedPageContentHash: page.data.content_hash,
      expectedRenderedImageSha256: page.data.rendered_image_sha256,
      reviewerUserId: reviewer.data.user.id,
      reviewedAssetCount: 1,
      suffix,
    });
    const publishChunk = await admin.from("textbook_chunks").update({ published: true })
      .eq("edition_id", edition.data.id).eq("ingestion_run_id", run.data.id);
    if (publishChunk.error) throw publishChunk.error;
    const publisher = await admin.auth.admin.createUser({
      email: `grounding-publisher-${suffix}@t.test`,
      password: "Passw0rd!",
      email_confirm: true,
    });
    if (publisher.error) throw publisher.error;
    createdUserIds.push(publisher.data.user.id);
    const publisherRole = await admin.from("platform_user_roles")
      .insert({ user_id: publisher.data.user.id, role: "content_admin" });
    if (publisherRole.error) throw publisherRole.error;
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query("begin");
      const publication = await client.query<{ id: string }>(
        `insert into textbook_lesson_publications
           (edition_id, lesson_id, file_id, ingestion_run_id, publisher_user_id)
         values ($1, $2, $3, $4, $5) returning id`,
        [edition.data.id, lesson.data.id, file.data.id, run.data.id, publisher.data.user.id],
      );
      humanPublicationId = publication.rows[0]!.id;
      await client.query(
        "insert into textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)",
        [publication.rows[0]!.id, page.data.id],
      );
      await client.query(
        `insert into textbook_lesson_publication_chunks (publication_id, chunk_id)
         select $1, chunk_id from unnest($2::uuid[]) chunk_id`,
        [publication.rows[0]!.id, humanChunkIds],
      );
      const released = await client.query<{ publication_hash: string | null }>(
        "update textbook_lesson_publications set status = 'published' where id = $1 returning publication_hash",
        [publication.rows[0]!.id],
      );
      if (!released.rows[0]?.publication_hash) throw new Error("lesson publication failed");
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }

  let systemCertificationId: string | null = null;
  let preparedChunkId: string | null = null;
  let formulaPreparedChunkId: string | null = null;
  let machineValidationId: string | null = null;
  if (input.systemCertification) {
    const startChunking = await admin.from("textbook_ingestion_runs").update({
      status: "processing", stage: "chunking", lease_token: crypto.randomUUID(),
      lease_expires_at: new Date(Date.now() + 60_000).toISOString(), attempt_count: 2, chunk_attempt_count: 1,
    }).eq("id", run.data.id);
    if (startChunking.error) throw startChunking.error;
    const completeRun = await admin.from("textbook_ingestion_runs").update({
      status: "completed", stage: "completed", lease_token: null, lease_expires_at: null,
      completed_at: new Date().toISOString(),
    }).eq("id", run.data.id);
    if (completeRun.error) throw completeRun.error;
    const reviewEdition = await admin.from("textbook_editions").update({ content_status: "review" })
      .eq("id", edition.data.id);
    if (reviewEdition.error) throw reviewEdition.error;

    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query("begin");
      const sourceRevision = (await client.query<{ ai_source_revision: string }>(
        "select ai_source_revision::text from textbook_files where id = $1", [file.data.id],
      )).rows[0]!.ai_source_revision;
      const sourceFingerprint = (await client.query<{ fingerprint: string }>(
        "select private.textbook_ai_preparation_revision_fingerprint($1,$2,$3::bigint) as fingerprint",
        [file.data.id, run.data.id, sourceRevision],
      )).rows[0]!.fingerprint;
      const preparationRunId = crypto.randomUUID();
      preparedChunkId = crypto.randomUUID();
      formulaPreparedChunkId = crypto.randomUUID();
      await client.query("set local session_replication_role = replica");
      await client.query(
        `insert into textbook_ai_preparation_runs
           (id,edition_id,file_id,ingestion_run_id,normalization_version,source_fingerprint,
            source_revision,status,attempt_count,completed_at)
         values ($1,$2,$3,$4,'sgk-ai-prep-v1',$5,$6::bigint,'completed',1,clock_timestamp())`,
        [preparationRunId, edition.data.id, file.data.id, run.data.id, sourceFingerprint, sourceRevision],
      );
      await client.query(
        `insert into textbook_ai_prepared_chunks
           (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,pdf_page_number,
            source_char_start,source_char_end,source_text,content,normalized_content,content_hash,
            token_count,quality_status,quality_reasons,retrieval_eligible)
         values ($1,$2,1,$3,$4,34,0,36,$5,$5,$6,$7,10,'clean',array['formula_source_unreviewed'],true)`,
        [formulaPreparedChunkId, preparationRunId, page.data.id, page.data.content_hash,
          "Công thức tích phân F(x) = x^2/2", "công thức tích phân f(x) = x^2/2", hash(`prepared-formula:${suffix}`)],
      );
      await client.query(
        `insert into textbook_ai_prepared_chunks
           (id,preparation_run_id,chunk_index,source_page_id,source_page_content_hash,pdf_page_number,
            source_char_start,source_char_end,source_text,content,normalized_content,content_hash,
            token_count,quality_status,quality_reasons,retrieval_eligible)
         values ($1,$2,0,$3,$4,34,0,43,$5,$5,$6,$7,12,'clean','{}',true)`,
        [preparedChunkId, preparationRunId, page.data.id, page.data.content_hash,
          "Tích phân xác định và diện tích hình phẳng.", "tích phân xác định và diện tích hình phẳng", hash(`prepared:${suffix}`)],
      );
      await client.query("set local session_replication_role = origin");
      await client.query(
        `insert into textbook_system_source_classifications
           (edition_id,file_id,ingestion_run_id,source_fingerprint,source_kind,reason_code,
            classification_version,classification_hash)
         values ($1,$2,$3,$4,'lesson_book','lesson_catalog_present','sgk-system-cert-v1',$5)`,
        [edition.data.id, file.data.id, run.data.id, sourceFingerprint, "0".repeat(64)],
      );
      const header = await client.query<{ id: string }>(
        `insert into textbook_system_lesson_certifications
           (edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,lesson_title,
            page_start,page_end,certification_version,source_fingerprint,capabilities,quality_report)
         values ($1,$2,$3,$4,$5,'Bài tích phân xác định',34,34,'sgk-system-cert-v1',$6,array['text'],'{}')
         returning id`,
        [edition.data.id, lesson.data.id, file.data.id, run.data.id, preparationRunId, sourceFingerprint],
      );
      systemCertificationId = header.rows[0]!.id;
      await client.query(
        `insert into textbook_system_certification_pages
           (certification_id,page_id,page_number,source_content_sha256,render_image_sha256,
            text_quality,capabilities,validation_version,page_validation_hash)
         values ($1,$2,34,$3,$4,'clean',$5::text[],'sgk-system-cert-v1',$6)`,
        [systemCertificationId, page.data.id, page.data.content_hash, page.data.rendered_image_sha256,
          input.systemPageCapabilities ?? ["formula", "text", "visual"], "0".repeat(64)],
      );
      await client.query(
        `insert into textbook_system_certification_chunks
           (certification_id,prepared_chunk_id,source_page_id,source_page_content_hash,evidence_kind,
            source_char_start,source_char_end,content_hash,quality_status,quality_reasons,capability,
            canonical_content_hash,validation_version,chunk_validation_hash)
         select $1,id,source_page_id,source_page_content_hash,'text',source_char_start,source_char_end,
                content_hash,quality_status,quality_reasons,'text',content_hash,'sgk-system-cert-v1',$3
           from textbook_ai_prepared_chunks where id=$2`,
        [systemCertificationId, preparedChunkId, "0".repeat(64)],
      );
      await client.query(
        `insert into textbook_system_certification_chunks
           (certification_id,prepared_chunk_id,source_page_id,source_page_content_hash,evidence_kind,
            source_char_start,source_char_end,content_hash,quality_status,quality_reasons,capability,
            canonical_content_hash,validation_version,chunk_validation_hash)
         select $1,id,source_page_id,source_page_content_hash,'formula',source_char_start,source_char_end,
                content_hash,quality_status,quality_reasons,'formula',content_hash,'sgk-system-cert-v1',$3
           from textbook_ai_prepared_chunks where id=$2`,
        [systemCertificationId, formulaPreparedChunkId, "0".repeat(64)],
      );
      const machineAssetContentHash = hash(`asset:${suffix}`);
      const machineValidation = await client.query<{ id: string }>(
        `insert into textbook_machine_visual_validations
           (page_id,validation_version,source_page_content_hash,source_rendered_image_sha256,
            status,assets,validation_hash)
         values ($1,'sgk-open-source-visual-v1',$2,$3,'verified',$4::jsonb,$5) returning id`,
        [page.data.id, page.data.content_hash, page.data.rendered_image_sha256, `[{"assetType":"diagram","text":"Miền phẳng giới hạn bởi đồ thị hàm số.","bbox":{"x":1.2300,"y":0.0000001,"width":280.000,"height":160},"confidence":0.99,"modelHashes":{"layout":"${"a".repeat(64)}","visual":"${"b".repeat(64)}"},"contentHash":"${machineAssetContentHash}"},{"assetType":"formula","text":"F(x) = x^2/2","bbox":{"x":40,"y":280,"width":180,"height":40},"confidence":0.98,"modelHashes":{"layout":"${"a".repeat(64)}","formula":"${"c".repeat(64)}"},"contentHash":"${hash(`formula-asset:${suffix}`)}"}]`, "0".repeat(64)],
      );
      machineValidationId = machineValidation.rows[0]!.id;
      await client.query(
        `insert into textbook_system_certification_assets
           (certification_id,source_page_id,source_asset_id,machine_validation_id,
            validation_asset_index,evidence_kind,source_page_content_hash,source_rendered_image_sha256,
            source_text,bbox,confidence,model_hashes,asset_content_hash,capability,
            validation_version,validation_hash,asset_validation_hash)
         select $1,$2,$3,validation.id,0,'diagram',validation.source_page_content_hash,
                validation.source_rendered_image_sha256,validation.assets->0->>'text',
                validation.assets->0->'bbox',(validation.assets->0->>'confidence')::numeric,
                validation.assets->0->'modelHashes',validation.assets->0->>'contentHash','visual',
                'sgk-system-cert-v1',validation.validation_hash,$5
           from textbook_machine_visual_validations validation where validation.id=$4`,
        [systemCertificationId, page.data.id, asset.data.id, machineValidationId, "0".repeat(64)],
      );
      await client.query(
        `insert into textbook_system_certification_assets
           (certification_id,source_page_id,source_asset_id,machine_validation_id,
            validation_asset_index,evidence_kind,source_page_content_hash,source_rendered_image_sha256,
            source_text,bbox,confidence,model_hashes,asset_content_hash,capability,
            validation_version,validation_hash,asset_validation_hash)
         select $1,$2,null,validation.id,1,'formula',validation.source_page_content_hash,
                validation.source_rendered_image_sha256,validation.assets->1->>'text',
                validation.assets->1->'bbox',(validation.assets->1->>'confidence')::numeric,
                validation.assets->1->'modelHashes',validation.assets->1->>'contentHash','formula',
                'sgk-system-cert-v1',validation.validation_hash,$4
           from textbook_machine_visual_validations validation where validation.id=$3`,
        [systemCertificationId, page.data.id, machineValidationId, "0".repeat(64)],
      );
      await client.query(
        "update textbook_system_lesson_certifications set status='certified', capabilities=array['formula','text','visual'] where id=$1",
        [systemCertificationId],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }

  return {
    scope: { gradeId: 12, subjectId: SUBJECT_ID, editionId: edition.data.id, textbookLessonId: lesson.data.id },
    ids: { assetId: asset.data.id, chunkId: chunk.data.id, pageId: page.data.id,
      humanPublicationId, systemCertificationId, preparedChunkId, formulaPreparedChunkId,
      editionId: edition.data.id, humanChunkIds },
    system: { machineValidationId },
  };
}

async function corruptLocalFixture(statement: string, values: unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(statement, values);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function addStaleHistoricalCertification(certificationId: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    const stalePreparationId = crypto.randomUUID();
    const staleCertificationId = crypto.randomUUID();
    const staleFingerprint = hash(`stale-history:${certificationId}`);
    await client.query(
      `insert into textbook_ai_preparation_runs
         (id,edition_id,file_id,ingestion_run_id,normalization_version,source_fingerprint,
          source_revision,status,attempt_count,completed_at)
       select $2,edition_id,file_id,ingestion_run_id,normalization_version,$3,
              greatest(source_revision - 1, 0),status,attempt_count,completed_at
         from textbook_ai_preparation_runs
        where id=(select preparation_run_id from textbook_system_lesson_certifications where id=$1)`,
      [certificationId, stalePreparationId, staleFingerprint],
    );
    await client.query(
      `insert into textbook_system_lesson_certifications
         (id,edition_id,lesson_id,file_id,ingestion_run_id,preparation_run_id,lesson_title,
          chapter_title,lesson_code,page_start,page_end,certification_version,source_fingerprint,
          capabilities,quality_report,status,certification_hash,certified_at)
       select $2,edition_id,lesson_id,file_id,ingestion_run_id,$3,lesson_title,
              chapter_title,lesson_code,page_start,page_end,certification_version,$4,
              capabilities,quality_report,'certified',$5,clock_timestamp()
         from textbook_system_lesson_certifications where id=$1`,
      [certificationId, staleCertificationId, stalePreparationId, staleFingerprint, hash(`stale-cert:${certificationId}`)],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

afterEach(async () => {
  if (createdSeriesIds.length > 0) {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query("begin");
      await client.query(
        `create temporary table cleanup_textbooks on commit drop as
           select id from textbooks where series_id = any($1::uuid[])`, [createdSeriesIds],
      );
      await client.query(
        `create temporary table cleanup_editions on commit drop as
           select id from textbook_editions where textbook_id in (select id from cleanup_textbooks)`,
      );
      await client.query(
        `create temporary table cleanup_files on commit drop as
           select id from textbook_files where edition_id in (select id from cleanup_editions)`,
      );
      await client.query(
        `create temporary table cleanup_runs on commit drop as
           select id from textbook_ingestion_runs where file_id in (select id from cleanup_files)`,
      );
      await client.query(
        `create temporary table cleanup_pages on commit drop as
           select id from textbook_pages where edition_id in (select id from cleanup_editions)`,
      );
      await client.query("set local session_replication_role = replica");
      await client.query(
        `delete from textbook_system_certification_assets where certification_id in (
           select certification.id from textbook_system_lesson_certifications certification
           join textbook_editions edition on edition.id=certification.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_system_certification_chunks where certification_id in (
           select certification.id from textbook_system_lesson_certifications certification
           join textbook_editions edition on edition.id=certification.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_system_certification_pages where certification_id in (
           select certification.id from textbook_system_lesson_certifications certification
           join textbook_editions edition on edition.id=certification.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_system_certification_jobs where certification_id in (
           select certification.id from textbook_system_lesson_certifications certification
           join textbook_editions edition on edition.id=certification.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_system_lesson_certifications where edition_id in (
           select edition.id from textbook_editions edition join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_system_source_classifications where edition_id in (
           select edition.id from textbook_editions edition join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_lesson_publication_chunks where publication_id in (
           select publication.id from textbook_lesson_publications publication
           join textbook_editions edition on edition.id=publication.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_lesson_publication_pages where publication_id in (
           select publication.id from textbook_lesson_publications publication
           join textbook_editions edition on edition.id=publication.edition_id
           join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query(
        `delete from textbook_lesson_publications where edition_id in (
           select edition.id from textbook_editions edition join textbooks textbook on textbook.id=edition.textbook_id
           where textbook.series_id = any($1::uuid[]))`, [createdSeriesIds],
      );
      await client.query("delete from textbook_lesson_scope_reviews where edition_id in (select id from cleanup_editions)");
      await client.query("delete from textbook_machine_visual_validations where page_id in (select id from cleanup_pages)");
      await client.query("delete from textbook_page_asset_reviews where page_id in (select id from cleanup_pages)");
      await client.query("delete from textbook_assets where page_id in (select id from cleanup_pages)");
      await client.query(
        `delete from textbook_ai_preparation_jobs where preparation_run_id in (
           select id from textbook_ai_preparation_runs where edition_id in (select id from cleanup_editions))`,
      );
      await client.query(
        `delete from textbook_ai_prepared_chunks where preparation_run_id in (
           select id from textbook_ai_preparation_runs where edition_id in (select id from cleanup_editions))`,
      );
      await client.query("delete from textbook_ai_preparation_runs where edition_id in (select id from cleanup_editions)");
      await client.query("delete from textbook_chunks where edition_id in (select id from cleanup_editions)");
      await client.query("delete from textbook_units where edition_id in (select id from cleanup_editions)");
      await client.query("delete from textbook_lessons where edition_id in (select id from cleanup_editions)");
      await client.query("delete from textbook_pages where id in (select id from cleanup_pages)");
      await client.query("delete from textbook_ingestion_runs where id in (select id from cleanup_runs)");
      await client.query("delete from textbook_files where id in (select id from cleanup_files)");
      await client.query("delete from textbook_editions where id in (select id from cleanup_editions)");
      await client.query("delete from textbooks where id in (select id from cleanup_textbooks)");
      await client.query("delete from textbook_series where id = any($1::uuid[])", [createdSeriesIds]);
      await client.query("commit");
      createdSeriesIds.length = 0;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }
  for (const userId of createdUserIds.splice(0)) {
    const removed = await admin.auth.admin.deleteUser(userId);
    if (removed.error) throw removed.error;
  }
});

async function attestPageAssets(input: {
  pageId: string;
  expectedPageContentHash: string;
  expectedRenderedImageSha256: string | null;
  reviewerUserId: string;
  reviewedAssetCount: number;
  suffix: string;
}) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `insert into textbook_page_asset_reviews
        (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256, reviewed_asset_count,
         reviewed_by_user_id, reviewed_at, review_hash)
       values ($1, $2, $3, $4, $5, now(), $6)`,
      [
        input.pageId,
        input.expectedPageContentHash,
        input.expectedRenderedImageSha256,
        input.reviewedAssetCount,
        input.reviewerUserId,
        hash(`page-review:${input.suffix}`),
      ],
    );
  } finally {
    await client.end();
  }
}

describe("strict SGK grounding repository", () => {
  it("lists only a complete exact-current human grounding package through the content-free verifier", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: true });

    const result = await admin.rpc("list_valid_textbook_human_grounding_packages", {
      target_publication_ids: [fixture.ids.humanPublicationId],
    });

    expect(result.error).toBeNull();
    expect(result.data).toEqual([{ package_id: fixture.ids.humanPublicationId, lesson_id: fixture.scope.textbookLessonId }]);
  });

  it("keeps a valid 121-chunk human publication catalog-eligible and retrievable", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: true, humanChunkCount: 121 });

    const catalog = await admin.rpc("list_valid_textbook_human_grounding_packages", {
      target_publication_ids: [fixture.ids.humanPublicationId],
    });
    const pack = await resolveGroundingPack(admin, {
      scope: fixture.scope,
      query: "tích phân diện tích",
      requiredTerms: ["tích", "phân"],
    });

    expect(catalog.error).toBeNull();
    expect(catalog.data).toEqual([{
      package_id: fixture.ids.humanPublicationId,
      lesson_id: fixture.scope.textbookLessonId,
    }]);
    expect(pack.evidence.length).toBeGreaterThan(0);
    const chunkEvidence = pack.evidence.filter((item) => item.chunkId !== null);
    expect(chunkEvidence.length).toBeGreaterThan(0);
    expect(chunkEvidence.every((item) => fixture.ids.humanChunkIds.includes(item.chunkId!))).toBe(true);
  });

  it("rejects a 1000-chunk human publication consistently in the verifier and Task 7 loader", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: true, humanChunkCount: 1_000 });

    const catalog = await admin.rpc("list_valid_textbook_human_grounding_packages", {
      target_publication_ids: [fixture.ids.humanPublicationId],
    });

    expect(catalog.error).toBeNull();
    expect(catalog.data).toEqual([]);
    await expect(resolveGroundingPack(admin, { scope: fixture.scope, query: "tích phân" }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it.each([
    ["stale immutable page mapping", "update textbook_lesson_publication_pages set page_content_hash=$2 where publication_id=$1"],
    ["malformed release hash", "update textbook_lesson_publications set publication_hash=$2 where id=$1"],
    ["current page identity drift", "update textbook_pages set content_hash=$2 where id=(select page_id from textbook_lesson_publication_pages where publication_id=$1 limit 1)"],
  ])("rejects a human package after %s", async (_label, statement) => {
    const fixture = await createGroundingFixture({ publishedLesson: true });
    await corruptLocalFixture(statement, [fixture.ids.humanPublicationId, hash(`catalog-drift:${crypto.randomUUID()}`)]);

    const result = await admin.rpc("list_valid_textbook_human_grounding_packages", {
      target_publication_ids: [fixture.ids.humanPublicationId],
    });

    expect(result.error).toBeNull();
    expect(result.data).toEqual([]);
  });

  it("returns only published chunks and reviewed visual evidence in the selected edition and lesson range", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: true });

    const pack = await resolveGroundingPack(admin, {
      scope: fixture.scope,
      query: "tích phân diện tích",
      requiredTerms: ["tích", "phân"],
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: "T1", chunkId: fixture.ids.chunkId, sourceId: fixture.ids.pageId }),
      expect.objectContaining({ ref: "V1", assetId: fixture.ids.assetId, sourceId: fixture.ids.pageId }),
    ]));
    expect(pack.evidence.every((item) => item.editionId === fixture.scope.editionId)).toBe(true);
    expect(pack.evidence.every((item) => item.pageStart >= 34 && item.pageEnd <= 52)).toBe(true);
  });

  it("rejects a lesson without its own published source pack before it can reach AI", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false });

    await expect(resolveGroundingPack(admin, {
      scope: fixture.scope,
      query: "tích phân",
      requiredTerms: ["tích"],
    })).rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("returns the same exact GroundingPackV1 boundary from a current system certification", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false, systemCertification: true });

    const catalog = await admin.rpc("list_valid_textbook_system_grounding_packages", {
      target_certification_ids: [fixture.ids.systemCertificationId],
    });
    expect(catalog.error).toBeNull();
    expect(catalog.data).toEqual([{
      package_id: fixture.ids.systemCertificationId,
      lesson_id: fixture.scope.textbookLessonId,
    }]);

    const pack = await resolveGroundingPack(admin, {
      scope: fixture.scope, query: "tích phân diện tích", requiredTerms: ["tích", "phân"],
      allowSystemGrounding: true,
    });

    expect(pack).toEqual(expect.objectContaining({
      schemaVersion: "grounding-pack-v1", scope: fixture.scope,
      lessonTitle: "Bài tích phân xác định", pageStart: 34, pageEnd: 34,
      evidence: expect.arrayContaining([
        expect.objectContaining({ ref: "T1", kind: "text", chunkId: fixture.ids.preparedChunkId, sourceId: fixture.ids.pageId }),
        expect.objectContaining({ ref: "T2", kind: "formula", chunkId: fixture.ids.formulaPreparedChunkId, sourceId: fixture.ids.pageId }),
        expect.objectContaining({ ref: "T3", kind: "formula", chunkId: null, sourceId: fixture.ids.pageId }),
        expect.objectContaining({ ref: "V1", kind: "diagram", assetId: fixture.ids.assetId, sourceId: fixture.ids.pageId }),
      ]),
    }));
  });

  it("returns the one current system package when a stale certified preparation remains as audit history", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false, systemCertification: true });
    await addStaleHistoricalCertification(fixture.ids.systemCertificationId!);

    const pack = await resolveGroundingPack(admin, {
      scope: fixture.scope, query: "tích phân", requiredTerms: ["tích"],
      allowSystemGrounding: true,
    });

    expect(pack.evidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: "T1", chunkId: fixture.ids.preparedChunkId }),
    ]));
  });

  it("rejects a database-hash-valid package whose mapped page omits its text/formula/visual capabilities", async () => {
    const fixture = await createGroundingFixture({
      publishedLesson: false,
      systemCertification: true,
      systemPageCapabilities: [],
    });

    await expect(resolveGroundingPack(admin, { scope: fixture.scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rejects a certified system package after its edition loses licensed authority", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false, systemCertification: true });
    const revoked = await admin.from("textbook_editions").update({ rights_status: "expired" }).eq("id", fixture.ids.editionId);
    if (revoked.error) throw revoked.error;

    await expect(resolveGroundingPack(admin, { scope: fixture.scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rejects a stale machine-validation hash before exposing certified visual text", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false, systemCertification: true });
    await corruptLocalFixture(
      "update textbook_machine_visual_validations set validation_hash=$2 where id=$1",
      [fixture.system.machineValidationId, "f".repeat(64)],
    );

    await expect(resolveGroundingPack(admin, { scope: fixture.scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });

  it("rejects a stale certified asset hash before allocating a visual ref", async () => {
    const fixture = await createGroundingFixture({ publishedLesson: false, systemCertification: true });
    await corruptLocalFixture(
      "update textbook_system_certification_assets set asset_validation_hash=$2 where certification_id=$1",
      [fixture.ids.systemCertificationId, "e".repeat(64)],
    );

    await expect(resolveGroundingPack(admin, { scope: fixture.scope, query: "tích phân", allowSystemGrounding: true }))
      .rejects.toMatchObject({ code: "lesson_not_published" });
  });
});
