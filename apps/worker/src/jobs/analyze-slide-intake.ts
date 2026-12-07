import { createHash, randomUUID } from "node:crypto";

import JSZip from "jszip";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createGateway,
  parseSlideLessonBriefV1,
  SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
  type AIGateway,
  type SlideLessonBriefV1,
} from "@soanday/ai-contracts";
import { normalizeMathDelimiters, parseDocxImageRels } from "@soanday/domain";

import { gatewayUsage, logAiUsage } from "../ai-usage.js";
import {
  assertZipResourceBudget,
  extractMaterialPages,
  extractPdfTextPages,
  MATERIAL_RESOURCE_LIMITS,
  MaterialResourceLimitError,
  type MaterialTextPage,
} from "../materials/material-text.js";
import { parseDocxBody, parseDocxStyles } from "../materials/sample-form-outline.js";
import { createServiceSupabase } from "../supabase.js";

const BUCKET = "slide-intakes";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_PAGES = 80;
const MAX_CHARACTERS = 120_000;

export interface AnalyzeSlideIntakeJob {
  intakeId: string;
}

export interface ClaimedSlideIntake {
  id: string;
  organizationId: string;
  ownerUserId: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  contentSha256: string;
  processingToken: string;
}

export interface AnalyzeSlideIntakeDependencies {
  claim(intakeId: string, processingToken: string): Promise<ClaimedSlideIntake | null>;
  download(path: string): Promise<Buffer>;
  persistReady(
    intakeId: string,
    processingToken: string,
    extractedText: string,
    analysis: SlideLessonBriefV1,
  ): Promise<void>;
  persistFailure(intakeId: string, processingToken: string, errorCode: string): Promise<void>;
  gateway: AIGateway;
  logUsage(success: boolean, gateway: AIGateway, claimed: ClaimedSlideIntake): Promise<void>;
  randomUuid(): string;
  provider: string;
  extractPages?(bytes: Buffer, mimeType: string): Promise<MaterialTextPage[]>;
}

export class SlideIntakeAnalysisError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "SlideIntakeAnalysisError";
  }
}

function throwIfError(error: { message?: string } | null): void {
  if (error) throw new Error(error.message ?? "slide_intake_database_error");
}

function productionDependencies(db: SupabaseClient = createServiceSupabase()): AnalyzeSlideIntakeDependencies {
  return {
    async claim(intakeId, processingToken) {
      const loaded = await db.from("slide_intakes")
        .select("id,organization_id,owner_user_id,status,storage_path,mime_type,size_bytes,content_sha256,expires_at")
        .eq("id", intakeId)
        .maybeSingle();
      throwIfError(loaded.error);
      const row = loaded.data;
      if (!row || row.status !== "queued") return null;
      if (!row.storage_path || new Date(row.expires_at).getTime() <= Date.now()) {
        if (new Date(row.expires_at).getTime() <= Date.now()) {
          const expired = await db.from("slide_intakes")
            .update({ status: "expired", error_code: "intake_expired" })
            .eq("id", intakeId).eq("status", "queued");
          throwIfError(expired.error);
        }
        return null;
      }
      const claimed = await db.from("slide_intakes").update({
        status: "processing",
        processing_token: processingToken,
        processing_started_at: new Date().toISOString(),
        error_code: null,
      }).eq("id", intakeId).eq("status", "queued").gt("expires_at", new Date().toISOString())
        .select("id").maybeSingle();
      throwIfError(claimed.error);
      if (!claimed.data) return null;
      return {
        id: row.id as string,
        organizationId: row.organization_id as string,
        ownerUserId: row.owner_user_id as string,
        storagePath: row.storage_path as string,
        mimeType: row.mime_type as string,
        sizeBytes: Number(row.size_bytes),
        contentSha256: row.content_sha256 as string,
        processingToken,
      };
    },
    async download(path) {
      const result = await db.storage.from(BUCKET).download(path);
      throwIfError(result.error);
      if (!result.data) throw new Error("slide_intake_download_empty");
      return Buffer.from(await result.data.arrayBuffer());
    },
    async persistReady(intakeId, processingToken, extractedText, analysis) {
      const result = await db.from("slide_intakes").update({
        status: "ready",
        extracted_text: extractedText,
        analysis,
        confirmed_brief: null,
        analysis_revision: 1,
        error_code: null,
        processing_token: null,
        processing_started_at: null,
      }).eq("id", intakeId).eq("status", "processing").eq("processing_token", processingToken)
        .select("id").maybeSingle();
      throwIfError(result.error);
      if (!result.data) throw new Error("slide_intake_claim_lost");
    },
    async persistFailure(intakeId, processingToken, errorCode) {
      const result = await db.from("slide_intakes").update({
        status: "failed",
        error_code: errorCode,
        extracted_text: null,
        analysis: null,
        confirmed_brief: null,
        processing_token: null,
        processing_started_at: null,
      }).eq("id", intakeId).eq("status", "processing").eq("processing_token", processingToken);
      throwIfError(result.error);
    },
    gateway: createGateway(),
    async logUsage(success, gateway, claimed) {
      await logAiUsage(db, {
        organizationId: claimed.organizationId,
        userId: claimed.ownerUserId,
        generationRunId: null,
        provider: process.env.AI_PROVIDER ?? "fake",
        alias: "planner",
        success,
        usage: gatewayUsage(gateway),
      });
    },
    randomUuid: randomUUID,
    provider: process.env.AI_PROVIDER ?? "fake",
  };
}

