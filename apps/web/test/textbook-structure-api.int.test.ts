import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: new URL("../../../../../.env", import.meta.url).pathname });

import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  isCanonicalUtcTimestamp,
  parseReviewedTextbookStructurePayload,
  reviewTextbookEdition,
  replaceReviewedTextbookUnits,
  TextbookStructureError,
} from "../lib/textbooks/structure-review.js";
import {
  getTextbookPublicationReadiness,
  submitTextbookPageAssetReviews,
} from "../lib/textbooks/asset-review.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

type Fixture = { userIds: string[]; seriesId?: string; textbookId?: string; editionId?: string; fileId?: string; runId?: string; pageIds: string[] };
const fixtures: Fixture[] = [];

async function createFixture(suffix: string): Promise<Fixture> {
  const fixture: Fixture = { userIds: [], pageIds: [] };
  fixtures.push(fixture);
  const series = await service.from("textbook_series").insert({ slug: `structure-${suffix}`, name_vi: "Bộ kiểm thử" }).select("id").single();
  if (series.error) throw series.error;
  fixture.seriesId = series.data.id;
  const textbook = await service.from("textbooks").insert({ series_id: fixture.seriesId, education_level_code: "primary", grade_id: 1, subject_id: "11111111-1111-1111-1111-111111111111", title: "Công nghệ 1", normalized_title: `cong-nghe-${suffix}` }).select("id").single();
  if (textbook.error) throw textbook.error;
  fixture.textbookId = textbook.data.id;
  const edition = await service.from("textbook_editions").insert({ textbook_id: fixture.textbookId, edition_label: "Bản kiểm thử", rights_status: "licensed" }).select("id").single();
  if (edition.error) throw edition.error;
  fixture.editionId = edition.data.id;
  const fileId = crypto.randomUUID();
  const file = await service.from("textbook_files").insert({ id: fileId, edition_id: fixture.editionId, storage_path: `${fixture.editionId}/${fileId}/${suffix}.pdf`, original_filename: `${suffix}.pdf`, mime_type: "application/pdf", size_bytes: 10, sha256: createHash("sha256").update(`structure:${suffix}`).digest("hex"), page_count: 2, extraction_status: "ready", extraction_version: "textbook-ingest-v1", reservation_key: `web-test:${suffix}`, reservation_expires_at: new Date(Date.now() + 60_000).toISOString() }).select("id").single();
  if (file.error) throw file.error;
  fixture.fileId = file.data.id;
  const run = await service.from("textbook_ingestion_runs").insert({ file_id: fixture.fileId, pipeline_version: "textbook-ingest-v1", stage: "structure_review", status: "review", job_id: `structure-${suffix}` }).select("id").single();
  if (run.error) throw run.error;
  fixture.runId = run.data.id;
  for (const pageNumber of [1, 2]) {
    const normalizedText = `Trang ${pageNumber}`;
    const blocks = [
      { text: `Bài ${pageNumber}`, x: 10, y: 20, width: 100, height: 12 },
      { text: `Khám phá ${pageNumber}`, x: 10, y: 40, width: 120, height: 10 },
    ];
    const assessment = {
      needsOcr: false,
      reason: "text_layer_ok",
      letterRatio: 1,
      replacementCharCount: 0,
      mojibakeCount: 0,
    };
    const page = await service.from("textbook_pages").insert({
      edition_id: fixture.editionId,
      file_id: fixture.fileId,
      ingestion_run_id: fixture.runId,
      pdf_page_number: pageNumber,
      normalized_text: normalizedText,
      raw_text: normalizedText,
      layout: {
        version: 2,
        source: "text_layer",
        needsOcr: false,
        assessment,
        width: 595,
        height: 842,
        coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
        blocks,
        native: { raw: normalizedText, normalized: normalizedText, blocks, assessment },
        ocr: null,
        arbitration: { selectedSource: "native", reviewRequired: false, reasons: [], similarity: null, machineBlank: false },
      },
      content_hash: createHash("sha256").update(`${suffix}-${pageNumber}`).digest("hex"),
    }).select("id").single();
    if (page.error) throw page.error;
    fixture.pageIds.push(page.data.id);
  }
  const filePointer = await service.from("textbook_files").update({ current_ingestion_run_id: fixture.runId }).eq("id", fixture.fileId);
  if (filePointer.error) throw filePointer.error;
  const editionPointer = await service.from("textbook_editions").update({ active_ingestion_run_id: fixture.runId, content_status: "processing" }).eq("id", fixture.editionId);
  if (editionPointer.error) throw editionPointer.error;
  return fixture;
}

