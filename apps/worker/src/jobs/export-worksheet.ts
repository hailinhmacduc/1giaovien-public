import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  convertMillimetersToTwip,
} from "docx";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseWorksheetDocumentV1, toStudentWorksheet, type WorksheetDocumentV1 } from "@soanday/domain";
import { createServiceSupabase } from "../supabase.js";

const BUCKET = "worksheets";
const DOCX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface ExportWorksheetJob {
  exportId: string;
  worksheetId: string;
  revisionId: string;
  view: "STUDENT" | "TEACHER";
}

export interface ExportWorksheetDependencies {
  db?: SupabaseClient;
}

export class WorksheetExportError extends Error {
  constructor(public readonly code: "worksheet_export_failed" | "worksheet_export_claim_lost" | "worksheet_document_invalid", message: string) {
    super(message);
    this.name = "WorksheetExportError";
  }
}

export async function exportWorksheet(job: ExportWorksheetJob, dependencies: ExportWorksheetDependencies = {}): Promise<void> {
  const db = dependencies.db ?? createServiceSupabase();
  let claimed = false;
  try {
    const exportResult = await db.from("worksheet_exports")
      .select("id, worksheet_id, revision_id, view, status")
      .eq("id", job.exportId)
      .maybeSingle();
    if (exportResult.error) throw exportResult.error;
    if (!exportResult.data) throw new WorksheetExportError("worksheet_export_failed", "Export not found");
    if (exportResult.data.status === "READY") return;
    const claim = await db.from("worksheet_exports")
      .update({ status: "PROCESSING", error_code: null })
      .eq("id", job.exportId)
      .eq("status", "QUEUED")
      .select("id")
      .maybeSingle();
    if (claim.error) throw claim.error;
    if (!claim.data) return;
    claimed = true;

    const worksheetResult = await db.from("worksheets").select("organization_id").eq("id", job.worksheetId).maybeSingle();
    if (worksheetResult.error) throw worksheetResult.error;
    const revisionResult = await db.from("worksheet_revisions").select("id, worksheet_id, document").eq("id", job.revisionId).maybeSingle();
    if (revisionResult.error) throw revisionResult.error;
    if (!worksheetResult.data || !revisionResult.data || revisionResult.data.worksheet_id !== job.worksheetId) throw new WorksheetExportError("worksheet_export_failed", "Export scope mismatch");
    const parsed = parseWorksheetDocumentV1(revisionResult.data.document);
    if (!parsed.ok) throw new WorksheetExportError("worksheet_document_invalid", parsed.errors.join("; "));
    const document = projectWorksheetForExport(parsed.value, job.view);
    const buffer = await buildWorksheetDocxBuffer(document, job.view);
    await ensureWorksheetsBucket(db);
    const storagePath = `${worksheetResult.data.organization_id}/${job.worksheetId}/${job.exportId}/${job.view.toLowerCase()}.docx`;
    const uploaded = await db.storage.from(BUCKET).upload(storagePath, buffer, { contentType: DOCX_CONTENT_TYPE, upsert: false });
    if (uploaded.error) throw uploaded.error;
    const ready = await db.from("worksheet_exports").update({ status: "READY", storage_path: storagePath, error_code: null }).eq("id", job.exportId).eq("status", "PROCESSING").select("id").maybeSingle();
    if (ready.error) throw ready.error;
    if (!ready.data) throw new WorksheetExportError("worksheet_export_claim_lost", "Export claim changed before ready persistence");
  } catch (error) {
    if (claimed) await db.from("worksheet_exports").update({ status: "FAILED", error_code: normalizeExportError(error) }).eq("id", job.exportId).eq("status", "PROCESSING");
    throw error;
  }
}

export function projectWorksheetForExport(document: WorksheetDocumentV1, view: "STUDENT" | "TEACHER"): WorksheetDocumentV1 {
  if (view === "TEACHER") return document;
  return toStudentWorksheet(document) as WorksheetDocumentV1;
}

export function formatWorksheetPrompt(prompt: string | Record<string, unknown>): string {
  if (typeof prompt === "string") return prompt;
  const textKeys = ["question", "text", "prompt", "statement", "instruction", "content"];
  const textKey = textKeys.find((key) => typeof prompt[key] === "string");
  const text = textKey ? String(prompt[textKey]) : Object.entries(prompt)
    .filter(([key, value]) => !["options", "choices", "answers", "note"].includes(key) && typeof value === "string")
    .map(([, value]) => String(value)).join(" ");
  const optionsValue = prompt.options ?? prompt.choices ?? prompt.answers;
  const options = Array.isArray(optionsValue)
    ? optionsValue.map((value, index) => `${String.fromCharCode(65 + index)}. ${String(value)}`)
    : optionsValue && typeof optionsValue === "object"
      ? Object.entries(optionsValue).map(([label, value]) => `${label}. ${String(value)}`)
      : [];
  const note = typeof prompt.note === "string" ? prompt.note : "";
  return [text || "Nội dung câu hỏi", ...options, note].filter(Boolean).join("\n");
}

export async function buildWorksheetDocxBuffer(document: WorksheetDocumentV1, view: "STUDENT" | "TEACHER"): Promise<Buffer> {
  const children: Paragraph[] = [];
  children.push(new Paragraph({ heading: HeadingLevel.TITLE, text: document.metadata.title }));
  children.push(new Paragraph({ text: `${document.metadata.subject} · Lớp ${document.metadata.grade} · ${view === "STUDENT" ? "Phiếu học tập" : "Bản giáo viên"}` }));
  children.push(new Paragraph({ text: "Họ và tên: ..................................................    Lớp: ................" }));
  for (const [sectionIndex, section] of document.sections.entries()) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, text: `${sectionIndex + 1}. ${section.title}` }));
    for (const [questionIndex, question] of section.questions.entries()) {
      children.push(new Paragraph({ text: `${questionIndex + 1}. ${formatWorksheetPrompt(question.prompt)}` }));
      children.push(new Paragraph({ text: "................................................................................................" }));
      if (view === "TEACHER") {
        children.push(new Paragraph({ children: [new TextRun({ text: `Đáp án: ${String(question.answer)}`, bold: true })] }));
        children.push(new Paragraph({ text: `Giải thích: ${question.explanation}` }));
      }
    }
  }
  return Packer.toBuffer(new Document({ sections: [{ properties: { page: { size: { width: convertMillimetersToTwip(210), height: convertMillimetersToTwip(297) } } }, children }] }));
}

async function ensureWorksheetsBucket(db: SupabaseClient): Promise<void> {
  const existing = await db.storage.getBucket(BUCKET);
  if (existing.data) {
    if (existing.data.public !== false) throw new WorksheetExportError("worksheet_export_failed", "Worksheet Storage bucket must be private");
    return;
  }
  if (existing.error && !/not found|does not exist/i.test(existing.error.message)) throw existing.error;
  const created = await db.storage.createBucket(BUCKET, { public: false });
  if (created.error && !/already exists/i.test(created.error.message)) throw created.error;
}

function normalizeExportError(error: unknown): string {
  if (error instanceof WorksheetExportError) return error.code;
  return "worksheet_export_failed";
}