/**
 * DOCX → chữ cho bộ phân tích, GIỮ công thức. `extractDocxText` dẹt toàn bộ
 * XML nên mọi công thức OMML của Word biến mất hoặc thành chữ kiểu `a/b` —
 * đúng lỗi giáo viên nhìn thấy ở bước xác nhận. `parseDocxBody` đi qua cùng
 * một bộ quét thẻ với luồng đọc form giáo án: `m:oMath` thành `\(LaTeX\)`,
 * `w:drawing` thành token `[hình:…]`, heading/đậm/đánh số giữ tag `[H1]`…
 */
function docxToAnalysisText(documentXml: string, stylesXml: string, relsXml: string): string {
  const entries = parseDocxBody(
    documentXml,
    parseDocxStyles(stylesXml),
    undefined,
    parseDocxImageRels(relsXml),
  );
  return entries
    .map((entry) => {
      if (entry.kind === "para") return entry.tag ? `[${entry.tag}] ${entry.text}` : entry.text;
      return entry.rows.map((row) => `| ${row.join(" | ")} |`).join("\n");
    })
    .filter(Boolean)
    .join("\n");
}

async function extractPages(bytes: Buffer, mimeType: string): Promise<MaterialTextPage[]> {
  if (mimeType === "application/pdf") return extractPdfTextPages(bytes);
  if (mimeType === DOCX_MIME) {
    const archive = await JSZip.loadAsync(bytes);
    assertZipResourceBudget(archive);
    const documentFile = archive.file("word/document.xml");
    if (!documentFile) return [];
    const documentXml = await documentFile.async("string");
    if (Buffer.byteLength(documentXml, "utf8") > MATERIAL_RESOURCE_LIMITS.textBytes) {
      throw new MaterialResourceLimitError("textBytes");
    }
    const stylesXml = (await archive.file("word/styles.xml")?.async("string")) ?? "";
    const relsXml = (await archive.file("word/_rels/document.xml.rels")?.async("string")) ?? "";
    return [{ pageNumber: 1, text: docxToAnalysisText(documentXml, stylesXml, relsXml) }];
  }
  if (mimeType === "text/plain") return extractMaterialPages(bytes, mimeType);
  throw new SlideIntakeAnalysisError("unsupported_file_type");
}

function normalizeParagraphs(pages: MaterialTextPage[]): string {
  return pages.map((page) => page.text
    .replace(/\r\n?/gu, "\n")
    .split(/\n\s*\n/gu)
    .map((paragraph) => paragraph.replace(/\s+/gu, " ").trim())
    .filter(Boolean)
    .join("\n\n"))
    .filter(Boolean)
    .join("\n\n");
}