async function cleanupFixture(fixture: Fixture) {
  // Approved review fixtures intentionally freeze their catalog aggregate.
  // Remove their exact durable handoff first so later reconciler tests cannot
  // observe work owned by this fixture; the suite-level local reset removes
  // the immutable catalog history after the run.
  if (fixture.runId) {
    const outbox = await service.from("textbook_job_outbox").delete().eq("ingestion_run_id", fixture.runId);
    if (outbox.error) throw outbox.error;
  }
  if (fixture.runId) await service.from("textbook_ingestion_runs").delete().eq("id", fixture.runId);
  if (fixture.fileId) await service.from("textbook_files").delete().eq("id", fixture.fileId);
  if (fixture.editionId) await service.from("textbook_editions").delete().eq("id", fixture.editionId);
  if (fixture.textbookId) await service.from("textbooks").delete().eq("id", fixture.textbookId);
  if (fixture.seriesId) await service.from("textbook_series").delete().eq("id", fixture.seriesId);
  for (const userId of fixture.userIds) {
    await service.from("platform_user_roles").delete().eq("user_id", userId);
    await service.auth.admin.deleteUser(userId);
  }
}

async function makeContentReviewer(fixture: Fixture, suffix: string, platformRole = true) {
  const created = await service.auth.admin.createUser({ email: `textbook-review-${suffix}@t.test`, password: "Passw0rd!", email_confirm: true });
  if (created.error || !created.data.user) throw created.error ?? new Error("reviewer creation failed");
  fixture.userIds.push(created.data.user.id);
  if (platformRole) {
    const role = await service.from("platform_user_roles").insert({ user_id: created.data.user.id, role: "content_reviewer" });
    if (role.error) throw role.error;
  }
  return created.data.user.id;
}

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await cleanupFixture(fixture);
});

const reviewedUnits = [
  { clientKey: "lesson-1", parentClientKey: null, unitType: "lesson" as const, code: "1", title: "Bài 1", pageStart: 1, pageEnd: 2, path: "/lesson-1", depth: 0, sortOrder: 0, provenance: { pageNumber: 1, blockIndex: 0, headingKind: "lesson_marker" as const }, confidence: "high" as const, ambiguous: false },
  { clientKey: "section-1", parentClientKey: "lesson-1", unitType: "section" as const, code: null, title: "Khám phá", pageStart: 1, pageEnd: 1, path: "/lesson-1/section-1", depth: 1, sortOrder: 0, provenance: { pageNumber: 1, blockIndex: 1, headingKind: "section_marker" as const }, confidence: "medium" as const, ambiguous: true },
];

