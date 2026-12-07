import { pathToFileURL } from "node:url";

import { UnrecoverableError, Worker } from "bullmq";
import type IORedis from "ioredis";
import {
  QUEUE,
  createRedisConnection,
  parseCertifyTextbookLessonJob,
  parseChunkTextbookJob,
  parseIngestTextbookJob,
  parsePrepareTextbookAiJob,
  type ChunkTextbookJob,
  type IngestTextbookJob,
  type LessonRewriteJobV1,
  type PreschoolGenerateJobPayload,
  type QueueName,
} from "@soanday/domain";
import {
  terminalizeTextbookAiPreparationJob,
  terminalizeTextbookOutboxJob,
  TEXTBOOK_PERMANENT_FAILURE_CODES,
} from "@soanday/db";

import { generateDerivative, type GenerateDerivativeJob } from "./jobs/generate-derivative.js";
import { extractExamPaper, type ExtractExamPaperJob } from "./jobs/extract-exam-paper.js";
import { generateExam, type GenerateExamJob } from "./jobs/generate-exam.js";
import { authorExamQuestions, type AuthorExamQuestionsJob } from "./jobs/author-exam-questions.js";
import { generateWorksheet, type GenerateWorksheetJob } from "./jobs/generate-worksheet.js";
import { exportWorksheet, type ExportWorksheetJob } from "./jobs/export-worksheet.js";
import { runGeneration, type RunGenerationJob } from "./jobs/generate-lesson.js";
import { runSuggestOutcomes, type SuggestOutcomesJob } from "./jobs/suggest-outcomes.js";
import { runFastInteractiveAi } from "./jobs/run-fast-interactive-ai.js";
import { runAuthoringInteractiveAi } from "./jobs/run-authoring-interactive-ai.js";
import {
  handleLessonRewriteFailedEvent,
  runLessonRewrite,
} from "./jobs/run-lesson-rewrite.js";
import { ingestTextbook } from "./jobs/ingest-textbook.js";
import { runQualityCheck, type RunQualityCheckJob } from "./jobs/quality-check.js";
import { renderDocx, type RenderDocxJob } from "./jobs/render-docx.js";
import { runChunkTextbook } from "./jobs/chunk-textbook.js";
import { runPrepareTextbookAi } from "./jobs/prepare-textbook-ai.js";
import { runCertifyTextbookLesson } from "./jobs/certify-textbook-lesson.js";
import { startTextbookOutboxReconciler } from "./textbook-outbox-reconciler.js";
import { startTextbookAiPreparationReconciler, type TextbookAiPreparationReconciler } from "./textbook-ai-preparation-reconciler.js";
import type { MaterialRecoveryReconciler } from "./material-recovery-reconciler.js";
import { textbookResourceAdmission } from "./textbooks/resource-admission.js";
import {
  startTextbookCertificationReconciler,
  type TextbookCertificationReconciler,
} from "./textbook-certification-reconciler.js";
import { startBillingReconciler } from "./billing-reconciler.js";
import { startAccountPurgeReconciler } from "./account-purge-reconciler.js";
import { startZaloLinkReconciler } from "./zalo-link-reconciler.js";
import { startZaloDigestReconciler } from "./zalo-digest-reconciler.js";
import { startWorkerHeartbeat } from "./ops/heartbeat.js";
import {
  startLessonRewriteDispatcher,
  type LessonRewriteDispatcher,
} from "./lesson-rewrite-dispatcher.js";
import {
  parseWorkerProfile,
  profileStartsAccountPurgeReconciler,
  profileStartsBillingReconciler,
  profileStartsLessonRewriteDispatcher,
  profileStartsPreschoolReconciler,
  profileStartsSlideIntakeCleanup,
  profileStartsTextbookReconcilers,
  profileStartsZaloReconcilers,
  queueNamesForProfile,
  type WorkerProfile,
} from "./worker-profile.js";
import { runPreschoolGeneration } from "./preschool/generate.js";
import { startPreschoolGenerationReconciler } from "./preschool/reconcile.js";
import { analyzeSlideIntake, type AnalyzeSlideIntakeJob } from "./jobs/analyze-slide-intake.js";
import { runAiSlideCanvasJob } from "./jobs/ai-slide-canvas.js";
import type { AiSlideCanvasJobPayload } from "@soanday/domain";
import {
  startSlideIntakeCleanupReconciler,
  type SlideIntakeCleanupReconciler,
} from "./slide-intake-cleanup-reconciler.js";

