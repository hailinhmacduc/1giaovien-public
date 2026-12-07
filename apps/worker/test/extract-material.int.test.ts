import { config } from "dotenv";
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { extractMaterial } from "../src/jobs/extract-material.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const userIds: string[] = [];
const organizationIds: string[] = [];
const storagePaths: string[] = [];

async function seedDocument(content: Buffer, suffix: string, options: { extension?: string; mimeType?: string } = {}) {
  const extension = options.extension ?? "pdf";
  const mimeType = options.mimeType ?? "application/pdf";
  const email = `material_worker_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data: created, error: userError } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (userError) throw userError;
  const userId = created.user!.id;
  userIds.push(userId);
  const { data: org, error: orgError } = await admin.from("organizations").insert({ name: `Org ${email}` }).select("id").single();
  if (orgError) throw orgError;
  const organizationId = org!.id as string;
  organizationIds.push(organizationId);
  const { error: memberError } = await admin.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
  if (memberError) throw memberError;
  const id = crypto.randomUUID();
  const storagePath = `${organizationId}/${id}/${suffix}.${extension}`;
  storagePaths.push(storagePath);
  const { error: bucketError } = await admin.storage.createBucket("materials", { public: false });
  if (bucketError && !/already exists/i.test(bucketError.message)) throw bucketError;
  const { error: uploadError } = await admin.storage.from("materials").upload(storagePath, content, { contentType: mimeType });
  if (uploadError) throw uploadError;
  const { error: insertError } = await admin.from("source_documents").insert({ id, organization_id: organizationId, uploaded_by_user_id: userId, filename: `${suffix}.${extension}`, mime_type: mimeType, size_bytes: content.length, storage_path: storagePath, status: "pending", grade_id: 1, subject_id: SUBJECT_ID });
  if (insertError) throw insertError;
  return { id, storagePath };
}

async function seedDocxDocument(content: Buffer, suffix: string) {
  const seeded = await seedDocument(Buffer.from("%PDF-1.4\n%%EOF"), `${suffix}-placeholder`);
  await admin.storage.from("materials").remove([seeded.storagePath]);
  const storagePath = seeded.storagePath.replace(/-placeholder\.pdf$/, ".docx");
  storagePaths.push(storagePath);
  const upload = await admin.storage.from("materials").upload(storagePath, content, {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  if (upload.error) throw upload.error;
  const updated = await admin.from("source_documents").update({
    filename: `${suffix}.docx`,
    mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size_bytes: content.length,
    storage_path: storagePath,
  }).eq("id", seeded.id);
  if (updated.error) throw updated.error;
  return { id: seeded.id, storagePath };
}

async function twoPagePdf() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText("Page one addition", { x: 50, y: 700, font });
  pdf.addPage().drawText("Page two exercise", { x: 50, y: 700, font });
  return Buffer.from(await pdf.save());
}

afterAll(async () => {
  if (storagePaths.length > 0) await admin.storage.from("materials").remove(storagePaths);
  if (organizationIds.length > 0) await admin.from("organizations").delete().in("id", organizationIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("extractMaterial", () => {
  it("downloads a private PDF, extracts text, chunks it, and marks ready", async () => {
    const document = await seedDocument(Buffer.from("%PDF-1.4\nBT\n(Phép cộng trong phạm vi 10) Tj\nET\n%%EOF"), "ready");
    await extractMaterial({ documentId: document.id }, admin);
    const { data: row, error } = await admin.from("source_documents").select("status, extracted_text, error_code").eq("id", document.id).single();
    if (error) throw error;
    expect(row?.status).toBe("ready");
    expect(row?.extracted_text).toContain("Phép cộng trong phạm vi 10");
    const { data: chunks, error: chunkError } = await admin.from("source_chunks").select("chunk_index, text").eq("source_document_id", document.id).order("chunk_index");
    if (chunkError) throw chunkError;
    expect(chunks).toHaveLength(1);
    expect(chunks?.[0]?.text).toContain("Phép cộng");
  });

  it("marks a document failed when no text can be extracted", async () => {
    const document = await seedDocument(Buffer.from("%PDF-1.4\n%%EOF"), "empty");
    await expect(extractMaterial({ documentId: document.id }, admin)).rejects.toThrow("no_text_extracted");
    const { data: row, error } = await admin.from("source_documents").select("status, error_code").eq("id", document.id).single();
    if (error) throw error;
    expect(row?.status).toBe("failed");
    expect(row?.error_code).toBe("no_text_extracted");
  });

  it("records PDF page ranges and makes repeated delivery a no-op after ready", async () => {
    const document = await seedDocument(await twoPagePdf(), "pages");
    await extractMaterial({ documentId: document.id }, admin);
    const first = await admin.from("source_chunks").select("id, chunk_index, text, page_start, page_end").eq("source_document_id", document.id).order("chunk_index");
    if (first.error) throw first.error;
    expect(first.data).toMatchObject([
      { chunk_index: 0, page_start: 1, page_end: 1 },
      { chunk_index: 1, page_start: 2, page_end: 2 },
    ]);

    await extractMaterial({ documentId: document.id }, admin);
    const second = await admin.from("source_chunks").select("id, chunk_index, text, page_start, page_end").eq("source_document_id", document.id).order("chunk_index");
    if (second.error) throw second.error;
    expect(second.data).toEqual(first.data);
  });

  it("allows an explicit failed-to-pending retry to produce ready content", async () => {
    const document = await seedDocument(Buffer.from("%PDF-1.4\n%%EOF"), "retry");
    await expect(extractMaterial({ documentId: document.id }, admin)).rejects.toThrow("no_text_extracted");
    const replacement = Buffer.from("%PDF-1.4\nBT\n(Retry extracted text) Tj\nET\n%%EOF");
    const { error: replaceError } = await admin.storage.from("materials").update(document.storagePath, replacement, { contentType: "application/pdf" });
    if (replaceError) throw replaceError;
    const { error: retryError } = await admin.from("source_documents").update({ status: "pending", error_code: null }).eq("id", document.id).eq("status", "failed");
    if (retryError) throw retryError;

    await extractMaterial({ documentId: document.id }, admin);
    const { data, error } = await admin.from("source_documents").select("status, error_code, extracted_text").eq("id", document.id).single();
    if (error) throw error;
    expect(data?.status).toBe("ready");
    expect(data?.error_code).toBeNull();
    expect(data?.extracted_text).toContain("Retry extracted text");
  });

  it("extracts a valid DOCX archive rather than a literal-stream stand-in", async () => {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Phiếu học tập phân số</w:t></w:r></w:p></w:body></w:document>`);
    const document = await seedDocxDocument(await zip.generateAsync({ type: "nodebuffer" }), "valid-docx");

    await extractMaterial({ documentId: document.id }, admin);
    const row = await admin.from("source_documents").select("status, extracted_text").eq("id", document.id).single();
    expect(row.error).toBeNull();
    expect(row.data?.status).toBe("ready");
    expect(row.data?.extracted_text).toContain("Phiếu học tập phân số");
  });

  it("extracts TXT and XLSX uploads through their native MIME parsers", async () => {
    const textDocument = await seedDocument(Buffer.from("Tiết 1\nPhép cộng"), "valid-txt", { extension: "txt", mimeType: "text/plain" });
    await extractMaterial({ documentId: textDocument.id }, admin);
    const textRow = await admin.from("source_documents").select("status, extracted_text").eq("id", textDocument.id).single();
    expect(textRow.error).toBeNull();
    expect(textRow.data).toMatchObject({ status: "ready", extracted_text: "Tiết 1 Phép cộng" });

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["Tên", "Điểm"], ["An", 9]]), "Lớp 3");
    const workbookBytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const spreadsheetDocument = await seedDocument(workbookBytes, "valid-xlsx", {
      extension: "xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    await extractMaterial({ documentId: spreadsheetDocument.id }, admin);
    const spreadsheetRow = await admin.from("source_documents").select("status, extracted_text").eq("id", spreadsheetDocument.id).single();
    expect(spreadsheetRow.error).toBeNull();
    expect(spreadsheetRow.data?.status).toBe("ready");
    expect(spreadsheetRow.data?.extracted_text).toContain("Lớp 3 Tên Điểm An 9");
  });

  it("fails closed with a stable resource error before expanding a DOCX zip bomb", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", "x".repeat(33 * 1024 * 1024));
    const document = await seedDocxDocument(await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), "oversized-docx");

    await expect(extractMaterial({ documentId: document.id }, admin)).rejects.toThrow("resource_limit_exceeded");
    const row = await admin.from("source_documents").select("status, error_code").eq("id", document.id).single();
    expect(row.data).toEqual({ status: "failed", error_code: "resource_limit_exceeded" });
  });

  it("reclaims a stale processing lease with a fenced attempt and does not claim a live attempt", async () => {
    const stale = await seedDocument(Buffer.from("%PDF-1.4\nBT\n(Stale recovery text) Tj\nET\n%%EOF"), "stale");
    const staleToken = crypto.randomUUID();
    const staleUpdate = await admin.from("source_documents").update({
      status: "processing",
      processing_started_at: "2000-01-01T00:00:00.000Z",
      processing_lease_token: staleToken,
      processing_lease_expires_at: "2000-01-01T00:05:00.000Z",
      processing_recovery_at: "2000-01-01T00:05:00.000Z",
      processing_attempt_count: 1,
    }).eq("id", stale.id);
    if (staleUpdate.error) throw staleUpdate.error;
    await extractMaterial({ documentId: stale.id }, admin);
    const recovered = await admin.from("source_documents").select("status, processing_attempt_count, processing_started_at, processing_lease_token").eq("id", stale.id).single();
    expect(recovered.data).toEqual({ status: "ready", processing_attempt_count: 2, processing_started_at: null, processing_lease_token: null });

    const live = await seedDocument(Buffer.from("%PDF-1.4\nBT\n(Live attempt) Tj\nET\n%%EOF"), "live");
    const liveToken = crypto.randomUUID();
    const liveExpiry = new Date(Date.now() + 5 * 60_000).toISOString();
    const liveUpdate = await admin.from("source_documents").update({
      status: "processing",
      processing_started_at: new Date().toISOString(),
      processing_lease_token: liveToken,
      processing_lease_expires_at: liveExpiry,
      processing_recovery_at: liveExpiry,
      processing_attempt_count: 1,
    }).eq("id", live.id);
    if (liveUpdate.error) throw liveUpdate.error;
    await extractMaterial({ documentId: live.id }, admin);
    const untouched = await admin.from("source_documents").select("status, processing_attempt_count, processing_lease_token").eq("id", live.id).single();
    expect(untouched.data).toEqual({ status: "processing", processing_attempt_count: 1, processing_lease_token: liveToken });
  });

  it("fails a repeatedly stalled attempt after the bounded lease budget", async () => {
    const document = await seedDocument(Buffer.from("%PDF-1.4\nBT\n(Never duplicated) Tj\nET\n%%EOF"), "stalled-budget");
    const update = await admin.from("source_documents").update({
      status: "processing",
      processing_started_at: "2000-01-01T00:00:00.000Z",
      processing_lease_token: crypto.randomUUID(),
      processing_lease_expires_at: "2000-01-01T00:05:00.000Z",
      processing_recovery_at: "2000-01-01T00:05:00.000Z",
      processing_attempt_count: 3,
    }).eq("id", document.id);
    if (update.error) throw update.error;
    await extractMaterial({ documentId: document.id }, admin);
    const failed = await admin.from("source_documents").select("status, error_code, processing_started_at, processing_lease_token").eq("id", document.id).single();
    expect(failed.data).toEqual({ status: "failed", error_code: "processing_stalled", processing_started_at: null, processing_lease_token: null });
  });
});
