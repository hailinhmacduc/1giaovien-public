import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import fontkit from "@pdf-lib/fontkit";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { TEXTBOOK_RESOURCE_LIMITS } from "@soanday/domain";
import pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { ingestTextbook, type IngestTextbookDependencies } from "../src/jobs/ingest-textbook.js";
import type { OcrPageResult, OcrProvenance, TextbookOcrProvider } from "../src/textbooks/tesseract-ocr.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const bucket = "textbooks";
const originalStorePageImages = process.env.TEXTBOOK_STORE_PAGE_IMAGES;

type Fixture = {
  seriesId?: string;
  textbookId?: string;
  editionId?: string;
  fileId?: string;
  runId?: string;
  extraRunIds: string[];
  storagePaths: string[];
};

const fixtures: Fixture[] = [];

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function newOcrProvider(
  result?: Omit<OcrPageResult, "coordinateSpace"> & { coordinateSpace?: OcrPageResult["coordinateSpace"] },
  provenance?: OcrProvenance,
) {
  let recognitionCount = 0;
  let closeCount = 0;
  const provider: TextbookOcrProvider = {
    async recognize(image) {
      recognitionCount += 1;
      if (!result) throw new Error("OCR must not run for this fixture");
      return {
        ...result,
        coordinateSpace: result.coordinateSpace ?? {
          kind: "pdf_viewport_top_left" as const,
          width: image.pageWidth,
          height: image.pageHeight,
        },
      };
    },
    async close() {
      closeCount += 1;
    },
    getProvenance() {
      return provenance;
    },
  };
  return { provider, recognitionCount: () => recognitionCount, closeCount: () => closeCount };
}

async function embedVietnameseFont(pdf: PDFDocument) {
  pdf.registerFontkit(fontkit);
  const fontPath = [
    process.env.TEXTBOOK_TEST_FONT,
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ].find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
  if (!fontPath) throw new Error("A Vietnamese TrueType test font is required (set TEXTBOOK_TEST_FONT).");
  return pdf.embedFont(await readFile(fontPath), { subset: true });
}

async function createTextLayerPdf(): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await embedVietnameseFont(pdf);
  const first = pdf.addPage([595, 842]);
  first.drawText("CHƯƠNG 1. CÔNG NGHỆ VÀ ĐỜI SỐNG", { x: 60, y: 760, size: 26, font });
  first.drawText("Bài 1: An toàn trong môi trường số", { x: 60, y: 710, size: 22, font });
  first.drawText("Học sinh nhận biết thiết bị số, trao đổi thông tin và sử dụng máy tính an toàn trong lớp học.", { x: 60, y: 660, size: 12, font });
  const second = pdf.addPage([595, 842]);
  second.drawText("GHI NHỚ", { x: 60, y: 760, size: 20, font });
  second.drawText("Em bảo vệ thông tin cá nhân, tôn trọng bạn bè và chỉ sử dụng thiết bị đúng mục đích học tập.", { x: 60, y: 710, size: 12, font });
  return Buffer.from(await pdf.save());
}

async function createScannedPdf(): Promise<Buffer> {
  const canvas = createCanvas(500, 180);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  context.font = "28px sans-serif";
  context.fillText("scanned textbook page", 40, 100);

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const image = await pdf.embedPng(canvas.toBuffer("image/png"));
  page.drawImage(image, { x: 48, y: 580, width: 500, height: 180 });
  return Buffer.from(await pdf.save());
}

async function ensurePrivateTextbookBucketContract(): Promise<void> {
  const current = await service.storage.getBucket(bucket);
  if (!current.data) {
    const created = await service.storage.createBucket(bucket, {
      public: false,
      allowedMimeTypes: ["application/pdf", "image/png"],
      fileSizeLimit: 67_108_864,
    });
    if (created.error && !/already exists/iu.test(created.error.message)) throw created.error;
  }
  const updated = await service.storage.updateBucket(bucket, {
    public: false,
    allowedMimeTypes: ["application/pdf", "image/png"],
    fileSizeLimit: 67_108_864,
  });
  if (updated.error) throw updated.error;
}

