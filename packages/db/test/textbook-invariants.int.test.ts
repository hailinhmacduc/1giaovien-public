import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { admin } from "./helpers.js";

type TextbookFixture = {
  chunkIds: string[];
  pageIds: string[];
  unitIds: string[];
  ingestionRunIds: string[];
  fileIds: string[];
  editionIds: string[];
  textbookIds: string[];
  seriesIds: string[];
  userIds: string[];
};

function createFixture(): TextbookFixture {
  return {
    chunkIds: [],
    pageIds: [],
    unitIds: [],
    ingestionRunIds: [],
    fileIds: [],
    editionIds: [],
    textbookIds: [],
    seriesIds: [],
    userIds: [],
  };
}

async function createTextbook(fixture: TextbookFixture, suffix: string) {
  const series = await admin
    .from("textbook_series")
    .insert({ slug: `series-${suffix}`, name_vi: "Bộ sách kiểm thử" })
    .select("id")
    .single();
  expect(series.error).toBeNull();
  fixture.seriesIds.push(series.data!.id);

  const textbook = await admin
    .from("textbooks")
    .insert({
      series_id: series.data!.id,
      education_level_code: "primary",
      grade_id: 1,
      subject_id: "11111111-1111-1111-1111-111111111111",
      title: "Toán 1",
      normalized_title: "toan 1",
    })
    .select("id")
    .single();
  expect(textbook.error).toBeNull();
  fixture.textbookIds.push(textbook.data!.id);
  return { seriesId: series.data!.id, textbookId: textbook.data!.id };
}

async function createEdition(fixture: TextbookFixture, textbookId: string, label: string) {
  const edition = await admin
    .from("textbook_editions")
    .insert({ textbook_id: textbookId, edition_label: label })
    .select("id")
    .single();
  expect(edition.error).toBeNull();
  fixture.editionIds.push(edition.data!.id);
  return edition.data!.id;
}

