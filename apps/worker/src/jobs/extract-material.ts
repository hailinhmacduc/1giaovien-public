import JSZip from "jszip";
import pg from "pg";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "../supabase.js";
import {
  assertMaterialSourceBytes,
  assertZipResourceBudget,
  chunkMaterialPages,
  extractMaterialPages,
  extractDocxText,
  extractPdfTextPages,
  MaterialResourceLimitError,
  MATERIAL_RESOURCE_LIMITS,
  type MaterialTextChunk,
} from "../materials/material-text.js";

export interface ExtractMaterialJob {
  documentId: string;
}

const BUCKET = "materials";
const MAX_PROCESSING_ATTEMPTS = 3;
const PROCESSING_LEASE_MINUTES = 5;

interface ClaimedMaterial {
  id: string;
  storage_path: string;
  mime_type: string;
  leaseToken: string;
}

export async function extractMaterial({ documentId }: ExtractMaterialJob, providedDb?: SupabaseClient): Promise<void> {
  const db = providedDb ?? createServiceSupabase();
  let claimed: ClaimedMaterial | null = null;
  try {
    claimed = await claimMaterialAttempt(documentId);
    if (!claimed) return;

    const { data: blob, error: downloadError } = await db.storage.from(BUCKET).download(claimed.storage_path);
    if (downloadError) throw downloadError;
    const buffer = Buffer.from(await blob.arrayBuffer());
    assertMaterialSourceBytes(buffer.byteLength);
    const pages = claimed.mime_type === "application/pdf"
      ? await extractPdfTextPages(buffer)
      : claimed.mime_type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ? await extractDocxPages(buffer)
        : await extractMaterialPages(buffer, claimed.mime_type);
    const normalized = pages.map((page) => page.text.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n");
    if (!normalized) throw new Error("no_text_extracted");
    if (Buffer.byteLength(normalized, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
      throw new MaterialResourceLimitError("textBytes");
    }

    const chunks = chunkMaterialPages(pages);
    if (chunks.length > MATERIAL_RESOURCE_LIMITS.chunks) throw new MaterialResourceLimitError("chunks");
    await replaceMaterialChunks(documentId, claimed.leaseToken, normalized, chunks);
  } catch (error) {
    if (claimed) {
      await failMaterialAttempt(documentId, claimed.leaseToken, normalizeExtractionError(error)).catch((failureError) => {
        console.error("extractMaterial failed to persist failure state", failureError);
      });
    }
    throw error;
  }
}

async function claimMaterialAttempt(documentId: string): Promise<ClaimedMaterial | null> {
  const client = await connectDatabase();
  try {
    await client.query("begin");
    const locked = await client.query<{
      id: string;
      storage_path: string;
      mime_type: string;
      status: string;
      error_code: string | null;
      processing_started_at: Date | null;
      processing_lease_expires_at: Date | null;
      processing_attempt_count: number;
      stale: boolean;
    }>(
      `select id, storage_path, mime_type, status, error_code, processing_started_at,
              processing_lease_expires_at,
              processing_attempt_count,
              coalesce(processing_lease_expires_at <= clock_timestamp(),
                       processing_started_at < clock_timestamp() - ($2::text || ' minutes')::interval,
                       true) as stale
         from source_documents
        where id = $1
        for update`,
      [documentId, PROCESSING_LEASE_MINUTES],
    );
    const row = locked.rows[0];
    if (!row) {
      await client.query("commit");
      return null;
    }
    const staleProcessing = row.status === "processing" && row.stale;
    if (row.status !== "pending" && !staleProcessing) {
      await client.query("commit");
      return null;
    }
    if (staleProcessing && row.processing_attempt_count >= MAX_PROCESSING_ATTEMPTS) {
      await client.query(
        `update source_documents
            set status = 'failed', error_code = 'processing_stalled',
                processing_started_at = null, processing_lease_token = null,
                processing_lease_expires_at = null, processing_recovery_at = null
          where id = $1`,
        [documentId],
      );
      await client.query("commit");
      return null;
    }
    const leaseToken = randomUUID();
    const claimed = await client.query(
      `update source_documents
          set status = 'processing', error_code = null,
              processing_started_at = now(), processing_lease_token = $2,
              processing_lease_expires_at = now() + ($3::text || ' minutes')::interval,
              processing_recovery_at = now() + ($3::text || ' minutes')::interval,
              processing_attempt_count = processing_attempt_count + 1
        where id = $1`,
      [documentId, leaseToken, PROCESSING_LEASE_MINUTES],
    );
    if (claimed.rowCount !== 1) throw new Error("material_claim_failed");
    await client.query("commit");
    return { id: row.id, storage_path: row.storage_path, mime_type: row.mime_type, leaseToken };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function replaceMaterialChunks(documentId: string, leaseToken: string, extractedText: string, chunks: MaterialTextChunk[]): Promise<void> {
  const client = await connectDatabase();
  try {
    await client.query("begin");
    const locked = await client.query<{ status: string; processing_lease_token: string | null }>(
      "select status, processing_lease_token from source_documents where id = $1 for update",
      [documentId],
    );
    if (locked.rows[0]?.status !== "processing" || locked.rows[0]?.processing_lease_token !== leaseToken) {
      throw new Error("material_attempt_not_processing");
    }
    await client.query("delete from source_chunks where source_document_id = $1", [documentId]);
    for (let offset = 0; offset < chunks.length; offset += 500) {
      const batch = chunks.slice(offset, offset + 500);
      const values: unknown[] = [];
      const placeholders = batch.map((chunk, index) => {
        const base = index * 5;
        values.push(documentId, offset + index, chunk.text, chunk.pageStart, chunk.pageEnd);
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`;
      });
      await client.query(
        `insert into source_chunks (source_document_id, chunk_index, text, page_start, page_end) values ${placeholders.join(", ")}`,
        values,
      );
    }
    const ready = await client.query(
      `update source_documents
          set status = 'ready', extracted_text = $3, error_code = null,
              processing_started_at = null, processing_lease_token = null,
              processing_lease_expires_at = null, processing_recovery_at = null
        where id = $1 and status = 'processing' and processing_lease_token = $2`,
      [documentId, leaseToken, extractedText],
    );
    if (ready.rowCount !== 1) throw new Error("material_attempt_not_processing");
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function failMaterialAttempt(documentId: string, leaseToken: string, errorCode: string): Promise<void> {
  const client = await connectDatabase();
  try {
    await client.query(
      `update source_documents
          set status = 'failed', error_code = $3,
              processing_started_at = null, processing_lease_token = null,
              processing_lease_expires_at = null, processing_recovery_at = null
        where id = $1 and status = 'processing' and processing_lease_token = $2`,
      [documentId, leaseToken, errorCode],
    );
  } finally {
    await client.end();
  }
}

async function connectDatabase(): Promise<pg.Client> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  const client = new pg.Client({ connectionString, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  return client;
}

function normalizeExtractionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "no_text_extracted") return "no_text_extracted";
  if (message === "resource_limit_exceeded" || message.startsWith("resource_limit_exceeded:") || message.startsWith("textbook_resource_limit_exceeded:")) {
    return "resource_limit_exceeded";
  }
  if (/not found/i.test(message)) return "not_found";
  return "extraction_failed";
}

async function extractDocxPages(buffer: Buffer): Promise<[{ text: string; pageNumber: null }]> {
  const zip = await JSZip.loadAsync(buffer);
  assertZipResourceBudget(zip);
  return [{ text: await extractDocxText(zip), pageNumber: null }];
}