const TEXTBOOK_WORKER_CONCURRENCY = 1;
const MAX_LESSON_GENERATE_CONCURRENCY = 8;

/** Parses the bounded concurrency knob used by the long-running AI queue. */
export function parseWorkerConcurrency(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_LESSON_GENERATE_CONCURRENCY);
}

interface WorkerConcurrencyEnvironment {
  LESSON_GENERATE_CONCURRENCY?: string;
  LESSON_REWRITE_CONCURRENCY?: string;
  AI_SUGGEST_CONCURRENCY?: string;
  AI_FAST_CONCURRENCY?: string;
  AI_AUTHORING_CONCURRENCY?: string;
}

export interface WorkerConcurrencies {
  lessonGenerate: number;
  lessonRewrite: number;
  suggestion: number;
  interactiveFast: number;
  interactiveAuthoring: number;
}

export function resolveWorkerConcurrencies(env: WorkerConcurrencyEnvironment): WorkerConcurrencies {
  return {
    lessonGenerate: parseWorkerConcurrency(env.LESSON_GENERATE_CONCURRENCY),
    lessonRewrite: parseWorkerConcurrency(env.LESSON_REWRITE_CONCURRENCY ?? "2"),
    suggestion: parseWorkerConcurrency(env.AI_SUGGEST_CONCURRENCY ?? "2"),
    interactiveFast: parseWorkerConcurrency(env.AI_FAST_CONCURRENCY ?? "2"),
    interactiveAuthoring: parseWorkerConcurrency(env.AI_AUTHORING_CONCURRENCY ?? "2"),
  };
}

export function workerConcurrencyForQueue(
  queueName: QueueName,
  concurrencies: WorkerConcurrencies,
): number {
  switch (queueName) {
    case QUEUE.generate:
      return concurrencies.lessonGenerate;
    case QUEUE.lessonRewrite:
      return concurrencies.lessonRewrite;
    case QUEUE.suggest:
      return concurrencies.suggestion;
    case QUEUE.interactiveFast:
      return concurrencies.interactiveFast;
    case QUEUE.interactiveAuthoring:
    case QUEUE.slideIntake:
    case QUEUE.slideCanvas:
      return concurrencies.interactiveAuthoring;
    default:
      return 1;
  }
}

const WORKER_CONCURRENCIES = resolveWorkerConcurrencies(process.env);