function analysisInput(text: string, errors?: string[]) {
  return {
    task: "analyze_slide_lesson_intake",
    instruction: "Đọc đúng nội dung giáo án và tạo bản tóm lược có cấu trúc để giáo viên kiểm tra trước khi tạo slide.",
    rules: [
      "Không bịa chuẩn đầu ra, hoạt động, thời lượng hoặc thông tin môn/lớp không có trong nguồn.",
      "Đặt metadata chưa chắc chắn thành null và ghi rõ trong uncertainties.",
      "Giữ các hoạt động theo đúng thứ tự xuất hiện trong giáo án.",
      "Công thức toán, lý, hoá viết dạng LaTeX trong \\(…\\) — ví dụ \\(\\frac{a}{b} = \\frac{c}{d}\\), \\(x^{2}\\), \\(\\ce{H2SO4}\\). Ký hiệu tuyến tính trong nguồn (a/b, (a+c)/(b+d), x^2, a:c:e = b:d:f) phải chuyển thành LaTeX tương đương, không giữ dạng viết tắt kiểu code.",
    ],
    sourceText: text,
    ...(errors ? { previousOutputErrors: errors } : {}),
  };
}

/** Chuẩn hoá mọi chuỗi trong bản tóm lược về đúng một dạng công thức `\(…\)`. */
function normalized(brief: SlideLessonBriefV1): SlideLessonBriefV1 {
  return {
    ...brief,
    title: normalizeMathDelimiters(brief.title),
    objectives: brief.objectives.map(normalizeMathDelimiters),
    focusPoints: brief.focusPoints.map(normalizeMathDelimiters),
    activities: brief.activities.map((activity) => ({
      ...activity,
      title: normalizeMathDelimiters(activity.title),
      purpose: normalizeMathDelimiters(activity.purpose),
      teacherActions: activity.teacherActions.map(normalizeMathDelimiters),
      studentActions: activity.studentActions.map(normalizeMathDelimiters),
    })),
  };
}

async function analyzeWithRepair(gateway: AIGateway, text: string): Promise<SlideLessonBriefV1> {
  try {
    const first = await gateway.generateStructured<unknown>(
      "planner",
      analysisInput(text),
      SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
    );
    const parsed = parseSlideLessonBriefV1(first);
    if (parsed.ok) return normalized(parsed.value);

    const repair = await gateway.generateStructured<unknown>(
      "planner",
      analysisInput(text, parsed.errors),
      SLIDE_LESSON_BRIEF_V1_JSON_SCHEMA,
    );
    const reparsed = parseSlideLessonBriefV1(repair);
    if (reparsed.ok) return normalized(reparsed.value);
    throw new SlideIntakeAnalysisError("analysis_invalid");
  } catch (error) {
    if (error instanceof SlideIntakeAnalysisError) throw error;
    throw new SlideIntakeAnalysisError("analysis_failed");
  }
}

function errorCode(error: unknown): string {
  if (error instanceof SlideIntakeAnalysisError) return error.code;
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("resource_limit_exceeded") || message.startsWith("textbook_resource_limit_exceeded")) {
    return "document_too_long";
  }
  return "extraction_failed";
}

export async function analyzeSlideIntake(
  { intakeId }: AnalyzeSlideIntakeJob,
  provided?: AnalyzeSlideIntakeDependencies,
): Promise<void> {
  const dependencies = provided ?? productionDependencies();
  const processingToken = dependencies.randomUuid();
  const claimed = await dependencies.claim(intakeId, processingToken);
  if (!claimed) return;

  try {
    const bytes = await dependencies.download(claimed.storagePath);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (bytes.byteLength !== claimed.sizeBytes || hash !== claimed.contentSha256) {
      throw new SlideIntakeAnalysisError("source_mismatch");
    }

    const pages = await (dependencies.extractPages ?? extractPages)(bytes, claimed.mimeType);
    if (pages.length > MAX_PAGES) throw new SlideIntakeAnalysisError("document_too_long");
    const text = normalizeParagraphs(pages);
    if (!text) {
      throw new SlideIntakeAnalysisError(
        claimed.mimeType === "application/pdf" ? "scanned_pdf_unsupported" : "document_empty",
      );
    }
    if (text.length > MAX_CHARACTERS) throw new SlideIntakeAnalysisError("document_too_long");

    let analysis: SlideLessonBriefV1;
    let success = false;
    try {
      analysis = await analyzeWithRepair(dependencies.gateway, text);
      success = true;
    } finally {
      await dependencies.logUsage(success, dependencies.gateway, claimed);
    }
    await dependencies.persistReady(intakeId, claimed.processingToken, text, analysis);
  } catch (error) {
    const code = errorCode(error);
    await dependencies.persistFailure(intakeId, claimed.processingToken, code).catch(() => undefined);
    throw error instanceof SlideIntakeAnalysisError ? error : new SlideIntakeAnalysisError(code);
  }
}