async function createFileAndRun(fixture: TextbookFixture, editionId: string, suffix: string) {
  const fileId = crypto.randomUUID();
  const storagePath = `${editionId}/${fileId}/${suffix}.pdf`;
  const file = await admin
    .from("textbook_files")
    .insert({
      id: fileId,
      edition_id: editionId,
      storage_path: storagePath,
      original_filename: `${suffix}.pdf`,
      mime_type: "application/pdf",
      size_bytes: 100,
      sha256: createHash("sha256").update(`invariant:${suffix}`).digest("hex"),
      extraction_version: "textbook-ingest-v1",
      reservation_key: `invariant:${suffix}`,
      reservation_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      upload_state: "uploaded",
      uploaded_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  expect(file.error).toBeNull();
  fixture.fileIds.push(file.data!.id);

  const run = await admin
    .from("textbook_ingestion_runs")
    .insert({
      file_id: file.data!.id,
      pipeline_version: "textbook-ingest-v1",
      stage: "queued",
      job_id: `ingest:${suffix}`,
    })
    .select("id")
    .single();
  expect(run.error).toBeNull();
  fixture.ingestionRunIds.push(run.data!.id);

  return { fileId: file.data!.id, runId: run.data!.id };
}

async function createUnit(fixture: TextbookFixture, editionId: string, runId: string, suffix: string) {
  const unit = await admin
    .from("textbook_units")
    .insert({
      edition_id: editionId,
      ingestion_run_id: runId,
      unit_type: "lesson",
      title: "Bài kiểm thử",
      page_start: 1,
      page_end: 1,
      path: `/lesson-${suffix}`,
      depth: 0,
      sort_order: 0,
      content_hash: `unit-${suffix}`,
    })
    .select("id")
    .single();
  expect(unit.error).toBeNull();
  fixture.unitIds.push(unit.data!.id);
  return unit.data!.id;
}

async function attachMatchingPointers(editionId: string, fileId: string, runId: string) {
  const filePointer = await admin
    .from("textbook_files")
    .update({ current_ingestion_run_id: runId })
    .eq("id", fileId);
  const editionPointer = await admin
    .from("textbook_editions")
    .update({ active_ingestion_run_id: runId })
    .eq("id", editionId);
  expect(filePointer.error).toBeNull();
  expect(editionPointer.error).toBeNull();
}

async function createMatchingPage(
  fixture: TextbookFixture,
  editionId: string,
  fileId: string,
  runId: string,
  suffix: string,
) {
  const page = await admin
    .from("textbook_pages")
    .insert({
      edition_id: editionId,
      file_id: fileId,
      ingestion_run_id: runId,
      pdf_page_number: 1,
      raw_text: "Nội dung kiểm thử",
      normalized_text: "Nội dung kiểm thử",
      layout: {
        version: 2,
        blocks: [{ text: "Nội dung kiểm thử", x: 10, y: 20, width: 100, height: 12 }],
      },
      content_hash: `page-${suffix}`,
    })
    .select("id")
    .single();
  expect(page.error).toBeNull();
  fixture.pageIds.push(page.data!.id);
  const pageCount = await admin.from("textbook_files").update({ page_count: 1 }).eq("id", fileId);
  expect(pageCount.error).toBeNull();
}

async function createMatchingChunk(
  fixture: TextbookFixture,
  editionId: string,
  unitId: string,
  runId: string,
  suffix: string,
) {
  const structureHash = "a".repeat(64);
  const sourceHash = "b".repeat(64);
  const reviewer = await admin.auth.admin.createUser({
    email: `invariant-reviewer-${crypto.randomUUID()}@t.test`,
    password: "Passw0rd!",
    email_confirm: true,
  });
  expect(reviewer.error).toBeNull();
  fixture.userIds.push(reviewer.data.user!.id);
  const reviewerRole = await admin.from("platform_user_roles").insert({
    user_id: reviewer.data.user!.id,
    role: "content_reviewer",
  });
  expect(reviewerRole.error).toBeNull();
  const runScope = await admin.from("textbook_ingestion_runs")
    .select("file_id")
    .eq("id", runId)
    .single();
  expect(runScope.error).toBeNull();
  const pageId = fixture.pageIds.at(-1)!;
  const reviewedUnits = await admin.from("textbook_units").update({
    review_status: "reviewed",
    provenance: {
      ingestionRunId: runId,
      fileId: runScope.data!.file_id,
      pageId,
      pageNumber: 1,
      pageContentHash: `page-${suffix}`,
      blockIndex: 0,
      sourceText: "Nội dung kiểm thử",
      bbox: { x: 10, y: 20, width: 100, height: 12 },
      headingKind: "lesson_marker",
      reviewed: true,
      reviewedByUserId: reviewer.data.user!.id,
    },
  }).eq("ingestion_run_id", runId);
  expect(reviewedUnits.error).toBeNull();
  const editionProcessing = await admin.from("textbook_editions")
    .update({ content_status: "processing" })
    .eq("id", editionId);
  expect(editionProcessing.error).toBeNull();
  const processing = await admin.from("textbook_ingestion_runs").update({
    status: "processing",
    stage: "download",
    lease_token: crypto.randomUUID(),
    lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
    attempt_count: 1,
    ingest_attempt_count: 1,
  }).eq("id", runId);
  expect(processing.error).toBeNull();
  const review = await admin.from("textbook_ingestion_runs").update({
    status: "review",
    stage: "structure_review",
    lease_token: null,
    lease_expires_at: null,
  }).eq("id", runId);
  expect(review.error).toBeNull();
  const approved = await admin.from("textbook_ingestion_runs").update({
    structure_revision: 1,
    structure_hash: structureHash,
    approved_structure_revision: 1,
    approved_structure_hash: structureHash,
    approved_source_hash: sourceHash,
    approved_by_user_id: reviewer.data.user!.id,
    approved_at: new Date().toISOString(),
  }).eq("id", runId);
  expect(approved.error).toBeNull();
  const chunk = await admin
    .from("textbook_chunks")
    .insert({
      edition_id: editionId,
      unit_id: unitId,
      ingestion_run_id: runId,
      chunk_index: 0,
      page_start: 1,
      page_end: 1,
      content: "Nội dung kiểm thử",
      normalized_content: "noi dung kiem thu",
      token_count: 4,
      content_kind: "exposition",
      content_hash: `chunk-${suffix}`,
      chunking_version: "textbook-chunk-v1",
      search_vector: "noi dung kiem thu",
      structure_revision: 1,
      structure_hash: structureHash,
      source_hash: sourceHash,
      section_ids: [],
      source_provenance: [{
        pageId,
        pdfPageNumber: 1,
        pageContentHash: `page-${suffix}`,
        blockIndex: null,
        sectionId: null,
      }],
    })
    .select("id")
    .single();
  expect(chunk.error).toBeNull();
  fixture.chunkIds.push(chunk.data!.id);
}

async function cleanup(fixture: TextbookFixture) {
  for (const runId of fixture.ingestionRunIds) {
    await admin.from("textbook_ingestion_runs").delete().eq("id", runId);
  }
  for (const fileId of fixture.fileIds) {
    await admin.from("textbook_files").delete().eq("id", fileId);
  }
  for (const editionId of fixture.editionIds) {
    await admin.from("textbook_editions").delete().eq("id", editionId);
  }
  for (const textbookId of fixture.textbookIds) {
    await admin.from("textbooks").delete().eq("id", textbookId);
  }
  for (const seriesId of fixture.seriesIds) {
    await admin.from("textbook_series").delete().eq("id", seriesId);
  }
  for (const userId of fixture.userIds) {
    await admin.auth.admin.deleteUser(userId);
  }
}

describe("textbook catalog invariants", () => {
  it("keeps a reviewed tree and its chunks bound to one immutable ingestion run", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in A");
      const first = await createFileAndRun(fixture, editionId, `${suffix}-first`);
      const second = await createFileAndRun(fixture, editionId, `${suffix}-second`);
      const parentId = await createUnit(fixture, editionId, first.runId, `${suffix}-parent`);
      const matchingChild = await admin
        .from("textbook_units")
        .insert({
          edition_id: editionId,
          ingestion_run_id: first.runId,
          parent_id: parentId,
          unit_type: "section",
          title: "Mục đúng run",
          page_start: 1,
          page_end: 1,
          path: `/parent-${suffix}/child-ok`,
          depth: 1,
          sort_order: 0,
          content_hash: `child-ok-${suffix}`,
        })
        .select("id")
        .single();
      expect(matchingChild.error).toBeNull();
      fixture.unitIds.push(matchingChild.data!.id);
      const parentMove = await admin.from("textbook_units").update({ ingestion_run_id: second.runId }).eq("id", parentId);
      expect(parentMove.error?.message).toMatch(/textbook_unit_ingestion_run_immutable/i);

      const crossRunChild = await admin
        .from("textbook_units")
        .insert({
          edition_id: editionId,
          ingestion_run_id: second.runId,
          parent_id: parentId,
          unit_type: "section",
          title: "Mục sai run",
          page_start: 1,
          page_end: 1,
          path: `/parent-${suffix}/child`,
          depth: 1,
          sort_order: 0,
          content_hash: `child-${suffix}`,
        });
      expect(crossRunChild.error?.message).toMatch(/textbook_unit_parent_scope_mismatch/i);

      const crossRunChunk = await admin.from("textbook_chunks").insert({
        edition_id: editionId,
        unit_id: parentId,
        ingestion_run_id: second.runId,
        chunk_index: 0,
        page_start: 1,
        page_end: 1,
        content: "Chunk sai run",
        normalized_content: "chunk sai run",
        token_count: 3,
        content_kind: "exposition",
        content_hash: `cross-run-chunk-${suffix}`,
        chunking_version: "textbook-chunk-v1",
        search_vector: "chunk sai run",
      });
      expect(crossRunChunk.error?.message).toMatch(/textbook_chunk_(?:ingestion_run_mismatch|page_range_out_of_scope)/i);

      await attachMatchingPointers(editionId, first.fileId, first.runId);
      await createMatchingPage(fixture, editionId, first.fileId, first.runId, suffix);
      await expect(createMatchingChunk(fixture, editionId, parentId, first.runId, suffix)).resolves.toBeUndefined();
    } finally {
      await cleanup(fixture);
    }
  });

  it("allows a path to recur across runs but not within one run", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in A");
      const first = await createFileAndRun(fixture, editionId, `${suffix}-first`);
      const second = await createFileAndRun(fixture, editionId, `${suffix}-second`);
      const sharedPath = `/lesson-${suffix}`;
      const firstUnit = await admin.from("textbook_units").insert({ edition_id: editionId, ingestion_run_id: first.runId, unit_type: "lesson", title: "Bài 1", page_start: 1, page_end: 1, path: sharedPath, depth: 0, sort_order: 0, content_hash: `first-${suffix}` }).select("id").single();
      expect(firstUnit.error).toBeNull();
      fixture.unitIds.push(firstUnit.data!.id);
      const secondUnit = await admin.from("textbook_units").insert({ edition_id: editionId, ingestion_run_id: second.runId, unit_type: "lesson", title: "Bài 1", page_start: 1, page_end: 1, path: sharedPath, depth: 0, sort_order: 0, content_hash: `second-${suffix}` }).select("id").single();
      expect(secondUnit.error).toBeNull();
      fixture.unitIds.push(secondUnit.data!.id);
      const duplicate = await admin.from("textbook_units").insert({ edition_id: editionId, ingestion_run_id: second.runId, unit_type: "lesson", title: "Bài 1 lặp", page_start: 1, page_end: 1, path: sharedPath, depth: 0, sort_order: 1, content_hash: `duplicate-${suffix}` });
      expect(duplicate.error?.code).toBe("23505");
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects a duplicate textbook identity when volume is null", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { seriesId } = await createTextbook(fixture, suffix);
      const duplicate = await admin.from("textbooks").insert({
        series_id: seriesId,
        education_level_code: "primary",
        grade_id: 1,
        subject_id: "11111111-1111-1111-1111-111111111111",
        title: "Toán 1 bản sao",
        normalized_title: "toan 1",
      });

      expect(duplicate.error?.code).toBe("23505");
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects a direct draft-to-published transition before publication prerequisites", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in 2026");

      const published = await admin
        .from("textbook_editions")
        .update({ content_status: "published" })
        .eq("id", editionId);

      expect(published.error?.message).toMatch(/textbook_edition_transition_invalid/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("locks canonical edition identity after ingestion starts and enforces the transition graph", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in 2026");
      const { fileId, runId } = await createFileAndRun(fixture, editionId, `${suffix}-identity`);
      const processing = await admin
        .from("textbook_editions")
        .update({ content_status: "processing" })
        .eq("id", editionId);
      expect(processing.error).toBeNull();
      const prematureReview = await admin
        .from("textbook_editions")
        .update({ content_status: "review" })
        .eq("id", editionId);
      expect(prematureReview.error?.message).toMatch(/textbook_edition_review_pointer_invalid/i);

      const unitId = await createUnit(fixture, editionId, runId, `${suffix}-identity`);
      await attachMatchingPointers(editionId, fileId, runId);
      await createMatchingPage(fixture, editionId, fileId, runId, `${suffix}-identity`);
      await createMatchingChunk(fixture, editionId, unitId, runId, `${suffix}-identity`);
      const review = await admin
        .from("textbook_editions")
        .update({ content_status: "review" })
        .eq("id", editionId);
      expect(review.error).toBeNull();

      const identityChange = await admin
        .from("textbook_editions")
        .update({ edition_label: "Bản in 2027" })
        .eq("id", editionId);
      expect(identityChange.error?.message).toMatch(/textbook_edition_identity_locked/i);

      const failed = await admin
        .from("textbook_editions")
        .update({ content_status: "failed" })
        .eq("id", editionId);
      expect(failed.error?.message).toMatch(/textbook_edition_transition_invalid/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects a current ingestion run that belongs to a different file", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in 2026");
      const first = await createFileAndRun(fixture, editionId, `${suffix}-first`);
      const second = await createFileAndRun(fixture, editionId, `${suffix}-second`);

      const wrongFilePointer = await admin
        .from("textbook_files")
        .update({ current_ingestion_run_id: second.runId })
        .eq("id", first.fileId);

      expect(wrongFilePointer.error?.message).toMatch(/textbook_file_ingestion_run_mismatch/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects an active ingestion run that belongs to a different edition", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const firstEditionId = await createEdition(fixture, textbookId, "Bản in A");
      const secondEditionId = await createEdition(fixture, textbookId, "Bản in B");
      const second = await createFileAndRun(fixture, secondEditionId, `${suffix}-second`);

      const wrongEditionPointer = await admin
        .from("textbook_editions")
        .update({ active_ingestion_run_id: second.runId })
        .eq("id", firstEditionId);

      expect(wrongEditionPointer.error?.message).toMatch(/textbook_edition_ingestion_run_mismatch/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects a page whose file does not belong to its ingestion run", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in 2026");
      const first = await createFileAndRun(fixture, editionId, `${suffix}-first`);
      const second = await createFileAndRun(fixture, editionId, `${suffix}-second`);

      const wrongPage = await admin
        .from("textbook_pages")
        .insert({
          edition_id: editionId,
          file_id: second.fileId,
          ingestion_run_id: first.runId,
          pdf_page_number: 1,
          content_hash: `page-${suffix}`,
        })
        .select("id")
        .single();
      if (wrongPage.data?.id) fixture.pageIds.push(wrongPage.data.id);

      expect(wrongPage.error?.message).toMatch(/textbook_page_ingestion_scope_mismatch/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("rejects a chunk whose unit belongs to a different edition", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const firstEditionId = await createEdition(fixture, textbookId, "Bản in A");
      const secondEditionId = await createEdition(fixture, textbookId, "Bản in B");
      const first = await createFileAndRun(fixture, firstEditionId, `${suffix}-first`);
      const second = await createFileAndRun(fixture, secondEditionId, `${suffix}-second`);
      const secondUnitId = await createUnit(fixture, secondEditionId, second.runId, `${suffix}-second`);

      const wrongChunk = await admin
        .from("textbook_chunks")
        .insert({
          edition_id: firstEditionId,
          unit_id: secondUnitId,
          ingestion_run_id: first.runId,
          chunk_index: 0,
          page_start: 1,
          page_end: 1,
          content: "Nội dung kiểm thử",
          normalized_content: "noi dung kiem thu",
          token_count: 4,
          content_kind: "exposition",
          content_hash: `chunk-${suffix}`,
          chunking_version: "textbook-chunk-v1",
          search_vector: "noi dung kiem thu",
        })
        .select("id")
        .single();
      if (wrongChunk.data?.id) fixture.chunkIds.push(wrongChunk.data.id);

      expect(wrongChunk.error?.message).toMatch(/textbook_chunk_(?:ingestion_scope_mismatch|page_range_out_of_scope)/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("accepts matching file, edition, page, and chunk ingestion relationships", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in 2026");
      const { fileId, runId } = await createFileAndRun(fixture, editionId, suffix);
      const unitId = await createUnit(fixture, editionId, runId, suffix);

      await attachMatchingPointers(editionId, fileId, runId);
      await createMatchingPage(fixture, editionId, fileId, runId, suffix);
      await createMatchingChunk(fixture, editionId, unitId, runId, suffix);
    } finally {
      await cleanup(fixture);
    }
  });

  it("locks an ingestion run to its file after matching dependents exist", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in A");
      const { fileId, runId } = await createFileAndRun(fixture, editionId, `${suffix}-first`);
      const { fileId: otherFileId } = await createFileAndRun(fixture, editionId, `${suffix}-second`);
      const unitId = await createUnit(fixture, editionId, runId, suffix);
      await attachMatchingPointers(editionId, fileId, runId);
      await createMatchingPage(fixture, editionId, fileId, runId, suffix);
      await createMatchingChunk(fixture, editionId, unitId, runId, suffix);

      const drift = await admin
        .from("textbook_ingestion_runs")
        .update({ file_id: otherFileId })
        .eq("id", runId);

      expect(drift.error?.message).toMatch(/textbook_(?:ingestion_run_file|approved_revision)_immutable/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("locks a textbook file to its edition after matching dependents exist", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in A");
      const otherEditionId = await createEdition(fixture, textbookId, "Bản in B");
      const { fileId, runId } = await createFileAndRun(fixture, editionId, suffix);
      const unitId = await createUnit(fixture, editionId, runId, suffix);
      await attachMatchingPointers(editionId, fileId, runId);
      await createMatchingPage(fixture, editionId, fileId, runId, suffix);
      await createMatchingChunk(fixture, editionId, unitId, runId, suffix);

      const drift = await admin
        .from("textbook_files")
        .update({ edition_id: otherEditionId })
        .eq("id", fileId);

      expect(drift.error?.message).toMatch(/textbook_file_edition_immutable/i);
    } finally {
      await cleanup(fixture);
    }
  });

  it("locks a textbook unit to its edition after matching chunks exist", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const { textbookId } = await createTextbook(fixture, suffix);
      const editionId = await createEdition(fixture, textbookId, "Bản in A");
      const otherEditionId = await createEdition(fixture, textbookId, "Bản in B");
      const { fileId, runId } = await createFileAndRun(fixture, editionId, suffix);
      const unitId = await createUnit(fixture, editionId, runId, suffix);
      await attachMatchingPointers(editionId, fileId, runId);
      await createMatchingPage(fixture, editionId, fileId, runId, suffix);
      await createMatchingChunk(fixture, editionId, unitId, runId, suffix);

      const drift = await admin
        .from("textbook_units")
        .update({ edition_id: otherEditionId })
        .eq("id", unitId);

      expect(drift.error?.message).toMatch(/textbook_(?:unit_edition|approved_structure)_immutable/i);
    } finally {
      await cleanup(fixture);
    }
  });
});
