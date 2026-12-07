import IORedis, { type RedisOptions } from "ioredis";

/**
 * BullMQ queue name constants. Shared by the web app (enqueue-only, Task 10)
 * and the worker (consumer, Task 11+) so the two never drift apart.
 */
export const QUEUE = {
  generate: "lesson.generate",
  suggest: "curriculum.suggest",
  quality: "lesson.quality",
  render: "artifact.render",
  materialsExtract: "materials.extract",
  derivative: "derivative.generate",
  worksheet: "worksheet.generate",
  worksheetExport: "worksheet.export",
  textbookIngest: "textbook.ingest",
  textbookChunk: "textbook.chunk",
  textbookPrepare: "textbook.prepare",
  textbookCertify: "textbook.certify",
  interactiveFast: "ai.interactive.fast",
  interactiveAuthoring: "ai.interactive.authoring",
  lessonRewrite: "lesson.rewrite",
  slideIntake: "slide.intake",
  /** AI Slide Canvas: model tự thiết kế HTML từng slide + vẽ tranh minh hoạ. */
  slideCanvas: "slide.canvas",
  preschoolGenerate: "preschool.generate",
  /** Bóc đề kiểm tra giáo viên tải lên thành câu hỏi cho ngân hàng. */
  examExtract: "exam.extract",
  /** Sinh đề kiểm tra từ một ma trận đã chốt. */
  examGenerate: "exam.generate",
  /** AI soạn câu hỏi từ một giáo án trong kho vào ngân hàng câu hỏi. */
  examAuthor: "exam.author",
} as const;

export interface ExamExtractJobPayload {
  examPaperId: string;
}

export interface ExamGenerateJobPayload {
  examOutputId: string;
}

export interface PreschoolGenerateJobPayload {
  runId: string;
}

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

export interface WorksheetGenerateJobPayload {
  worksheetId: string;
  requestedByUserId: string;
}

export interface WorksheetExportJobPayload {
  exportId: string;
  worksheetId: string;
  revisionId: string;
  view: "STUDENT" | "TEACHER";
}

/**
 * Creates a new ioredis connection from `REDIS_URL` (or an explicit
 * override). BullMQ requires `maxRetriesPerRequest: null` on any connection
 * it owns, so that default is always applied and cannot be overridden.
 */
export function createRedisConnection(url?: string, options?: RedisOptions): IORedis {
  return new IORedis(url ?? process.env.REDIS_URL ?? "redis://localhost:6379", {
    ...options,
    maxRetriesPerRequest: null,
  });
}