describe("textbook structure review", () => {
  it("accepts only canonical calendar-valid UTC OCR audit timestamps", () => {
    expect(isCanonicalUtcTimestamp("2024-02-29T12:34:56Z")).toBe(true);
    expect(isCanonicalUtcTimestamp("2024-02-29T12:34:56.789Z")).toBe(true);
    expect(isCanonicalUtcTimestamp("2026-08-14T00:00:00Z")).toBe(true);
    expect(isCanonicalUtcTimestamp("2026-02-29T00:00:00.000Z")).toBe(false);
    expect(isCanonicalUtcTimestamp("2026-02-30T00:00:00.000Z")).toBe(false);
    expect(isCanonicalUtcTimestamp("2026-13-01T00:00:00.000Z")).toBe(false);
    expect(isCanonicalUtcTimestamp("2026-08-14T24:00:00.000Z")).toBe(false);
    expect(isCanonicalUtcTimestamp("2026-08-14T00:00:00+07:00")).toBe(false);
    expect(isCanonicalUtcTimestamp("2026-08-14T00:00:00.00Z")).toBe(false);
  });

  it("rejects malformed PUT unit fields before any transaction work", () => {
    const base = { expectedIngestionRunId: crypto.randomUUID(), expectedRevision: 0 };
    expect(() => parseReviewedTextbookStructurePayload({ ...base, units: [{ ...reviewedUnits[0], title: null }] })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({ ...base, units: [{ ...reviewedUnits[0], unitType: "invalid" }] })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({ ...base, units: [{ ...reviewedUnits[0], pageStart: 1.5 }] })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({ ...base, units: [{ ...reviewedUnits[0], parentClientKey: 1 }] })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({ units: reviewedUnits })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({ ...base, units: reviewedUnits.map((unit, index) => index === 0 ? { ...unit, provenance: { ...unit.provenance, sourceText: "spoof" } } : unit) })).toThrow("invalid_request");
    expect(() => parseReviewedTextbookStructurePayload({
      ...base,
      units: reviewedUnits,
      pageReviewDecisions: [{ pdfPageNumber: 1, decision: "accept_selected", reviewerUserId: crypto.randomUUID() }],
    })).toThrow("invalid_request");
  });
  it("replaces only reviewable units in the active run and preserves human review provenance", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    await expect(replaceReviewedTextbookUnits(fixture.editionId!, "reviewer-test", fixture.runId!, 0, reviewedUnits))
      .rejects.toMatchObject({ code: "invalid_reviewer" });
    const reviewerId = await makeContentReviewer(fixture, `replace-${crypto.randomUUID()}`);
    await expect(replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits)).resolves.toMatchObject({ unitCount: 2, ingestionRunId: fixture.runId, structureRevision: 1, structureHash: expect.stringMatching(/^[a-f0-9]{64}$/u) });

    const rows = await service.from("textbook_units").select("unit_type, review_status, ingestion_run_id, provenance, confidence, ambiguity").eq("edition_id", fixture.editionId!).order("depth").order("sort_order");
    expect(rows.error).toBeNull();
    expect(rows.data).toEqual([
      expect.objectContaining({ unit_type: "lesson", review_status: "reviewed", ingestion_run_id: fixture.runId, provenance: expect.objectContaining({ reviewed: true, reviewedByUserId: reviewerId, sourceText: "Bài 1", fileId: fixture.fileId, pageId: fixture.pageIds[0] }) }),
      expect.objectContaining({ unit_type: "section", review_status: "reviewed", ingestion_run_id: fixture.runId, ambiguity: true }),
    ]);
  });

  it("fails closed with stable review checks and never publishes an edition", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `gate-${crypto.randomUUID()}`);
    await expect(reviewTextbookEdition(fixture.editionId!, reviewerId)).rejects.toMatchObject({
      code: "review_gate_failed",
      checks: ["file_sha_unverified", "reviewed_lessons_missing"],
    } satisfies Partial<TextbookStructureError>);

    const edition = await service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", fixture.editionId!).single();
    const outbox = await service.from("textbook_job_outbox").select("job_kind, job_id, payload, status").eq("ingestion_run_id", fixture.runId!);
    expect(edition.data).toEqual({ content_status: "processing", active_ingestion_run_id: fixture.runId });
    expect(outbox.data).toEqual([]);
  });

  it("sets review pointers only after every review gate is satisfied", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `success-${crypto.randomUUID()}`);
    const replaced = await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits);
    const file = await service.from("textbook_files").update({ error_code: null, extraction_status: "ready" }).eq("id", fixture.fileId!);
    expect(file.error).toBeNull();
    const storedFile = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    expect(storedFile.error).toBeNull();
    const run = await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: storedFile.data!.sha256 } }).eq("id", fixture.runId!);
    expect(run.error).toBeNull();
    const result = await reviewTextbookEdition(fixture.editionId!, reviewerId);
    expect(result).toEqual({
      editionId: fixture.editionId,
      ingestionRunId: fixture.runId,
      contentStatus: "review",
      structureRevision: 1,
      structureHash: replaced.structureHash,
      sourceHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });

    const edition = await service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", fixture.editionId!).single();
    const checkedFile = await service.from("textbook_files").select("current_ingestion_run_id").eq("id", fixture.fileId!).single();
    const outbox = await service.from("textbook_job_outbox").select("job_kind, job_id, payload, status").eq("ingestion_run_id", fixture.runId!).single();
    expect(edition.data).toEqual({ content_status: "review", active_ingestion_run_id: fixture.runId });
    expect(checkedFile.data).toEqual({ current_ingestion_run_id: fixture.runId });
    expect(outbox.data).toEqual({
      job_kind: "chunk",
      job_id: `chunk:${fixture.runId}:textbook-chunk-v2:1:${replaced.structureHash.slice(0, 12)}`,
      payload: {
        editionId: fixture.editionId,
        ingestionRunId: fixture.runId,
        chunkingVersion: "textbook-chunk-v2",
        structureRevision: 1,
        structureHash: replaced.structureHash,
        sourceHash: result.sourceHash,
      },
      status: "pending",
    });
  });

  it("records a reviewer-transcribed formula on the immutable page attestation", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `asset-${crypto.randomUUID()}`);
    const lesson = await service.from("textbook_lessons").insert({
      edition_id: fixture.editionId!,
      lesson_title: "Bài 1",
      page_start: 1,
      page_end: 1,
      source: "manual",
    });
    expect(lesson.error).toBeNull();
    await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits);
    const file = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: file.data!.sha256 } }).eq("id", fixture.runId!);
    const rendered = await service.from("textbook_pages")
      .update({
        rendered_image_path: `${fixture.editionId}/${fixture.runId}/pages/1.png`,
        rendered_image_size_bytes: 1234,
        rendered_image_sha256: "c".repeat(64),
      })
      .eq("id", fixture.pageIds[0]!)
      .select("id");
    expect(rendered.error).toBeNull();
    expect(rendered.data).toHaveLength(1);
    await reviewTextbookEdition(fixture.editionId!, reviewerId);
    const page = await service.from("textbook_pages").select("id, content_hash").eq("id", fixture.pageIds[0]!).single();
    expect(page.error).toBeNull();

    await expect(submitTextbookPageAssetReviews(fixture.editionId!, reviewerId, [{
      pageId: page.data!.id,
      expectedPageContentHash: page.data!.content_hash,
      assets: [{
        assetType: "formula",
        bbox: { x: 20, y: 80, width: 180, height: 40 },
        label: "Công thức diện tích",
        captionText: null,
        extractedText: "S = πr²",
      }],
    }])).resolves.toEqual({ editionId: fixture.editionId, reviewedPageIds: [page.data!.id] });

    const assets = await service.from("textbook_assets")
      .select("review_status, extracted_text, reviewed_page_content_hash, review_hash")
      .eq("page_id", page.data!.id);
    expect(assets.data).toEqual([expect.objectContaining({
      review_status: "reviewed",
      extracted_text: "S = πr²",
      reviewed_page_content_hash: page.data!.content_hash,
      review_hash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    })]);
    await expect(submitTextbookPageAssetReviews(fixture.editionId!, reviewerId, [{
      pageId: page.data!.id,
      expectedPageContentHash: page.data!.content_hash,
      assets: [],
    }])).rejects.toMatchObject({ code: "asset_review_locked" });

    const readiness = await getTextbookPublicationReadiness(fixture.editionId!);
    expect(readiness.checks).toEqual(expect.arrayContaining(["active_run_not_completed", "chunks_missing"]));
    expect(readiness.checks).not.toContain("asset_page_reviews_incomplete");
  });

  it("requires a server-authored decision for low-confidence OCR and machine blanks", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `reviewer-${crypto.randomUUID()}`);
    const nonPlatformId = await makeContentReviewer(fixture, `non-platform-${crypto.randomUUID()}`, false);
    await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits);
    const file = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    expect(file.error).toBeNull();
    await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: file.data!.sha256 } }).eq("id", fixture.runId!);

    const lowConfidence = await service
      .from("textbook_pages")
      .update({
        ocr_used: true,
        ocr_confidence: 0.4,
        layout: {
          version: 2,
          blocks: [
            { text: "Bài 1", x: 10, y: 20, width: 100, height: 12 },
            { text: "Khám phá 1", x: 10, y: 40, width: 120, height: 10 },
          ],
          arbitration: { selectedSource: "ocr", reviewRequired: true, reasons: ["low_ocr_confidence"], machineBlank: false },
          ocr: { confidence: 0.4 },
        },
      })
      .eq("id", fixture.pageIds[0]!);
    expect(lowConfidence.error).toBeNull();
    await expect(reviewTextbookEdition(fixture.editionId!, reviewerId)).rejects.toMatchObject({ code: "review_gate_failed", checks: ["ocr_review_required"] });

    await expect(replaceReviewedTextbookUnits(fixture.editionId!, nonPlatformId, fixture.runId!, 1, reviewedUnits, [
      { pdfPageNumber: 1, decision: "accept_selected" },
    ])).rejects.toMatchObject({ code: "invalid_reviewer" });
    await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 1, reviewedUnits, [
      { pdfPageNumber: 1, decision: "accept_selected" },
    ]);
    await expect(reviewTextbookEdition(fixture.editionId!, reviewerId)).resolves.toMatchObject({ contentStatus: "review" });

    const stored = await service.from("textbook_pages").select("layout").eq("id", fixture.pageIds[0]!).single();
    expect(stored.data?.layout).toMatchObject({
      reviewDecision: { decision: "accept_selected", reviewerUserId: reviewerId, reviewedAt: expect.stringMatching(/Z$/u) },
    });
  });

  it("accepts a coherent high-confidence OCR page without a manual decision", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `high-confidence-${crypto.randomUUID()}`);
    await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits);
    const file = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: file.data!.sha256 } }).eq("id", fixture.runId!);
    const selectedBlocks = [
      { text: "Bài 1", x: 10, y: 20, width: 100, height: 12 },
      { text: "Khám phá 1", x: 10, y: 40, width: 120, height: 10 },
    ];
    const updated = await service.from("textbook_pages").update({
      ocr_used: true,
      ocr_confidence: 0.9,
      layout: {
        version: 2,
        source: "ocr",
        needsOcr: true,
        width: 595,
        height: 842,
        coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
        blocks: selectedBlocks,
        native: { raw: "", normalized: "", blocks: [], assessment: { needsOcr: true, reason: "empty" } },
        ocr: { raw: "Trang 1", normalized: "Trang 1", blocks: selectedBlocks, confidence: 0.9 },
        arbitration: { selectedSource: "ocr", reviewRequired: false, reasons: [], similarity: null, machineBlank: false },
      },
    }).eq("id", fixture.pageIds[0]!);
    expect(updated.error).toBeNull();

    await expect(reviewTextbookEdition(fixture.editionId!, reviewerId)).resolves.toMatchObject({ contentStatus: "review" });
  });

  it("fails closed when a nonblank page has a malformed legacy layout", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `malformed-layout-${crypto.randomUUID()}`);
    await replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits);
    const file = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: file.data!.sha256 } }).eq("id", fixture.runId!);
    const updated = await service.from("textbook_pages").update({ layout: {} }).eq("id", fixture.pageIds[0]!);
    expect(updated.error).toBeNull();

    await expect(reviewTextbookEdition(fixture.editionId!, reviewerId)).rejects.toMatchObject({
      code: "review_gate_failed",
      checks: ["ocr_review_required"],
    });
  });

  it("fences concurrent revisions and locks the exact approved tree", async () => {
    const fixture = await createFixture(`${Date.now()}-${crypto.randomUUID()}`);
    const reviewerId = await makeContentReviewer(fixture, `race-${crypto.randomUUID()}`);
    const attempts = await Promise.allSettled([
      replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits),
      replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 0, reviewedUnits.map((unit) => ({ ...unit, title: `${unit.title} B` }))),
    ]);
    expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === "rejected")[0]).toMatchObject({ reason: { code: "structure_conflict" } });

    const file = await service.from("textbook_files").select("sha256").eq("id", fixture.fileId!).single();
    await service.from("textbook_ingestion_runs").update({ metrics: { verified_sha256: file.data!.sha256 } }).eq("id", fixture.runId!);
    await reviewTextbookEdition(fixture.editionId!, reviewerId);
    await expect(replaceReviewedTextbookUnits(fixture.editionId!, reviewerId, fixture.runId!, 1, reviewedUnits))
      .rejects.toMatchObject({ code: "structure_locked" });
    const changedPage = await service.from("textbook_pages").update({ normalized_text: "tampered" }).eq("id", fixture.pageIds[0]!);
    expect(changedPage.error?.message).toMatch(/textbook_approved_source_immutable/i);
  });
});