async function createFixture(
  pdf: Buffer,
  options: { reservedSha?: string; reservedSize?: number; editionId?: string } = {},
): Promise<Fixture> {
  const suffix = `${Date.now()}-${crypto.randomUUID()}`;
  const fixture: Fixture = { extraRunIds: [], storagePaths: [] };
  fixtures.push(fixture);

  const series = await service
    .from("textbook_series")
    .insert({ slug: `ingest-${suffix}`, name_vi: "Bộ sách kiểm thử ingestion" })
    .select("id")
    .single();
  if (series.error) throw series.error;
  fixture.seriesId = series.data.id;

  const textbook = await service
    .from("textbooks")
    .insert({
      series_id: fixture.seriesId,
      education_level_code: "primary",
      grade_id: 1,
      subject_id: "11111111-1111-1111-1111-111111111111",
      title: "Công nghệ 1",
      normalized_title: `cong-nghe-${suffix}`,
    })
    .select("id")
    .single();
  if (textbook.error) throw textbook.error;
  fixture.textbookId = textbook.data.id;

  if (options.editionId) {
    fixture.editionId = options.editionId;
  } else {
    const edition = await service
      .from("textbook_editions")
      .insert({
        textbook_id: fixture.textbookId,
        edition_label: "Bản ingestion",
        rights_status: "licensed",
        content_status: "processing",
      })
      .select("id")
      .single();
    if (edition.error) throw edition.error;
    fixture.editionId = edition.data.id;
  }

  fixture.fileId = crypto.randomUUID();
  const storagePath = `${fixture.editionId}/${fixture.fileId}/fixture.pdf`;
  fixture.storagePaths.push(storagePath, `${fixture.editionId}/${fixture.fileId}/unused.png`);
  const file = await service.from("textbook_files").insert({
    id: fixture.fileId,
    edition_id: fixture.editionId,
    storage_path: storagePath,
    original_filename: "fixture.pdf",
    mime_type: "application/pdf",
    size_bytes: options.reservedSize ?? pdf.byteLength,
    sha256: options.reservedSha ?? sha256(pdf),
    extraction_status: "extracting",
    extraction_version: "textbook-ingest-v1",
    reservation_key: `worker-test:${suffix}`,
    reservation_expires_at: new Date(Date.now() + 60_000).toISOString(),
  });
  if (file.error) throw file.error;

  const run = await service
    .from("textbook_ingestion_runs")
    .insert({
      file_id: fixture.fileId,
      pipeline_version: "textbook-ingest-v1",
      status: "queued",
      stage: "queued",
      job_id: `ingest:${fixture.fileId}:textbook-ingest-v1`,
    })
    .select("id")
    .single();
  if (run.error) throw run.error;
  fixture.runId = run.data.id;

  const filePointer = await service
    .from("textbook_files")
    .update({ current_ingestion_run_id: fixture.runId })
    .eq("id", fixture.fileId);
  if (filePointer.error) throw filePointer.error;
  const editionPointer = await service
    .from("textbook_editions")
    .update({ active_ingestion_run_id: fixture.runId, content_status: "processing" })
    .eq("id", fixture.editionId);
  if (editionPointer.error) throw editionPointer.error;

  const uploaded = await service.storage.from(bucket).upload(storagePath, pdf, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (uploaded.error) throw uploaded.error;
  return fixture;
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
  if (fixture.editionId && fixture.runId) {
    fixture.storagePaths.push(`${fixture.editionId}/${fixture.runId}/pages/1.png`);
  }
  await service.storage.from(bucket).remove([...new Set(fixture.storagePaths)]);
  const database = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  try {
    await database.query("begin");
    await database.query("set local session_replication_role = replica");
    const runIds = [...new Set([fixture.runId, ...fixture.extraRunIds].filter((id): id is string => Boolean(id)))];
    if (runIds.length > 0) {
      await database.query(`delete from textbook_storage_objects where ingestion_run_id = any($1::uuid[])`, [runIds]);
      await database.query(`delete from textbook_assets where page_id in (select id from textbook_pages where ingestion_run_id = any($1::uuid[]))`, [runIds]);
      await database.query(`delete from textbook_outcome_links where unit_id in (select id from textbook_units where ingestion_run_id = any($1::uuid[]))`, [runIds]);
      await database.query(`delete from textbook_chunks where ingestion_run_id = any($1::uuid[])`, [runIds]);
      await database.query(`delete from textbook_units where ingestion_run_id = any($1::uuid[])`, [runIds]);
      await database.query(`delete from textbook_pages where ingestion_run_id = any($1::uuid[])`, [runIds]);
      await database.query(`delete from textbook_job_outbox where ingestion_run_id = any($1::uuid[])`, [runIds]);
      await database.query(`delete from textbook_ingestion_runs where id = any($1::uuid[])`, [runIds]);
    }
    if (fixture.fileId) {
      await database.query(`delete from textbook_storage_objects where owner_kind = 'file' and owner_id = $1`, [fixture.fileId]);
      await database.query(`delete from textbook_files where id = $1`, [fixture.fileId]);
    }
    if (fixture.editionId && !fixtures.some((other) => other !== fixture && other.editionId === fixture.editionId)) {
      await database.query(`delete from textbook_editions where id = $1`, [fixture.editionId]);
    }
    if (fixture.textbookId) await database.query(`delete from textbooks where id = $1`, [fixture.textbookId]);
    if (fixture.seriesId) await database.query(`delete from textbook_series where id = $1`, [fixture.seriesId]);
    await database.query("commit");
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await database.end();
  }
}

function jobFor(fixture: Fixture) {
  return {
    fileId: fixture.fileId!,
    ingestionRunId: fixture.runId!,
    pipelineVersion: "textbook-ingest-v1" as const,
  };
}

function dependencies(ocrProvider: TextbookOcrProvider): IngestTextbookDependencies {
  return { service, ocrProvider };
}

function scannedOcrProvider() {
  return newOcrProvider({
    text: "Bài 1: Nhận biết máy tính. Nội dung bài học an toàn số cho học sinh trong lớp học.",
    confidence: 0.9,
    blocks: [{ text: "Bài 1: Nhận biết máy tính", x: 20, y: 20, width: 300, height: 24, fontName: null }],
  });
}

async function seedPartialRenderedObject(
  fixture: Fixture,
  contentType: string,
  storedBytes: (expected: Buffer) => Buffer,
): Promise<{ expected: Buffer; imagePath: string }> {
  const ocr = scannedOcrProvider();
  let expected: Buffer | undefined;
  const imagePath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
  fixture.storagePaths.push(imagePath);

  await expect(ingestTextbook(jobFor(fixture), {
    ...dependencies(ocr.provider),
    uploadRenderedPage: async (path, image) => {
      expected = Buffer.from(image);
      const uploaded = await service.storage.from(bucket).upload(path, storedBytes(expected), {
        contentType,
        upsert: false,
      });
      if (uploaded.error) throw uploaded.error;
      throw new Error("force a retry after the immutable object write");
    },
  })).rejects.toMatchObject({ code: "persist_failed" });

  if (!expected) throw new Error("rendered image was not captured");
  return { expected, imagePath };
}

async function expectFailedState(fixture: Fixture, code: string): Promise<void> {
  const [file, run, pages, units] = await Promise.all([
    service.from("textbook_files").select("extraction_status, error_code").eq("id", fixture.fileId!).single(),
    service.from("textbook_ingestion_runs").select("status, stage, error_code").eq("id", fixture.runId!).single(),
    service.from("textbook_pages").select("id").eq("ingestion_run_id", fixture.runId!),
    service.from("textbook_units").select("id").eq("ingestion_run_id", fixture.runId!),
  ]);
  for (const query of [file, run, pages, units]) if (query.error) throw query.error;
  expect(file.data).toEqual({ extraction_status: "failed", error_code: code });
  expect(run.data).toEqual({ status: "failed", stage: "failed", error_code: code });
  expect(pages.data).toEqual([]);
  expect(units.data).toEqual([]);
}

beforeEach(async () => {
  // Most of this suite verifies the immutable rendered-image contract. Keep it
  // explicit so production's opt-in image retention does not leak into tests.
  process.env.TEXTBOOK_STORE_PAGE_IMAGES = "1";
  await ensurePrivateTextbookBucketContract();
});

afterEach(async () => {
  for (const fixture of fixtures.splice(0).reverse()) await cleanupFixture(fixture);
  await ensurePrivateTextbookBucketContract();
});

afterAll(() => {
  if (originalStorePageImages === undefined) delete process.env.TEXTBOOK_STORE_PAGE_IMAGES;
  else process.env.TEXTBOOK_STORE_PAGE_IMAGES = originalStorePageImages;
});

describe("ingestTextbook", () => {
  it("streams the reserved object across multiple reads without materializing a Blob", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const ocr = newOcrProvider();
    const boundaries = [1, 17, 113, pdf.byteLength - 29, pdf.byteLength];
    const chunks = boundaries.map((end, index) => pdf.subarray(boundaries[index - 1] ?? 0, end));
    let readCount = 0;
    let asStreamCount = 0;
    let blobCount = 0;
    const response = {
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          const chunk = chunks.shift();
          if (!chunk) {
            controller.close();
            return;
          }
          readCount += 1;
          controller.enqueue(chunk);
        },
      }),
      async blob() {
        blobCount += 1;
        throw new Error("blob must never be called");
      },
    };
    const streamService = {
      storage: {
        async getBucket() {
          return { data: { public: false }, error: null };
        },
        from() {
          return {
            download() {
              return {
                async asStream() {
                  asStreamCount += 1;
                  return { data: response.body, error: null };
                },
                then(onFulfilled: (result: unknown) => unknown, onRejected: (error: unknown) => unknown) {
                  return response.blob()
                    .then((data) => onFulfilled({ data, error: null }), onRejected);
                },
              };
            },
          };
        },
      },
    } as unknown as SupabaseClient;

    await expect(ingestTextbook(jobFor(fixture), {
      service: streamService,
      ocrProvider: ocr.provider,
    })).resolves.toMatchObject({ pageCount: 2, ocrPageCount: 0 });

    expect(asStreamCount).toBe(1);
    expect(blobCount).toBe(0);
    expect(readCount).toBe(5);
  });

  it("streams and verifies the exact text-layer PDF before atomically persisting review data", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const ocr = newOcrProvider();

    const result = await ingestTextbook(jobFor(fixture), dependencies(ocr.provider));

    expect(result).toMatchObject({
      editionId: fixture.editionId,
      fileId: fixture.fileId,
      ingestionRunId: fixture.runId,
      pageCount: 2,
      ocrPageCount: 0,
      idempotent: false,
    });
    expect(ocr.recognitionCount()).toBe(0);
    expect(ocr.closeCount()).toBe(1);

    const [file, run, edition, pages, units, chunks] = await Promise.all([
      service.from("textbook_files").select("size_bytes, sha256, page_count, has_text_layer, extraction_status, current_ingestion_run_id, error_code").eq("id", fixture.fileId!).single(),
      service.from("textbook_ingestion_runs").select("status, stage, metrics, error_code").eq("id", fixture.runId!).single(),
      service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", fixture.editionId!).single(),
      service.from("textbook_pages").select("pdf_page_number, raw_text, normalized_text, layout, ocr_used, ocr_confidence, rendered_image_path, content_hash").eq("ingestion_run_id", fixture.runId!).order("pdf_page_number"),
      service.from("textbook_units").select("ingestion_run_id, unit_type, title, review_status, provenance, confidence, content_hash").eq("ingestion_run_id", fixture.runId!).order("sort_order"),
      service.from("textbook_chunks").select("id").eq("ingestion_run_id", fixture.runId!),
    ]);
    for (const query of [file, run, edition, pages, units]) if (query.error) throw query.error;

    expect(file.data).toMatchObject({
      size_bytes: pdf.byteLength,
      sha256: sha256(pdf),
      page_count: 2,
      has_text_layer: true,
      extraction_status: "ready",
      current_ingestion_run_id: fixture.runId,
      error_code: null,
    });
    expect(run.data).toMatchObject({
      status: "review",
      stage: "structure_review",
      error_code: null,
      metrics: {
        verified_sha256: sha256(pdf),
        verified_size_bytes: pdf.byteLength,
        page_count: 2,
        text_layer_page_count: 2,
        ocr_page_count: 0,
        machine_unit_count: expect.any(Number),
      },
    });
    expect(edition.data).toEqual({ content_status: "processing", active_ingestion_run_id: fixture.runId });
    expect(pages.data).toHaveLength(2);
    expect(pages.data?.[0]).toMatchObject({
      pdf_page_number: 1,
      raw_text: expect.stringContaining("Bài 1: An toàn"),
      normalized_text: expect.stringContaining("Bài 1: An toàn"),
      layout: expect.objectContaining({
        version: 2,
        needsOcr: false,
        source: "text_layer",
        native: expect.objectContaining({ raw: expect.stringContaining("Bài 1: An toàn"), assessment: expect.objectContaining({ reason: "text_layer_ok" }) }),
        ocr: null,
        arbitration: expect.objectContaining({ selectedSource: "native", reviewRequired: false, machineBlank: false }),
      }),
      ocr_used: false,
      ocr_confidence: null,
      rendered_image_path: null,
      content_hash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(units.data).toHaveLength(3);
    expect(chunks.data).toEqual([]);
    expect(units.data?.every((unit) => unit.ingestion_run_id === fixture.runId && unit.review_status === "machine")).toBe(true);
    expect(units.data?.some((unit) => unit.unit_type === "lesson" && unit.title.includes("Bài 1"))).toBe(true);
    expect(units.data?.every((unit) => typeof unit.provenance === "object" && /^[a-f0-9]{64}$/u.test(unit.content_hash))).toBe(true);
  });

  it("OCRs only the assessed scanned page and stores an immutable rendered PNG path", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const provenance: OcrProvenance = {
      engine: "tesseract-native",
      engineVersion: "5.4.1",
      language: "vie",
      modelSha256: "b2a041e55c451cc93b0d0c0e851d86bff64c10d8cc8824a1b73b86cc3a044551",
    };
    const ocr = newOcrProvider({
      text: "Bài 1: Nhận biết máy tính\nHọc sinh quan sát, trao đổi và sử dụng thiết bị số an toàn trong lớp học.",
      confidence: 0.9123,
      blocks: [
        { text: "Bài 1: Nhận biết máy tính", x: 40, y: 40, width: 360, height: 24, fontName: null },
        { text: "Học sinh quan sát, trao đổi và sử dụng thiết bị số an toàn trong lớp học.", x: 40, y: 100, width: 440, height: 12, fontName: null },
      ],
    }, provenance);

    await ingestTextbook(jobFor(fixture), dependencies(ocr.provider));

    expect(ocr.recognitionCount()).toBe(1);
    expect(ocr.closeCount()).toBe(1);
    const imagePath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
    fixture.storagePaths.push(imagePath);
    const [page, run, units, chunks, image, bucketConfig] = await Promise.all([
      service.from("textbook_pages").select("normalized_text, layout, ocr_used, ocr_confidence, rendered_image_path").eq("ingestion_run_id", fixture.runId!).single(),
      service.from("textbook_ingestion_runs").select("status, metrics").eq("id", fixture.runId!).single(),
      service.from("textbook_units").select("id, unit_type, review_status").eq("ingestion_run_id", fixture.runId!),
      service.from("textbook_chunks").select("id").eq("ingestion_run_id", fixture.runId!),
      service.storage.from(bucket).download(imagePath),
      service.storage.getBucket(bucket),
    ]);
    for (const query of [page, run, image, bucketConfig]) if (query.error) throw query.error;
    if (!image.data) throw new Error("rendered OCR image missing");
    const imageBytes = Buffer.from(await image.data.arrayBuffer());

    expect(page.data).toMatchObject({
      normalized_text: "Bài 1: Nhận biết máy tính Học sinh quan sát, trao đổi và sử dụng thiết bị số an toàn trong lớp học.",
      layout: expect.objectContaining({
        version: 2,
        needsOcr: true,
        source: "ocr",
        native: expect.objectContaining({ raw: "", assessment: expect.objectContaining({ reason: "empty" }) }),
        ocr: expect.objectContaining({ raw: expect.stringContaining("Bài 1"), confidence: 0.9123, provenance }),
        arbitration: expect.objectContaining({ selectedSource: "ocr", reviewRequired: false, machineBlank: false }),
        coordinateSpace: { kind: "pdf_viewport_top_left", width: 595, height: 842 },
      }),
      ocr_used: true,
      ocr_confidence: 0.9123,
      rendered_image_path: imagePath,
    });
    expect(run.data).toMatchObject({ status: "review", metrics: { page_count: 1, ocr_page_count: 1, text_layer_page_count: 0 } });
    expect(units.data).toEqual([expect.objectContaining({ unit_type: "lesson", review_status: "machine" })]);
    expect(chunks.data).toEqual([]);
    expect(imageBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(bucketConfig.data?.public).toBe(false);
    expect(bucketConfig.data?.allowed_mime_types).toEqual(expect.arrayContaining(["application/pdf", "image/png"]));
  });

  it("keeps selected OCR content, arbitration, and content hash independent from provenance", async () => {
    const pdf = await createScannedPdf();
    const withProvenanceFixture = await createFixture(pdf);
    const withoutProvenanceFixture = await createFixture(Buffer.concat([pdf, Buffer.from("\n% provenance-only comparison\n")]));
    const provenance: OcrProvenance = {
      engine: "tesseract-native",
      engineVersion: "5.4.1",
      language: "vie",
      modelSha256: "c".repeat(64),
    };
    const result = {
      text: "Bài 1: Nhận biết máy tính. Nội dung bài học an toàn số cho học sinh trong lớp học.",
      confidence: 0.9,
      blocks: [{ text: "Bài 1: Nhận biết máy tính", x: 20, y: 20, width: 300, height: 24, fontName: null }],
    };

    await ingestTextbook(jobFor(withProvenanceFixture), dependencies(newOcrProvider(result, provenance).provider));
    await ingestTextbook(jobFor(withoutProvenanceFixture), dependencies(newOcrProvider(result).provider));

    const [withProvenance, withoutProvenance] = await Promise.all([
      service.from("textbook_pages").select("normalized_text, content_hash, layout").eq("ingestion_run_id", withProvenanceFixture.runId!).single(),
      service.from("textbook_pages").select("normalized_text, content_hash, layout").eq("ingestion_run_id", withoutProvenanceFixture.runId!).single(),
    ]);
    if (withProvenance.error || withoutProvenance.error) throw withProvenance.error ?? withoutProvenance.error;

    const withLayout = withProvenance.data.layout as { blocks: unknown; arbitration: unknown; ocr: Record<string, unknown> | null };
    const withoutLayout = withoutProvenance.data.layout as { blocks: unknown; arbitration: unknown; ocr: Record<string, unknown> | null };
    expect(withProvenance.data.normalized_text).toBe(withoutProvenance.data.normalized_text);
    expect(withProvenance.data.content_hash).toBe(withoutProvenance.data.content_hash);
    expect(withLayout.blocks).toEqual(withoutLayout.blocks);
    expect(withLayout.arbitration).toEqual(withoutLayout.arbitration);
    expect(withLayout.ocr).toEqual({ ...withoutLayout.ocr, provenance });
  });

  it("fails closed without mutating a private bucket whose MIME allowlist is incomplete", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const changed = await service.storage.updateBucket(bucket, {
      public: false,
      allowedMimeTypes: ["application/pdf"],
    });
    if (changed.error) throw changed.error;

    await expect(ingestTextbook(jobFor(fixture), dependencies(scannedOcrProvider().provider))).rejects.toMatchObject({
      code: "persist_failed",
    });

    const unchanged = await service.storage.getBucket(bucket);
    expect(unchanged.error).toBeNull();
    expect(unchanged.data?.allowed_mime_types).toEqual(["application/pdf"]);
  });

  it("OCRs without requiring PNG bucket permission when rendered-page retention is disabled", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const changed = await service.storage.updateBucket(bucket, {
      public: false,
      allowedMimeTypes: ["application/pdf"],
    });
    if (changed.error) throw changed.error;
    delete process.env.TEXTBOOK_STORE_PAGE_IMAGES;

    await expect(ingestTextbook(jobFor(fixture), dependencies(scannedOcrProvider().provider)))
      .resolves.toMatchObject({ pageCount: 1, ocrPageCount: 1 });

    const page = await service
      .from("textbook_pages")
      .select("ocr_used, rendered_image_path")
      .eq("ingestion_run_id", fixture.runId!)
      .single();
    if (page.error) throw page.error;
    expect(page.data).toEqual({ ocr_used: true, rendered_image_path: null });
  });

  it.each([
    ["SHA-256", (pdf: Buffer) => ({ reservedSha: "0".repeat(64), reservedSize: pdf.byteLength }), true],
    ["byte-size underflow", (pdf: Buffer) => ({ reservedSha: sha256(pdf), reservedSize: pdf.byteLength + 1 }), true],
    ["byte-size overflow", (pdf: Buffer) => ({ reservedSha: sha256(pdf), reservedSize: pdf.byteLength - 1 }), false],
  ])("fails %s mismatches before any page or unit write", async (_label, reservation, completeObjectRead) => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf, reservation(pdf));
    const ocr = newOcrProvider();
    let extractionCount = 0;

    await expect(ingestTextbook(jobFor(fixture), {
      ...dependencies(ocr.provider),
      extractPages: async () => {
        extractionCount += 1;
        throw new Error("unverified bytes must never reach PDF extraction");
      },
    })).rejects.toMatchObject({ code: "checksum_mismatch" });

    expect(ocr.recognitionCount()).toBe(0);
    expect(ocr.closeCount()).toBe(1);
    expect(extractionCount).toBe(0);
    const [file, run, edition, pages, units] = await Promise.all([
      service.from("textbook_files").select("extraction_status, error_code").eq("id", fixture.fileId!).single(),
      service.from("textbook_ingestion_runs").select("status, stage, metrics, error_code").eq("id", fixture.runId!).single(),
      service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", fixture.editionId!).single(),
      service.from("textbook_pages").select("id").eq("ingestion_run_id", fixture.runId!),
      service.from("textbook_units").select("id").eq("ingestion_run_id", fixture.runId!),
    ]);
    for (const query of [file, run, edition, pages, units]) if (query.error) throw query.error;
    expect(file.data).toEqual({ extraction_status: "failed", error_code: "checksum_mismatch" });
    expect(run.data).toMatchObject({
      status: "failed",
      stage: "failed",
      error_code: "checksum_mismatch",
      metrics: {
        actual_size_bytes: pdf.byteLength,
        ...(completeObjectRead ? { actual_sha256: sha256(pdf) } : {}),
      },
    });
    if (!completeObjectRead) expect((run.data?.metrics as Record<string, unknown>).actual_sha256).toBeUndefined();
    expect(edition.data).toEqual({ content_status: "failed", active_ingestion_run_id: fixture.runId });
    expect(pages.data).toEqual([]);
    expect(units.data).toEqual([]);
  });

  it("returns an already reviewed run idempotently without downloading, OCR, or duplicate writes", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const firstOcr = newOcrProvider();
    await ingestTextbook(jobFor(fixture), dependencies(firstOcr.provider));
    const before = await service.from("textbook_units").select("id, content_hash").eq("ingestion_run_id", fixture.runId!).order("path");
    if (before.error) throw before.error;
    const secondOcr = newOcrProvider();
    const downloadMustNotRun = {
      ...dependencies(secondOcr.provider),
      downloadObject: async () => {
        throw new Error("download must not run for an idempotent retry");
      },
    } satisfies IngestTextbookDependencies;

    await expect(ingestTextbook(jobFor(fixture), downloadMustNotRun)).resolves.toMatchObject({ idempotent: true, pageCount: 2 });

    expect(secondOcr.recognitionCount()).toBe(0);
    expect(secondOcr.closeCount()).toBe(1);
    const after = await service.from("textbook_units").select("id, content_hash").eq("ingestion_run_id", fixture.runId!).order("path");
    expect(after.error).toBeNull();
    expect(after.data).toEqual(before.data);
  });

  it("fails closed when a retry reaches a human-reviewed tree", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const parentHash = `reviewed-parent-${crypto.randomUUID()}`;
    const childHash = `reviewed-child-${crypto.randomUUID()}`;
    const parent = await service.from("textbook_units").insert({
      edition_id: fixture.editionId,
      ingestion_run_id: fixture.runId,
      unit_type: "chapter",
      code: "1",
      title: "Chương do giáo viên duyệt",
      page_start: 1,
      page_end: 2,
      path: "/chapter-1",
      depth: 0,
      sort_order: 0,
      review_status: "reviewed",
      provenance: { reviewed: true },
      content_hash: parentHash,
    }).select("id").single();
    if (parent.error) throw parent.error;
    const child = await service.from("textbook_units").insert({
      edition_id: fixture.editionId,
      ingestion_run_id: fixture.runId,
      parent_id: parent.data.id,
      unit_type: "lesson",
      code: "1",
      title: "Bài do giáo viên duyệt",
      page_start: 1,
      page_end: 2,
      path: "/chapter-1/lesson-1",
      depth: 1,
      sort_order: 0,
      review_status: "reviewed",
      provenance: { reviewed: true },
      content_hash: childHash,
    }).select("id").single();
    if (child.error) throw child.error;
    const [failedRun, failedFile, failedEdition] = await Promise.all([
      service.from("textbook_ingestion_runs").update({ status: "failed", stage: "failed", error_code: "persist_failed", completed_at: new Date().toISOString() }).eq("id", fixture.runId!),
      service.from("textbook_files").update({ extraction_status: "failed", error_code: "persist_failed" }).eq("id", fixture.fileId!),
      service.from("textbook_editions").update({ content_status: "failed" }).eq("id", fixture.editionId!),
    ]);
    for (const query of [failedRun, failedFile, failedEdition]) if (query.error) throw query.error;

    await expect(ingestTextbook(jobFor(fixture), dependencies(newOcrProvider().provider)))
      .rejects.toMatchObject({ code: "persist_failed" });

    const [units, run] = await Promise.all([
      service.from("textbook_units")
        .select("id, parent_id, path, title, review_status, content_hash")
        .eq("ingestion_run_id", fixture.runId!)
        .order("depth"),
      service.from("textbook_ingestion_runs").select("status, stage, error_code").eq("id", fixture.runId!).single(),
    ]);
    if (units.error || run.error) throw units.error ?? run.error;
    expect(units.data).toEqual([
      {
        id: parent.data.id,
        parent_id: null,
        path: "/chapter-1",
        title: "Chương do giáo viên duyệt",
        review_status: "reviewed",
        content_hash: parentHash,
      },
      {
        id: child.data.id,
        parent_id: parent.data.id,
        path: "/chapter-1/lesson-1",
        title: "Bài do giáo viên duyệt",
        review_status: "reviewed",
        content_hash: childHash,
      },
    ]);
    expect(run.data).toEqual({ status: "failed", stage: "failed", error_code: "persist_failed" });
  });

  it("rejects a stale run after the edition pointer moves without failing or writing into the active run", async () => {
    const stalePdf = await createTextLayerPdf();
    const stale = await createFixture(stalePdf);
    const activePdf = await createScannedPdf();
    const active = await createFixture(activePdf, { editionId: stale.editionId });
    const ocr = newOcrProvider();

    await expect(ingestTextbook(jobFor(stale), dependencies(ocr.provider))).rejects.toMatchObject({ code: "textbook_run_not_active" });

    const [staleRun, activeRun, edition, stalePages, activePages] = await Promise.all([
      service.from("textbook_ingestion_runs").select("status, error_code").eq("id", stale.runId!).single(),
      service.from("textbook_ingestion_runs").select("status, error_code").eq("id", active.runId!).single(),
      service.from("textbook_editions").select("content_status, active_ingestion_run_id").eq("id", stale.editionId!).single(),
      service.from("textbook_pages").select("id").eq("ingestion_run_id", stale.runId!),
      service.from("textbook_pages").select("id").eq("ingestion_run_id", active.runId!),
    ]);
    for (const query of [staleRun, activeRun, edition, stalePages, activePages]) if (query.error) throw query.error;
    expect(ocr.recognitionCount()).toBe(0);
    expect(ocr.closeCount()).toBe(1);
    expect(staleRun.data).toEqual({ status: "failed", error_code: "textbook_run_not_active" });
    expect(activeRun.data).toEqual({ status: "queued", error_code: null });
    expect(edition.data).toEqual({ content_status: "processing", active_ingestion_run_id: active.runId });
    expect(stalePages.data).toEqual([]);
    expect(activePages.data).toEqual([]);
  });

  it("marks download failures with a stable code and can reclaim the same failed run", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const failedOcr = newOcrProvider();

    await expect(ingestTextbook(jobFor(fixture), {
      ...dependencies(failedOcr.provider),
      downloadObject: async () => {
        throw new Error("storage unavailable");
      },
    })).rejects.toMatchObject({ code: "download_failed" });
    await expectFailedState(fixture, "download_failed");
    expect(failedOcr.closeCount()).toBe(1);

    const retryOcr = newOcrProvider();
    await expect(ingestTextbook(jobFor(fixture), dependencies(retryOcr.provider))).resolves.toMatchObject({ idempotent: false, pageCount: 2 });
    expect(retryOcr.closeCount()).toBe(1);
  });

  it("reclaims an expired processing lease after process death and fences the abandoned attempt", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const abandonedLease = crypto.randomUUID();
    const expired = await service.from("textbook_ingestion_runs").update({
      status: "processing",
      stage: "download",
      attempt_count: 1,
      ingest_attempt_count: 1,
      lease_token: abandonedLease,
      lease_expires_at: new Date(Date.now() - 60_000).toISOString(),
      heartbeat_at: new Date(Date.now() - 120_000).toISOString(),
      started_at: new Date(Date.now() - 120_000).toISOString(),
    }).eq("id", fixture.runId!);
    if (expired.error) throw expired.error;

    await expect(ingestTextbook(jobFor(fixture), dependencies(newOcrProvider().provider)))
      .resolves.toMatchObject({ ingestionRunId: fixture.runId, idempotent: false });

    const run = await service.from("textbook_ingestion_runs")
      .select("status, attempt_count, lease_token, lease_expires_at, heartbeat_at")
      .eq("id", fixture.runId!).single();
    if (run.error) throw run.error;
    expect(run.data).toMatchObject({ status: "review", attempt_count: 2, lease_token: null, lease_expires_at: null });
    expect(run.data?.heartbeat_at).not.toBeNull();
  });

  it("commits attempts exhaustion and clears every lease instead of rolling terminal state back", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const setup = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await setup.connect();
    try {
      await setup.query("begin");
      await setup.query("set local session_replication_role = replica");
      await setup.query(
        "update textbook_ingestion_runs set attempt_count = 3, ingest_attempt_count = 3 where id = $1",
        [fixture.runId],
      );
      await setup.query("commit");
    } catch (error) {
      await setup.query("rollback");
      throw error;
    } finally {
      await setup.end();
    }
    const outbox = await service.from("textbook_job_outbox").insert({
      ingestion_run_id: fixture.runId!,
      job_kind: "ingest",
      job_id: `exhausted-ingest:${fixture.runId}`,
      payload: jobFor(fixture),
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    });
    if (outbox.error) throw outbox.error;

    await expect(ingestTextbook(jobFor(fixture), dependencies(newOcrProvider().provider)))
      .rejects.toMatchObject({ code: "attempts_exhausted" });

    const [run, file, edition, durableJob] = await Promise.all([
      service.from("textbook_ingestion_runs").select("status, stage, error_code, lease_token, lease_expires_at").eq("id", fixture.runId!).single(),
      service.from("textbook_files").select("extraction_status, error_code").eq("id", fixture.fileId!).single(),
      service.from("textbook_editions").select("content_status").eq("id", fixture.editionId!).single(),
      service.from("textbook_job_outbox").select("status, last_error_code").eq("ingestion_run_id", fixture.runId!).eq("job_kind", "ingest").single(),
    ]);
    if (run.error || file.error || edition.error || durableJob.error) throw run.error ?? file.error ?? edition.error ?? durableJob.error;
    expect(run.data).toEqual({ status: "failed", stage: "failed", error_code: "attempts_exhausted", lease_token: null, lease_expires_at: null });
    expect(file.data).toEqual({ extraction_status: "failed", error_code: "attempts_exhausted" });
    expect(edition.data).toEqual({ content_status: "failed" });
    expect(durableJob.data).toEqual({ status: "failed", last_error_code: "attempts_exhausted" });
  });

  it("terminalizes the durable ingest handoff on the third genuine transient failure", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const job = jobFor(fixture);
    const outbox = await service.from("textbook_job_outbox").insert({
      ingestion_run_id: fixture.runId!,
      job_kind: "ingest",
      job_id: `three-failures-ingest:${fixture.runId}`,
      payload: job,
      status: "dispatched",
      dispatched_at: new Date().toISOString(),
    });
    if (outbox.error) throw outbox.error;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(ingestTextbook(job, {
        ...dependencies(newOcrProvider().provider),
        downloadObject: async () => { throw new Error(`storage unavailable ${attempt}`); },
      })).rejects.toMatchObject({ code: "download_failed" });
    }

    const [run, durableJob] = await Promise.all([
      service.from("textbook_ingestion_runs")
        .select("status, stage, error_code, attempt_count, ingest_attempt_count, metrics, lease_token, lease_expires_at")
        .eq("id", fixture.runId!).single(),
      service.from("textbook_job_outbox")
        .select("status, last_error_code, lock_token, locked_until")
        .eq("ingestion_run_id", fixture.runId!).eq("job_kind", "ingest").single(),
    ]);
    if (run.error || durableJob.error) throw run.error ?? durableJob.error;
    expect(run.data).toMatchObject({
      status: "failed",
      stage: "failed",
      error_code: "attempts_exhausted",
      attempt_count: 3,
      ingest_attempt_count: 3,
      metrics: expect.objectContaining({ last_error_code: "download_failed" }),
      lease_token: null,
      lease_expires_at: null,
    });
    expect(durableJob.data).toEqual({
      status: "failed",
      last_error_code: "attempts_exhausted",
      lock_token: null,
      locked_until: null,
    });
  });

  it("does not let a superseded worker failure overwrite a newer fenced attempt", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    let rejectDownload!: (reason: Error) => void;
    const blockedDownload = new Promise<Buffer>((_resolve, reject) => { rejectDownload = reject; });
    const firstAttempt = ingestTextbook(jobFor(fixture), {
      ...dependencies(newOcrProvider().provider),
      downloadObject: async () => blockedDownload,
    });

    for (let index = 0; index < 50; index += 1) {
      const claimed = await service.from("textbook_ingestion_runs").select("status, lease_token").eq("id", fixture.runId!).single();
      if (claimed.data?.status === "processing" && claimed.data.lease_token) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const replacementLease = crypto.randomUUID();
    const expired = await service.from("textbook_ingestion_runs").update({
      lease_expires_at: new Date(Date.now() - 1_000).toISOString(),
    }).eq("id", fixture.runId!).eq("status", "processing");
    if (expired.error) throw expired.error;
    const replaced = await service.from("textbook_ingestion_runs").update({
      lease_token: replacementLease,
      lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
      heartbeat_at: new Date().toISOString(),
      error_code: null,
      attempt_count: 2,
      ingest_attempt_count: 2,
    }).eq("id", fixture.runId!).eq("status", "processing");
    if (replaced.error) throw replaced.error;

    rejectDownload(new Error("abandoned worker resumed after lease loss"));
    await expect(firstAttempt).rejects.toMatchObject({ code: "download_failed" });

    const [run, file] = await Promise.all([
      service.from("textbook_ingestion_runs").select("status, lease_token, error_code").eq("id", fixture.runId!).single(),
      service.from("textbook_files").select("extraction_status, error_code").eq("id", fixture.fileId!).single(),
    ]);
    if (run.error || file.error) throw run.error ?? file.error;
    expect(run.data).toEqual({ status: "processing", lease_token: replacementLease, error_code: null });
    expect(file.data).toEqual({ extraction_status: "extracting", error_code: null });
  });

  it("fails closed before download when the textbook bucket is not private", async () => {
    const pdf = await createTextLayerPdf();
    const fixture = await createFixture(pdf);
    const changed = await service.storage.updateBucket(bucket, {
      public: true,
      allowedMimeTypes: ["application/pdf"],
    });
    if (changed.error) throw changed.error;
    const ocr = newOcrProvider();

    await expect(ingestTextbook(jobFor(fixture), dependencies(ocr.provider))).rejects.toMatchObject({ code: "download_failed" });

    await expectFailedState(fixture, "download_failed");
    expect(ocr.recognitionCount()).toBe(0);
    expect(ocr.closeCount()).toBe(1);
  });

  it("distinguishes an invalid PDF from a page extraction failure", async () => {
    const invalidPdf = Buffer.from("%PDF-1.7\nnot a valid PDF body");
    const invalid = await createFixture(invalidPdf);
    const invalidOcr = newOcrProvider();
    await expect(ingestTextbook(jobFor(invalid), dependencies(invalidOcr.provider))).rejects.toMatchObject({ code: "invalid_pdf" });
    await expectFailedState(invalid, "invalid_pdf");

    const validPdf = await createTextLayerPdf();
    const extraction = await createFixture(validPdf);
    const extractionOcr = newOcrProvider();
    await expect(ingestTextbook(jobFor(extraction), {
      ...dependencies(extractionOcr.provider),
      extractPages: async () => {
        throw new Error("page extraction crashed");
      },
    } as IngestTextbookDependencies)).rejects.toMatchObject({ code: "page_extract_failed" });
    await expectFailedState(extraction, "page_extract_failed");
  });

  it("marks OCR failures before uploading or persisting a scanned page", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const ocr: TextbookOcrProvider = {
      async recognize() {
        throw new Error("OCR engine crashed");
      },
      async close() {},
    };
    const imagePath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;

    await expect(ingestTextbook(jobFor(fixture), dependencies(ocr))).rejects.toMatchObject({ code: "ocr_failed" });

    await expectFailedState(fixture, "ocr_failed");
    const image = await service.storage.from(bucket).download(imagePath);
    expect(image.error).not.toBeNull();
  });

  it("revalidates an injected OCR provider and terminalizes deterministic resource overflow", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const ocr = newOcrProvider({
      text: "x".repeat(TEXTBOOK_RESOURCE_LIMITS.textBytesPerPage + 1),
      confidence: 0.9,
      blocks: [],
    });

    await expect(ingestTextbook(jobFor(fixture), dependencies(ocr.provider))).rejects.toMatchObject({
      code: "resource_limit_exceeded",
    });
    await expectFailedState(fixture, "resource_limit_exceeded");
  });

  it("reuses the exact immutable OCR image when a partial persist failure is retried", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const firstOcr = newOcrProvider({
      text: "Bài 1: Nhận biết máy tính. Nội dung bài học an toàn số cho học sinh trong lớp học.",
      confidence: 0.9,
      blocks: [{ text: "Bài 1: Nhận biết máy tính", x: 20, y: 20, width: 300, height: 24, fontName: null }],
    });
    let driftRunId = "";
    const partialFailure = {
      ...dependencies(firstOcr.provider),
      uploadRenderedPage: async (path: string, image: Buffer) => {
        const uploaded = await service.storage.from(bucket).upload(path, image, { contentType: "image/png", upsert: false });
        if (uploaded.error) throw uploaded.error;
        const drift = await service.from("textbook_ingestion_runs").insert({
          file_id: fixture.fileId,
          pipeline_version: "textbook-ingest-v1",
          status: "queued",
          stage: "queued",
          job_id: `ingest:${fixture.fileId}:drift-${crypto.randomUUID()}`,
        }).select("id").single();
        if (drift.error) throw drift.error;
        driftRunId = drift.data.id;
        fixture.extraRunIds.push(driftRunId);
        const file = await service.from("textbook_files").update({ current_ingestion_run_id: driftRunId }).eq("id", fixture.fileId!);
        const edition = await service.from("textbook_editions").update({ active_ingestion_run_id: driftRunId }).eq("id", fixture.editionId!);
        if (file.error || edition.error) throw file.error ?? edition.error;
      },
    } as IngestTextbookDependencies;

    await expect(ingestTextbook(jobFor(fixture), partialFailure)).rejects.toMatchObject({ code: "persist_failed" });
    const imagePath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
    fixture.storagePaths.push(imagePath);
    const firstImage = await service.storage.from(bucket).download(imagePath);
    if (firstImage.error || !firstImage.data) throw firstImage.error ?? new Error("partial OCR image missing");
    const firstImageHash = sha256(Buffer.from(await firstImage.data.arrayBuffer()));
    expect(driftRunId).not.toBe("");

    const restoreFile = await service.from("textbook_files").update({ current_ingestion_run_id: fixture.runId }).eq("id", fixture.fileId!);
    const restoreEdition = await service.from("textbook_editions").update({ active_ingestion_run_id: fixture.runId, content_status: "processing" }).eq("id", fixture.editionId!);
    if (restoreFile.error || restoreEdition.error) throw restoreFile.error ?? restoreEdition.error;
    const retryOcr = newOcrProvider({
      text: "Bài 1: Nhận biết máy tính. Nội dung bài học an toàn số cho học sinh trong lớp học.",
      confidence: 0.9,
      blocks: [{ text: "Bài 1: Nhận biết máy tính", x: 20, y: 20, width: 300, height: 24, fontName: null }],
    });

    await expect(ingestTextbook(jobFor(fixture), dependencies(retryOcr.provider))).resolves.toMatchObject({ pageCount: 1, ocrPageCount: 1 });

    const retriedImage = await service.storage.from(bucket).download(imagePath);
    if (retriedImage.error || !retriedImage.data) throw retriedImage.error ?? new Error("retried OCR image missing");
    expect(sha256(Buffer.from(await retriedImage.data.arrayBuffer()))).toBe(firstImageHash);
    const activeRun = await service.from("textbook_ingestion_runs").select("status").eq("id", driftRunId).single();
    expect(activeRun.data).toEqual({ status: "queued" });
  });

  it.each([
    {
      label: "same bytes with image/png",
      contentType: "image/png",
      storedBytes: (image: Buffer) => image,
      accepted: true,
    },
    {
      label: "different bytes with image/png",
      contentType: "image/png",
      storedBytes: (_image: Buffer) => Buffer.from("not-the-rendered-png"),
      accepted: false,
    },
  ])("validates duplicate immutable PNG metadata and bytes: $label", async ({ contentType, storedBytes, accepted }) => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const seeded = await seedPartialRenderedObject(fixture, contentType, storedBytes);
    const retry = ingestTextbook(jobFor(fixture), dependencies(scannedOcrProvider().provider));

    if (accepted) {
      await expect(retry).resolves.toMatchObject({ pageCount: 1, ocrPageCount: 1 });
    } else {
      await expect(retry).rejects.toMatchObject({ code: "persist_failed" });
    }

    const info = await service.storage.from(bucket).info(seeded.imagePath);
    if (info.error || !info.data) throw info.error ?? new Error("seeded object info missing");
    expect(info.data.contentType).toBe(contentType);
    expect(info.data.size).toBe(storedBytes(seeded.expected).byteLength);
  });

  it("does not reuse an identical PNG stored under another run path", async () => {
    const pdf = await createScannedPdf();
    const fixture = await createFixture(pdf);
    const captureOcr = scannedOcrProvider();
    let expected: Buffer | undefined;
    await expect(ingestTextbook(jobFor(fixture), {
      ...dependencies(captureOcr.provider),
      uploadRenderedPage: async (_path, image) => {
        expected = Buffer.from(image);
        throw new Error("capture the image without writing the active run path");
      },
    })).rejects.toMatchObject({ code: "persist_failed" });
    if (!expected) throw new Error("rendered image was not captured");

    const otherRunPath = `${fixture.editionId}/${crypto.randomUUID()}/pages/1.png`;
    const activeRunPath = `${fixture.editionId}/${fixture.runId}/pages/1.png`;
    fixture.storagePaths.push(otherRunPath, activeRunPath);
    const otherUpload = await service.storage.from(bucket).upload(otherRunPath, expected, {
      contentType: "image/png",
      upsert: false,
    });
    if (otherUpload.error) throw otherUpload.error;

    await expect(ingestTextbook(jobFor(fixture), dependencies(scannedOcrProvider().provider)))
      .resolves.toMatchObject({ pageCount: 1, ocrPageCount: 1 });

    const [otherInfo, activeInfo] = await Promise.all([
      service.storage.from(bucket).info(otherRunPath),
      service.storage.from(bucket).info(activeRunPath),
    ]);
    if (otherInfo.error || activeInfo.error) throw otherInfo.error ?? activeInfo.error;
    expect(otherInfo.data?.size).toBe(expected.byteLength);
    expect(activeInfo.data).toMatchObject({ contentType: "image/png", size: expected.byteLength });
  });
});
