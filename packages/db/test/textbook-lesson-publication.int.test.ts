import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;

type Fixture = {
  editionId: string;
  fileId: string;
  runId: string;
  lessonId: string;
  publisherId: string;
  pageIds: string[];
  chunkId: string;
};

const clients: pg.Client[] = [];

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function databaseUrl(): string {
  if (!testUrl) throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for lesson publication integration tests");
  return testUrl;
}

async function createFixture(input: { overlappingChunk?: boolean; missingPage?: boolean; scopeReviewed?: boolean; multiPageChunk?: boolean } = {}): Promise<{ client: pg.Client; fixture: Fixture }> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  clients.push(client);
  await client.connect();
  await client.query("begin");
  await client.query("set local session_replication_role = replica");

  const suffix = randomUUID();
  const reviewerId = randomUUID();
  const publisherId = randomUUID();
  const subjectId = randomUUID();
  const seriesId = randomUUID();
  const textbookId = randomUUID();
  const editionId = randomUUID();
  const fileId = randomUUID();
  const runId = randomUUID();
  const lessonId = randomUUID();
  const unitId = randomUUID();
  const pageIds = input.missingPage ? [randomUUID()] : [randomUUID(), randomUUID()];
  const goodChunkId = randomUUID();

  await client.query("insert into auth.users (id) values ($1), ($2)", [reviewerId, publisherId]);
  await client.query("insert into public.education_levels (code, name_vi) values ('upper_secondary', 'THPT') on conflict (code) do nothing");
  await client.query("insert into public.grades (id, education_level_code, name_vi) values (12, 'upper_secondary', 'Lớp 12') on conflict (id) do nothing");
  await client.query("insert into public.subjects (id, name_vi, slug) values ($1, 'Toán', $2)", [subjectId, `toan-${suffix}`]);
  await client.query("insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer'), ($2, 'content_admin')", [reviewerId, publisherId]);
  await client.query("insert into public.textbook_series (id, slug, name_vi) values ($1, $2, 'Kết nối tri thức')", [seriesId, `kntt-${suffix.replaceAll("-", "")}`]);
  await client.query(
    `insert into public.textbooks
       (id, series_id, education_level_code, grade_id, subject_id, title, normalized_title, volume)
     values ($1, $2, 'upper_secondary', 12, $3, 'Toán 12', $4, 'Tập 1')`,
    [textbookId, seriesId, subjectId, `toan-12-${suffix}`],
  );
  await client.query(
    `insert into public.textbook_editions
       (id, textbook_id, edition_label, rights_status, content_status, active_ingestion_run_id)
     values ($1, $2, 'Bản kiểm thử', 'licensed', 'review', $3)`,
    [editionId, textbookId, runId],
  );
  await client.query(
    `insert into public.textbook_files
       (id, edition_id, storage_path, original_filename, mime_type, size_bytes, sha256, page_count,
        extraction_version, upload_state, uploaded_at, current_ingestion_run_id,
        reservation_key, reservation_expires_at)
     values ($1, $2, $3, 'toan-12.pdf', 'application/pdf', 1024, $4, 11,
      'textbook-ingest-v1', 'uploaded', clock_timestamp(), $5, $6, clock_timestamp() + interval '1 day')`,
    [fileId, editionId, `${editionId}/${fileId}/toan-12.pdf`, sha256(`file:${suffix}`), runId, `publication:${suffix}`],
  );
  await client.query(
    `insert into public.textbook_ingestion_runs
       (id, file_id, pipeline_version, status, stage, job_id, completed_at,
        structure_revision, structure_hash, approved_structure_revision, approved_structure_hash,
        approved_source_hash, approved_by_user_id, approved_at)
     values ($1, $2, 'textbook-ingest-v1', 'completed', 'completed', $3, clock_timestamp(),
      1, $4, 1, $4, $5, $6, clock_timestamp())`,
    [runId, fileId, `fixture:${suffix}`, sha256(`structure:${suffix}`), sha256(`source:${suffix}`), reviewerId],
  );
  await client.query(
    "insert into public.textbook_lessons (id, edition_id, lesson_title, page_start, page_end, sort_order, source) values ($1, $2, 'Bài tích phân', 10, 11, 0, 'manual')",
    [lessonId, editionId],
  );
  await client.query(
    `insert into public.textbook_units
       (id, edition_id, ingestion_run_id, unit_type, title, page_start, page_end, path, depth, sort_order,
        review_status, content_hash, provenance)
     values ($1, $2, $3, 'lesson', 'Bài tích phân', 10, 11, '/bai-tich-phan', 0, 0,
      'reviewed', $4, '{"fixture":true}'::jsonb)`,
    [unitId, editionId, runId, sha256(`unit:${suffix}`)],
  );

  for (const [index, pageId] of pageIds.entries()) {
    const page = 10 + index;
    const text = page === 10 ? "Tích phân xác định" : "Diện tích hình phẳng";
    const contentHash = sha256(`page:${suffix}:${page}`);
    const reviewHash = sha256(`page-review:${suffix}:${page}`);
    await client.query(
      `insert into public.textbook_pages
         (id, edition_id, file_id, ingestion_run_id, pdf_page_number, raw_text, normalized_text, layout, content_hash)
       values ($1, $2, $3, $4, $5, $6, $6,
         jsonb_build_object('version', 2, 'coordinateSpace', jsonb_build_object('width', 595, 'height', 842),
           'blocks', jsonb_build_array(jsonb_build_object('text', $6::text, 'x', 10, 'y', 20, 'width', 300, 'height', 20))),
         $7)`,
      [pageId, editionId, fileId, runId, page, text, contentHash],
    );
    await client.query(
      `insert into public.textbook_page_asset_reviews
         (page_id, reviewed_page_content_hash, reviewed_rendered_image_sha256, reviewed_asset_count,
          reviewed_by_user_id, reviewed_at, review_hash)
       values ($1, $2, null, 0, $3, clock_timestamp(), $4)`,
      [pageId, contentHash, reviewerId, reviewHash],
    );
  }

  await client.query(
    `insert into public.textbook_chunks
       (id, edition_id, unit_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path,
        content, normalized_content, token_count, content_kind, content_hash, chunking_version, search_vector,
        structure_revision, structure_hash, source_hash, section_ids, source_provenance)
     values ($1, $2, $3, $4, 0, 10, ${input.multiPageChunk ? 11 : 10}, array['Bài tích phân'],
       'Tích phân xác định', 'tích phân xác định', 5, 'formula', $5, 'textbook-chunk-v2',
       to_tsvector('simple', 'tích phân xác định'), 1, $6, $7, '{}',
       jsonb_build_array(jsonb_build_object('pageId', $8::uuid, 'pdfPageNumber', 10, 'pageContentHash', $9::text,
         'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 19, 'separatorBefore', '')
         ${input.multiPageChunk ? ", jsonb_build_object('pageId', $10::uuid, 'pdfPageNumber', 11, 'pageContentHash', $11::text, 'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 8, 'separatorBefore', E'\\n\\n')" : ""}));`,
    [
      goodChunkId,
      editionId,
      unitId,
      runId,
      sha256(`chunk:${suffix}`),
      sha256(`structure:${suffix}`),
      sha256(`source:${suffix}`),
      pageIds[0],
      sha256(`page:${suffix}:10`),
      ...(input.multiPageChunk ? [pageIds[1], sha256(`page:${suffix}:11`)] : []),
    ],
  );

  if (input.overlappingChunk) {
    await client.query(
      `insert into public.textbook_chunks
         (id, edition_id, unit_id, ingestion_run_id, chunk_index, page_start, page_end, heading_path,
          content, normalized_content, token_count, content_kind, content_hash, chunking_version, search_vector,
          structure_revision, structure_hash, source_hash, section_ids, source_provenance)
       values ($1, $2, $3, $4, 1, 11, 12, array['Bài tích phân'],
         'Nội dung giao biên', 'nội dung giao biên', 5, 'exposition', $5, 'textbook-chunk-v2',
         to_tsvector('simple', 'nội dung giao biên'), 1, $6, $7, '{}',
         jsonb_build_array(jsonb_build_object('pageId', $8::uuid, 'pdfPageNumber', 11, 'pageContentHash', $9::text,
           'blockIndex', 0, 'sectionId', null, 'charStart', 0, 'charEnd', 18, 'separatorBefore', '')));`,
      [
        randomUUID(),
        editionId,
        unitId,
        runId,
        sha256(`overlap:${suffix}`),
        sha256(`structure:${suffix}`),
        sha256(`source:${suffix}`),
        pageIds[1],
        sha256(`page:${suffix}:11`),
      ],
    );
  }

  if (input.scopeReviewed !== false) {
    await client.query(
      `insert into public.textbook_lesson_scope_reviews
         (edition_id, lesson_id, file_id, ingestion_run_id, lesson_title, chapter_title, lesson_code,
          page_start, page_end, reviewed_by_user_id, reviewed_at, review_hash)
       values ($1, $2, $3, $4, 'Bài tích phân', null, null, 10, 11, $5, clock_timestamp(), $6)`,
      [editionId, lessonId, fileId, runId, reviewerId, sha256(`scope-review:${suffix}`)],
    );
  }

  await client.query("set local session_replication_role = origin");
  return { client, fixture: { editionId, fileId, runId, lessonId, publisherId, pageIds, chunkId: goodChunkId } };
}

