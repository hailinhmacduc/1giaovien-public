/**
 * Repairs rendered SGK page objects only when a locally held licensed PDF is
 * byte-identical to the database source file. It never alters page metadata or
 * uploads an image whose deterministic SHA-256 differs from the existing page
 * attestation. Intended for recovery of storage objects lost behind otherwise
 * valid `textbook_pages.rendered_image_*` metadata.
 *
 * Usage (with worker environment):
 *   tsx scripts/restore-sgk-rendered-pages.ts <edition-id> <ingestion-run-id> <licensed-pdf-path>
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import pg from "pg";

import { createServiceSupabase } from "../src/supabase.js";
import { createPdfLoadingTask, renderPdfPage } from "../src/textbooks/pdf-pages.js";

const BUCKET = "textbooks";

type Page = {
  pdfPageNumber: number;
  renderedImagePath: string;
  renderedImageSha256: string;
};

async function main(): Promise<void> {
  const [editionId, ingestionRunId, pdfPath] = process.argv.slice(2);
  if (!isUuid(editionId) || !isUuid(ingestionRunId) || !pdfPath) {
    throw new Error("usage: restore-sgk-rendered-pages <edition-id> <ingestion-run-id> <licensed-pdf-path>");
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

  const pdf = await readFile(pdfPath);
  const sourceSha256 = sha256(pdf);
  const db = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/u.test(process.env.DATABASE_URL) ? undefined : { rejectUnauthorized: false },
  });
  await db.connect();
  try {
    const source = await db.query<{ sha256: string }>(
      `select file.sha256
         from textbook_ingestion_runs run
         join textbook_files file on file.id = run.file_id
        where run.id = $1 and file.edition_id = $2`,
      [ingestionRunId, editionId],
    );
    if (source.rows.length !== 1 || source.rows[0]!.sha256 !== sourceSha256) {
      throw new Error("licensed_pdf_sha_mismatch");
    }
    const pages = await db.query<Page>(
      `select pdf_page_number as "pdfPageNumber", rendered_image_path as "renderedImagePath",
              rendered_image_sha256 as "renderedImageSha256"
         from textbook_pages
        where edition_id = $1 and ingestion_run_id = $2 and rendered_image_path is not null
        order by pdf_page_number`,
      [editionId, ingestionRunId],
    );
    if (pages.rows.length === 0 || pages.rows.some((page, index) => page.pdfPageNumber !== index + 1
      || !page.renderedImagePath || !/^[a-f0-9]{64}$/u.test(page.renderedImageSha256))) {
      throw new Error("rendered_page_metadata_invalid");
    }

    const service = createServiceSupabase();
    const document = await createPdfLoadingTask(pdf).promise;
    let restored = 0;
    try {
      for (const page of pages.rows) {
        const existing = await service.storage.from(BUCKET).download(page.renderedImagePath);
        if (existing.data) {
          const existingSha = sha256(Buffer.from(await existing.data.arrayBuffer()));
          if (existingSha !== page.renderedImageSha256) throw new Error("rendered_page_storage_hash_mismatch");
          continue;
        }
        if (!isNotFound(existing.error)) throw existing.error ?? new Error("rendered_page_storage_read_failed");
        const pdfPage = await document.getPage(page.pdfPageNumber);
        let rendered: Buffer;
        try {
          rendered = (await renderPdfPage(pdfPage, 2)).png;
        } finally {
          pdfPage.cleanup();
        }
        if (sha256(rendered) !== page.renderedImageSha256) throw new Error("rendered_page_rebuild_hash_mismatch");
        const uploaded = await service.storage.from(BUCKET).upload(page.renderedImagePath, rendered, {
          contentType: "image/png",
          upsert: false,
        });
        if (uploaded.error) throw uploaded.error;
        const verified = await service.storage.from(BUCKET).download(page.renderedImagePath);
        if (verified.error || !verified.data || sha256(Buffer.from(await verified.data.arrayBuffer())) !== page.renderedImageSha256) {
          throw new Error("rendered_page_restore_verification_failed");
        }
        restored += 1;
      }
    } finally {
      await document.destroy();
    }
    console.log(JSON.stringify({ editionId, ingestionRunId, pageCount: pages.rows.length, restored }));
  } finally {
    await db.end();
  }
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function isNotFound(error: unknown): boolean {
  return (error as { statusCode?: unknown } | null)?.statusCode === "404";
}

function isUuid(value: string | undefined): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : "restore_sgk_rendered_pages_failed");
  process.exitCode = 1;
});