/** Creates only the queue consumers owned by the selected worker profile. */
export function createWorkers(
  connection: IORedis,
  options: { prefix?: string; profile?: WorkerProfile } = {},
): Worker[] {
  const enabledQueues = new Set(queueNamesForProfile(options.profile ?? "all"));
  const workers: Worker[] = [];

  if (enabledQueues.has(QUEUE.generate)) {
    workers.push(new Worker<RunGenerationJob>(
      QUEUE.generate,
      async (job) => {
        await runGeneration({
          ...job.data,
          attemptsMade: job.attemptsMade,
          maxAttempts: job.opts.attempts,
        });
      },
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.generate, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    ));
  }
  if (enabledQueues.has(QUEUE.suggest)) {
    workers.push(new Worker<SuggestOutcomesJob>(
      QUEUE.suggest,
      async (job) => runSuggestOutcomes(job.data),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.suggest, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    ));
  }
  if (enabledQueues.has(QUEUE.lessonRewrite)) {
    const lessonRewriteWorker = new Worker<LessonRewriteJobV1>(
      QUEUE.lessonRewrite,
      async (job) => runLessonRewrite(job.data, {
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts ?? 1,
      }),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.lessonRewrite, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    );
    lessonRewriteWorker.on("failed", (job, error) => {
      void handleLessonRewriteFailedEvent(job, error).catch(() => {
        console.error("lesson_rewrite_terminal_settlement_failed");
      });
    });
    workers.push(lessonRewriteWorker);
  }
  if (enabledQueues.has(QUEUE.interactiveFast)) {
    workers.push(new Worker(
      QUEUE.interactiveFast,
      async (job) => runFastInteractiveAi(job.data),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.interactiveFast, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    ));
  }
  if (enabledQueues.has(QUEUE.interactiveAuthoring)) {
    workers.push(new Worker(
      QUEUE.interactiveAuthoring,
      async (job) => runAuthoringInteractiveAi(job.data, { attemptsMade: job.attemptsMade, maxAttempts: job.opts.attempts }),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.interactiveAuthoring, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    ));
  }
  if (enabledQueues.has(QUEUE.quality)) {
    workers.push(new Worker<RunQualityCheckJob>(
      QUEUE.quality,
      async (job) => {
        await runQualityCheck(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.render)) {
    workers.push(new Worker<RenderDocxJob>(
      QUEUE.render,
      async (job) => {
        await renderDocx(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.derivative)) {
    workers.push(new Worker<GenerateDerivativeJob>(
      QUEUE.derivative,
      async (job) => {
        await generateDerivative(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.examExtract)) {
    workers.push(new Worker<ExtractExamPaperJob>(
      QUEUE.examExtract,
      async (job) => {
        await extractExamPaper(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.examGenerate)) {
    workers.push(new Worker<GenerateExamJob>(
      QUEUE.examGenerate,
      async (job) => {
        await generateExam(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.examAuthor)) {
    workers.push(new Worker<AuthorExamQuestionsJob>(
      QUEUE.examAuthor,
      // Kết quả trả về được BullMQ lưu vào returnvalue; web đọc lại để báo số câu đã thêm.
      async (job) => authorExamQuestions(job.data),
      { connection, prefix: options.prefix, concurrency: 3 },
    ));
  }
  if (enabledQueues.has(QUEUE.worksheet)) {
    workers.push(new Worker<GenerateWorksheetJob>(
      QUEUE.worksheet,
      async (job) => {
        await generateWorksheet(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.worksheetExport)) {
    workers.push(new Worker<ExportWorksheetJob>(
      QUEUE.worksheetExport,
      async (job) => {
        await exportWorksheet(job.data);
      },
      { connection, prefix: options.prefix },
    ));
  }
  if (enabledQueues.has(QUEUE.textbookIngest)) {
    workers.push(new Worker<IngestTextbookJob>(
      QUEUE.textbookIngest,
      async (job) => {
        try {
          let parsed: IngestTextbookJob;
          try {
            parsed = parseIngestTextbookJob(job.data);
          } catch (error) {
            await terminalizeMalformedJob(job.id, "invalid_textbook_ingest_job");
            throw error;
          }
          await textbookResourceAdmission.run((signal) => ingestTextbook(parsed, { signal }));
        } catch (error) {
          if (isPermanentTextbookFailure(error)) throw new UnrecoverableError(errorMessage(error));
          throw error;
        }
      },
      { connection, concurrency: TEXTBOOK_WORKER_CONCURRENCY, prefix: options.prefix, lockDuration: 120_000, stalledInterval: 30_000 },
    ));
  }
  if (enabledQueues.has(QUEUE.textbookChunk)) {
    workers.push(new Worker<ChunkTextbookJob>(
      QUEUE.textbookChunk,
      async (job) => {
        try {
          let parsed: ChunkTextbookJob;
          try {
            parsed = parseChunkTextbookJob(job.data);
          } catch (error) {
            await terminalizeMalformedJob(job.id, "invalid_textbook_chunk_job");
            throw error;
          }
          await textbookResourceAdmission.run(() => runChunkTextbook(parsed));
        } catch (error) {
          if (isPermanentTextbookFailure(error)) throw new UnrecoverableError(errorMessage(error));
          throw error;
        }
      },
      { connection, concurrency: TEXTBOOK_WORKER_CONCURRENCY, prefix: options.prefix, lockDuration: 120_000, stalledInterval: 30_000 },
    ));
  }
  if (enabledQueues.has(QUEUE.textbookPrepare)) {
    workers.push(new Worker(
      QUEUE.textbookPrepare,
      async (job) => {
        try {
          let parsed;
          try {
            parsed = parsePrepareTextbookAiJob(job.data);
          } catch (error) {
            await terminalizeMalformedPreparationJob(job.id);
            throw error;
          }
          await textbookResourceAdmission.run(() => runPrepareTextbookAi(parsed));
        } catch (error) {
          if (isPermanentPreparationFailure(error)) throw new UnrecoverableError(errorMessage(error));
          throw error;
        }
      },
      { connection, concurrency: TEXTBOOK_WORKER_CONCURRENCY, prefix: options.prefix, lockDuration: 120_000, stalledInterval: 30_000 },
    ));
  }
  if (enabledQueues.has(QUEUE.textbookCertify)) {
    workers.push(new Worker(
      QUEUE.textbookCertify,
      async (job) => {
        let parsed;
        try {
          parsed = parseCertifyTextbookLessonJob(job.data);
        } catch {
          throw new UnrecoverableError("invalid_textbook_certification_job");
        }
        try {
          return await textbookResourceAdmission.run(() => runCertifyTextbookLesson(parsed));
        } catch (error) {
          throw toWorkerCertificationError(error);
        }
      },
      { connection, concurrency: TEXTBOOK_WORKER_CONCURRENCY, prefix: options.prefix, lockDuration: 120_000, stalledInterval: 30_000 },
    ));
  }
  if (enabledQueues.has(QUEUE.preschoolGenerate)) {
    workers.push(createPreschoolGenerationWorker(connection, { prefix: options.prefix }));
  }
  if (enabledQueues.has(QUEUE.slideIntake)) {
    workers.push(new Worker<AnalyzeSlideIntakeJob>(
      QUEUE.slideIntake,
      async (job) => analyzeSlideIntake(job.data),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.slideIntake, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 360_000,
        stalledInterval: 30_000,
      },
    ));
  }
  if (enabledQueues.has(QUEUE.slideCanvas)) {
    // AI Slide Canvas: one design call (~40–90 s) + parallel illustrations
    // (~15–25 s each), so the lock is longer than the other authoring jobs.
    workers.push(new Worker<AiSlideCanvasJobPayload>(
      QUEUE.slideCanvas,
      async (job) => runAiSlideCanvasJob(job.data, undefined, { isFinalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1) }),
      {
        connection,
        concurrency: workerConcurrencyForQueue(QUEUE.slideCanvas, WORKER_CONCURRENCIES),
        prefix: options.prefix,
        lockDuration: 600_000,
        stalledInterval: 30_000,
      },
    ));
  }
  for (const worker of workers) registerWorkerLogging(worker);
  return workers;
}

/** Exported separately for isolated local fake-provider probes. */
export function createPreschoolGenerationWorker(
  connection: IORedis,
  options: { prefix?: string } = {},
): Worker<PreschoolGenerateJobPayload> {
  return new Worker<PreschoolGenerateJobPayload>(
    QUEUE.preschoolGenerate,
    async (job) => runPreschoolGeneration(job.data, {
      attemptsMade: job.attemptsMade,
      maxAttempts: job.opts.attempts,
    }),
    {
      connection,
      prefix: options.prefix,
      lockDuration: 120_000,
      stalledInterval: 30_000,
    },
  );
}

async function terminalizeMalformedJob(
  jobId: string | undefined,
  errorCode: "invalid_textbook_ingest_job" | "invalid_textbook_chunk_job",
): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || !jobId) return;
  await terminalizeTextbookOutboxJob(connectionString, jobId, errorCode);
}

async function terminalizeMalformedPreparationJob(jobId: string | undefined): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || !jobId) return;
  await terminalizeTextbookAiPreparationJob(connectionString, jobId, "invalid_textbook_prepare_job");
}

const PERMANENT_TEXTBOOK_FAILURES = new Set([
  "invalid_textbook_ingest_job",
  "invalid_textbook_chunk_job",
  ...TEXTBOOK_PERMANENT_FAILURE_CODES,
]);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const TERMINAL_CERTIFICATION_FAILURES = new Set([
  "trusted_text_missing",
  "lesson_range_missing",
  "machine_evidence_invalid",
  "job_payload_mismatch",
  "job_missing",
]);

export function toWorkerCertificationError(error: unknown): Error {
  const message = errorMessage(error);
  return TERMINAL_CERTIFICATION_FAILURES.has(message)
    ? new UnrecoverableError(message)
    : new Error(message);
}

function isPermanentTextbookFailure(error: unknown): boolean {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : errorMessage(error);
  return PERMANENT_TEXTBOOK_FAILURES.has(code);
}

function isPermanentPreparationFailure(error: unknown): boolean {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : errorMessage(error);
  return code === "invalid_textbook_prepare_job";
}

function registerWorkerLogging(worker: Worker): void {
  worker.on("completed", (job) => {
    console.log(`[worker] ${worker.name} job ${job.id} completed`);
  });
  worker.on("failed", (job, error) => {
    console.error(`[worker] ${worker.name} job ${job?.id} failed: ${error?.message}`, workerFailureContext(error));
  });
}

/**
 * Keeps operational failures diagnosable without logging SGK source content.
 * We deliberately log only error identity/SQL metadata, traversing a bounded
 * `cause` chain because ingestion normalizes every storage/DB exception to a
 * stable public error code.
 */
export function workerFailureContext(error: unknown): Array<Record<string, string>> {
  const context: Array<Record<string, string>> = [];
  const seen = new Set<object>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current) && context.length < 4) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    const entry: Record<string, string> = {};
    for (const key of ["name", "code", "constraint", "routine"] as const) {
      if (typeof record[key] === "string" && record[key].trim()) entry[key] = record[key];
    }
    if (current instanceof Error && current.message) entry.message = current.message.slice(0, 240);
    if (Object.keys(entry).length > 0) context.push(entry);
    current = record.cause;
  }
  return context;
}

function withShutdownTimeout<T>(operation: Promise<T>, label: string, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    timeout.unref();
    operation.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

/** Drains every consumer, then closes Redis even when one drain fails. */
export async function closeWorkerResources(
  workers: Worker[],
  connection: IORedis,
  timeoutMs = 30_000,
  heartbeat?: { close(): Promise<void> },
): Promise<void> {
  const abortTimer = setTimeout(() => {
    textbookResourceAdmission.abortActive(new Error("textbook worker shutdown deadline"));
  }, Math.max(1, Math.floor(timeoutMs / 2)));
  abortTimer.unref();
  const workerResults = await Promise.allSettled(
    workers.map((worker) => withShutdownTimeout(worker.close(), `worker ${worker.name || "unknown"}`, timeoutMs)),
  ).finally(() => clearTimeout(abortTimer));
  const heartbeatResult: PromiseSettledResult<void>[] = heartbeat
    ? await Promise.allSettled([withShutdownTimeout(heartbeat.close(), "application heartbeat shutdown", timeoutMs)])
    : [];
  let redisError: unknown;
  try {
    await withShutdownTimeout(connection.quit(), "Redis shutdown", timeoutMs);
  } catch (error) {
    redisError = error;
    connection.disconnect(false);
  }

  const errors = workerResults
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason);
  errors.push(...heartbeatResult
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason));
  if (redisError) errors.push(redisError);
  if (errors.length > 0) throw new AggregateError(errors, "worker shutdown failed");
}

export async function closeTextbookWorkerProcessResources(
  textbookOutbox: { close(): Promise<void> } | undefined,
  workers: Worker[],
  connection: IORedis,
  timeoutMs = 30_000,
  materialRecovery?: MaterialRecoveryReconciler,
  aiPreparation?: TextbookAiPreparationReconciler,
  certification?: TextbookCertificationReconciler,
  lessonRewrite?: LessonRewriteDispatcher,
  heartbeat?: { close(): Promise<void> },
): Promise<void> {
  const results = await Promise.allSettled([
    ...(textbookOutbox ? [withShutdownTimeout(textbookOutbox.close(), "textbook outbox shutdown", timeoutMs)] : []),
    ...(aiPreparation ? [withShutdownTimeout(aiPreparation.close(), "textbook AI preparation shutdown", timeoutMs)] : []),
    ...(materialRecovery ? [withShutdownTimeout(materialRecovery.close(), "material recovery shutdown", timeoutMs)] : []),
    ...(certification ? [withShutdownTimeout(certification.close(), "textbook certification shutdown", timeoutMs)] : []),
    ...(lessonRewrite ? [withShutdownTimeout(lessonRewrite.close(), "lesson rewrite dispatcher shutdown", timeoutMs)] : []),
    closeWorkerResources(workers, connection, timeoutMs, heartbeat),
  ]);
  const errors = results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) => result.reason);
  if (errors.length > 0) throw new AggregateError(errors, "worker process shutdown failed");
}

/** Transient DB/connection faults from the self-hosted Supavisor pooler
 *  (idle-connection recycling, self-signed TLS, reset sockets). These arrive as
 *  pg pool/client 'error' events which — if a stray one escapes a handler —
 *  would otherwise become an uncaughtException and kill the whole worker,
 *  stalling every queue (slides, lessons, textbooks). They are recoverable:
 *  the next query simply reconnects. Do NOT crash the process for these. */
export function isTransientDbFault(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /db_termination|client_termination|DEPTH_ZERO_SELF_SIGNED_CERT|ECONNRESET|Connection terminated|terminating connection|server closed the connection|Client has encountered a connection error|socket hang up|read ECONNRESET|write EPIPE/i.test(
    message,
  );
}

function installProcessGuards(): void {
  process.on("uncaughtException", (error) => {
    if (isTransientDbFault(error)) {
      console.error("[worker] recovered from transient DB fault (kept running):", error instanceof Error ? error.message : error);
      return;
    }
    console.error("[worker] uncaught exception — exiting:", error);
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    if (isTransientDbFault(reason)) {
      console.error("[worker] recovered from transient DB rejection (kept running):", reason instanceof Error ? reason.message : reason);
      return;
    }
    console.error("[worker] unhandled rejection:", reason);
  });
}

function startWorkerProcess(): void {
  installProcessGuards();
  // Parse before allocating Redis or starting any reconciler so an explicit
  // typo fails startup instead of falling back to a broad all-queue consumer.
  const profile = parseWorkerProfile(process.env.WORKER_PROFILE);
  const connection = createRedisConnection();
  const workers = createWorkers(connection, { prefix: process.env.BULLMQ_PREFIX, profile });
  const heartbeat = startWorkerHeartbeat(connection, {
    releaseSha: resolveWorkerReleaseSha(),
    profile,
    listenerCount: workers.length,
  });
  void heartbeat.flush();
  let textbookOutbox: ReturnType<typeof startTextbookOutboxReconciler> | undefined;
  let aiPreparation: ReturnType<typeof startTextbookAiPreparationReconciler> | undefined;
  let certification: ReturnType<typeof startTextbookCertificationReconciler> | undefined;
  let lessonRewrite: ReturnType<typeof startLessonRewriteDispatcher> | undefined;
  let preschoolGeneration: ReturnType<typeof startPreschoolGenerationReconciler> | undefined;
  let slideIntakeCleanup: SlideIntakeCleanupReconciler | undefined;
  if (profileStartsTextbookReconcilers(profile)) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is required for all/textbook worker profiles");
    textbookOutbox = startTextbookOutboxReconciler(connection, connectionString, { prefix: process.env.BULLMQ_PREFIX });
    aiPreparation = startTextbookAiPreparationReconciler(connection, connectionString, { prefix: process.env.BULLMQ_PREFIX });
    certification = startTextbookCertificationReconciler(connection, connectionString, { prefix: process.env.BULLMQ_PREFIX });
  }
  if (profileStartsLessonRewriteDispatcher(profile)) {
    lessonRewrite = startLessonRewriteDispatcher({
      connection,
      prefix: process.env.BULLMQ_PREFIX,
    });
  }
  if (profileStartsPreschoolReconciler(profile)) {
    preschoolGeneration = startPreschoolGenerationReconciler();
  }
  if (profileStartsSlideIntakeCleanup(profile)) {
    slideIntakeCleanup = startSlideIntakeCleanupReconciler();
  }
  const billing = process.env.ONEGIAOVIEN_LANDING_ONLY !== "true" && profileStartsBillingReconciler(profile)
    ? startBillingReconciler()
    : undefined;
  const accountPurge = profileStartsAccountPurgeReconciler(profile) ? startAccountPurgeReconciler() : undefined;
  // Cả hai tự tắt và ghi cảnh báo khi thiếu ZALO_BOT_TOKEN, nên khởi động vô
  // điều kiện ở đây là an toàn kể cả khi chưa cấu hình bot.
  const zaloLink = profileStartsZaloReconcilers(profile) ? startZaloLinkReconciler() : undefined;
  const zaloDigest = profileStartsZaloReconcilers(profile) ? startZaloDigestReconciler() : undefined;
  console.log(`[worker] profile=${profile} listening on ${workers.map((worker) => worker.name).join(", ")}`);
  let shutdownPromise: Promise<void> | undefined;

  async function shutdown(): Promise<void> {
    shutdownPromise ??= (async () => {
      let exitCode = 0;
      try {
        await billing?.close();
        await accountPurge?.close();
        await zaloLink?.close();
        await zaloDigest?.close();
        await preschoolGeneration?.close();
        await slideIntakeCleanup?.close();
        await closeTextbookWorkerProcessResources(
          textbookOutbox,
          workers,
          connection,
          30_000,
          undefined,
          aiPreparation,
          certification,
          lessonRewrite,
          heartbeat,
        );
      } catch (error) {
        exitCode = 1;
        console.error("[worker] shutdown failed", error);
      }
      process.exit(exitCode);
    })();
    await shutdownPromise;
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function resolveWorkerReleaseSha(): string {
  const candidate = process.env.APP_RELEASE_SHA ?? process.env.GIT_SHA ?? process.env.SOURCE_SHA ?? "unknown";
  return /^[A-Za-z0-9._-]{7,128}$/u.test(candidate) ? candidate : "unknown";
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) startWorkerProcess();