async function createDraftPublication(client: pg.Client, fixture: Fixture) {
  return client.query<{ id: string }>(
    `insert into public.textbook_lesson_publications
       (edition_id, lesson_id, file_id, ingestion_run_id, publisher_user_id)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [fixture.editionId, fixture.lessonId, fixture.fileId, fixture.runId, fixture.publisherId],
  );
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map(async (client) => {
    await client.query("rollback").catch(() => undefined);
    await client.end().catch(() => undefined);
  }));
});

describe("SGK lesson publication database gate", () => {
  it("requires a matching immutable lesson scope review before a draft exists", async () => {
    const { client, fixture } = await createFixture({ scopeReviewed: false });

    await expect(createDraftPublication(client, fixture))
      .rejects.toThrow("textbook_lesson_publication_scope_review_invalid");
  });

  it("requires exact reviewed page and chunk snapshots before a lesson can publish", async () => {
    const { client, fixture } = await createFixture();
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;

    for (const pageId of fixture.pageIds) {
      await client.query(
        `insert into public.textbook_lesson_publication_pages (publication_id, page_id)
         values ($1, $2)`,
        [publicationId, pageId],
      );
    }
    await client.query(
      `insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id)
       values ($1, $2)`,
      [publicationId, fixture.chunkId],
    );
    await client.query("update public.textbook_chunks set published = true where id = $1", [fixture.chunkId]);
    const published = await client.query<{ publication_hash: string; status: string }>(
      `update public.textbook_lesson_publications set status = 'published' where id = $1
       returning publication_hash, status`,
      [publicationId],
    );

    expect(published.rows[0]).toMatchObject({ status: "published", publication_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    await expect(client.query("delete from public.textbook_lesson_publication_pages where publication_id = $1", [publicationId]))
      .rejects.toThrow("textbook_lesson_publication_immutable");
  });

  it("binds every locator of a multi-page chunk to attested pages and keeps the first as its representative source", async () => {
    const { client, fixture } = await createFixture({ multiPageChunk: true });
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;

    for (const pageId of fixture.pageIds) {
      await client.query(
        "insert into public.textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)",
        [publicationId, pageId],
      );
    }
    const mapped = await client.query<{ source_page_id: string }>(
      `insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id)
       values ($1, $2) returning source_page_id`,
      [publicationId, fixture.chunkId],
    );
    expect(mapped.rows[0]?.source_page_id).toBe(fixture.pageIds[0]);

    await client.query("update public.textbook_chunks set published = true where id = $1", [fixture.chunkId]);
    await expect(client.query(
      "update public.textbook_lesson_publications set status = 'published' where id = $1",
      [publicationId],
    )).resolves.toMatchObject({ rowCount: 1 });
  });

  it("rejects a multi-page chunk until every provenance page is mapped into the draft", async () => {
    const { client, fixture } = await createFixture({ multiPageChunk: true });
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;
    await client.query(
      "insert into public.textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)",
      [publicationId, fixture.pageIds[0]],
    );

    await expect(client.query(
      "insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id) values ($1, $2)",
      [publicationId, fixture.chunkId],
    )).rejects.toThrow("textbook_lesson_publication_chunk_page_unmapped");
  });

  it("rejects a publisher without content_admin role", async () => {
    const { client, fixture } = await createFixture();
    await client.query("delete from public.platform_user_roles where user_id = $1 and role = 'content_admin'", [fixture.publisherId]);

    await expect(createDraftPublication(client, fixture)).rejects.toThrow("textbook_lesson_publication_publisher_invalid");
  });

  it("rechecks the publisher role when a draft is released", async () => {
    const { client, fixture } = await createFixture();
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;
    for (const pageId of fixture.pageIds) {
      await client.query("insert into public.textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)", [publicationId, pageId]);
    }
    await client.query("insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id) values ($1, $2)", [publicationId, fixture.chunkId]);
    await client.query("update public.textbook_chunks set published = true where id = $1", [fixture.chunkId]);
    await client.query("delete from public.platform_user_roles where user_id = $1 and role = 'content_admin'", [fixture.publisherId]);

    await expect(client.query("update public.textbook_lesson_publications set status = 'published' where id = $1", [publicationId]))
      .rejects.toThrow("textbook_lesson_publication_publisher_invalid");
  });

  it("rejects publication when any page in the declared lesson range is absent", async () => {
    const { client, fixture } = await createFixture({ missingPage: true });
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;
    await client.query("insert into public.textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)", [publicationId, fixture.pageIds[0]]);
    await client.query("insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id) values ($1, $2)", [publicationId, fixture.chunkId]);
    await client.query("update public.textbook_chunks set published = true where id = $1", [fixture.chunkId]);

    await expect(client.query("update public.textbook_lesson_publications set status = 'published' where id = $1", [publicationId]))
      .rejects.toThrow("textbook_lesson_publication_pages_incomplete");
  });

  it("rejects publication when a chunk overlaps but escapes the lesson snapshot range", async () => {
    const { client, fixture } = await createFixture({ overlappingChunk: true });
    const draft = await createDraftPublication(client, fixture);
    const publicationId = draft.rows[0]!.id;
    for (const pageId of fixture.pageIds) {
      await client.query("insert into public.textbook_lesson_publication_pages (publication_id, page_id) values ($1, $2)", [publicationId, pageId]);
    }
    await client.query("insert into public.textbook_lesson_publication_chunks (publication_id, chunk_id) values ($1, $2)", [publicationId, fixture.chunkId]);
    await client.query("update public.textbook_chunks set published = true where id = $1", [fixture.chunkId]);

    await expect(client.query("update public.textbook_lesson_publications set status = 'published' where id = $1", [publicationId]))
      .rejects.toThrow("textbook_lesson_publication_chunks_incomplete");
  });
});
