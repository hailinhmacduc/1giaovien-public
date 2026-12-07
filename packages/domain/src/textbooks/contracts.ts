import { z } from "zod";

export type TextbookRightsStatus = "licensed" | "restricted" | "unverified" | "expired";

export interface TextbookImportManifestV1 {
  schemaVersion: "textbook-import-v1";
  seriesSlug: string;
  seriesNameVi: string;
  publisherName: string;
  gradeId: number;
  subjectSlug: string;
  title: string;
  volume: string | null;
  editionLabel: string;
  publicationYear: number | null;
  rightsStatus: TextbookRightsStatus;
}

export interface ReserveTextbookImportInput {
  manifest: TextbookImportManifestV1;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
}

export type TextbookImportBatchRowV1 = ReserveTextbookImportInput;

export interface IngestTextbookJob {
  fileId: string;
  ingestionRunId: string;
  pipelineVersion: "textbook-ingest-v1";
}

export interface ChunkTextbookJob {
  editionId: string;
  ingestionRunId: string;
  chunkingVersion: "textbook-chunk-v2";
  structureRevision: number;
  structureHash: string;
  sourceHash: string;
}

export interface PrepareTextbookAiJob {
  preparationRunId: string;
  preparationVersion: TextbookAiPreparationCompatibleVersion;
}

export interface CertifyTextbookLessonJob {
  certificationJobId: string;
  editionId: string;
  lessonId: string;
  certificationVersion: "sgk-system-cert-v1";
}

export interface TextbookLessonScopeReviewSubmission {
  expectedCatalogRevision: string;
  lessons: Array<{
    lessonId: string;
    pageStart: number;
    pageEnd: number;
  }>;
}

export const TEXTBOOK_AI_PREPARATION_VERSION = "sgk-ai-prep-v1" as const;
export const TEXTBOOK_AI_PREPARATION_COMPATIBLE_VERSIONS = [TEXTBOOK_AI_PREPARATION_VERSION] as const;
export type TextbookAiPreparationCompatibleVersion = typeof TEXTBOOK_AI_PREPARATION_COMPATIBLE_VERSIONS[number];

export type TextbookJobContractErrorCode =
  | "invalid_textbook_ingest_job"
  | "invalid_textbook_chunk_job"
  | "invalid_textbook_prepare_job";

export class TextbookJobContractError extends Error {
  constructor(readonly code: TextbookJobContractErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookJobContractError";
  }
}

const ingestTextbookJobSchema = z.object({
  fileId: z.string().uuid(),
  ingestionRunId: z.string().uuid(),
  pipelineVersion: z.literal("textbook-ingest-v1"),
}).strict();

const chunkTextbookJobSchema = z.object({
  editionId: z.string().uuid(),
  ingestionRunId: z.string().uuid(),
  chunkingVersion: z.literal("textbook-chunk-v2"),
  structureRevision: z.number().int().positive(),
  structureHash: z.string().regex(/^[a-f0-9]{64}$/u),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict();

const prepareTextbookAiJobSchema = z.object({
  preparationRunId: z.string().uuid(),
  preparationVersion: z.enum(TEXTBOOK_AI_PREPARATION_COMPATIBLE_VERSIONS),
}).strict();

const textbookLessonScopeReviewEntrySchema = z.object({
  lessonId: z.string().uuid(),
  pageStart: z.number().int().positive(),
  pageEnd: z.number().int().positive(),
}).strict().superRefine((lesson, context) => {
  if (lesson.pageEnd < lesson.pageStart) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pageEnd"],
      message: "textbook_lesson_scope_review_range_invalid",
    });
  }
});

export const textbookLessonScopeReviewSubmissionSchema = z.object({
  expectedCatalogRevision: z.string().regex(/^[a-f0-9]{64}$/u),
  lessons: z.array(textbookLessonScopeReviewEntrySchema).min(1).max(100),
}).strict().superRefine((input, context) => {
  const seenLessonIds = new Set<string>();
  for (const [index, lesson] of input.lessons.entries()) {
    if (seenLessonIds.has(lesson.lessonId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["lessons", index, "lessonId"],
        message: "textbook_lesson_scope_review_duplicate_lesson",
      });
    }
    seenLessonIds.add(lesson.lessonId);
  }
});

export class TextbookLessonScopeReviewContractError extends Error {
  constructor(readonly code: "invalid_textbook_lesson_scope_review_submission", options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookLessonScopeReviewContractError";
  }
}

export function parseIngestTextbookJob(input: unknown): IngestTextbookJob {
  const parsed = ingestTextbookJobSchema.safeParse(input);
  if (!parsed.success) {
    throw new TextbookJobContractError("invalid_textbook_ingest_job", { cause: parsed.error });
  }
  return parsed.data;
}

export function parseChunkTextbookJob(input: unknown): ChunkTextbookJob {
  const parsed = chunkTextbookJobSchema.safeParse(input);
  if (!parsed.success) {
    throw new TextbookJobContractError("invalid_textbook_chunk_job", { cause: parsed.error });
  }
  return parsed.data;
}

export function parsePrepareTextbookAiJob(input: unknown): PrepareTextbookAiJob {
  const parsed = prepareTextbookAiJobSchema.safeParse(input);
  if (!parsed.success) {
    throw new TextbookJobContractError("invalid_textbook_prepare_job", { cause: parsed.error });
  }
  return parsed.data;
}

export function parseTextbookLessonScopeReviewSubmission(input: unknown): TextbookLessonScopeReviewSubmission {
  const parsed = textbookLessonScopeReviewSubmissionSchema.safeParse(input);
  if (!parsed.success) {
    throw new TextbookLessonScopeReviewContractError("invalid_textbook_lesson_scope_review_submission", { cause: parsed.error });
  }
  return parsed.data;
}
