import "server-only";

import pg from "pg";
import IORedis from "ioredis";
import { Queue } from "bullmq";
import { QUEUE, createRedisConnection, type QueueName } from "@soanday/domain";
import { createServiceSupabase } from "../supabase/service.js";
import {
  applicationHealthSchema,
  type ApplicationHealth,
  type ApplicationHealthCheck,
  type ApplicationHealthQueue,
  type ApplicationHealthStatus,
} from "./contract.js";

const HEALTH_TIMEOUT_MS = 1_000;
const HEARTBEAT_KEY = "ops:worker:heartbeat";
const HEARTBEAT_MAX_AGE_MS = 60_000;
const QUEUE_WARNING_WAITING = 50;
const QUEUE_CRITICAL_WAITING = 200;
const QUEUE_COUNT_CAP = 2_147_483_647;
const QUEUE_NAMES: readonly QueueName[] = [
  QUEUE.generate,
  QUEUE.suggest,
  QUEUE.lessonRewrite,
  QUEUE.interactiveFast,
  QUEUE.interactiveAuthoring,
  QUEUE.quality,
  QUEUE.render,
  QUEUE.derivative,
  QUEUE.worksheet,
  QUEUE.worksheetExport,
  QUEUE.textbookIngest,
  QUEUE.textbookChunk,
  QUEUE.textbookPrepare,
  QUEUE.textbookCertify,
];

type ReleaseInfo = { webSha: string; workerSha: string };

export type WorkerHeartbeat = {
  at: string;
  profile: string;
  releaseSha: string;
  listenerCount: number;
};

export type QueueCounts = ApplicationHealthQueue;

export type HealthDependency = () => Promise<ApplicationHealthCheck>;

export type ApplicationHealthDependencies = {
  now: () => Date;
  release: ReleaseInfo;
  checkWeb: HealthDependency;
  checkPostgres: HealthDependency;
  checkRedis: HealthDependency;
  readWorkerHeartbeat: () => Promise<WorkerHeartbeat | null>;
  readQueueCounts: () => Promise<QueueCounts>;
};

function stableReleaseSha(value: string | undefined): string {
  const normalized = value?.trim();
  return normalized && /^[A-Za-z0-9._-]{7,128}$/u.test(normalized) ? normalized : "unknown";
}

function clampCount(value: unknown): number {
  const numeric = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.max(0, Math.min(QUEUE_COUNT_CAP, numeric));
}

function sanitizeQueueCounts(value: Partial<QueueCounts> | null | undefined): QueueCounts {
  return {
    waiting: clampCount(value?.waiting),
    active: clampCount(value?.active),
    delayed: clampCount(value?.delayed),
    failed: clampCount(value?.failed),
    oldestWaitingAgeSeconds: clampCount(value?.oldestWaitingAgeSeconds),
  };
}

function sanitizeCheck(value: ApplicationHealthCheck, fallback: ApplicationHealthCheck): ApplicationHealthCheck {
  const result: ApplicationHealthCheck = { status: value.status };
  if (typeof value.latencyMs === "number" && Number.isFinite(value.latencyMs)) result.latencyMs = Math.max(0, Math.min(60_000, value.latencyMs));
  if (value.heartbeatAt) result.heartbeatAt = value.heartbeatAt;
  if (value.profile) result.profile = value.profile.slice(0, 32);
  if (typeof value.listenerCount === "number") result.listenerCount = Math.max(0, Math.min(32, Math.floor(value.listenerCount)));
  if (value.reasonCode && /^[a-z][a-z0-9_]{1,63}$/u.test(value.reasonCode)) result.reasonCode = value.reasonCode;
  return result.status ? result : fallback;
}

async function withTimeout<T extends ApplicationHealthCheck>(operation: Promise<T>, fallback: ApplicationHealthCheck, timeoutMs = HEALTH_TIMEOUT_MS): Promise<ApplicationHealthCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("health_check_timeout")), timeoutMs);
      }),
    ]);
    return sanitizeCheck(value, fallback);
  } catch (error) {
    const timeout = error instanceof Error && error.message === "health_check_timeout";
    return { ...fallback, reasonCode: timeout ? "dependency_timeout" : fallback.reasonCode };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withTimeoutValue<T>(operation: Promise<T>, fallback: T, timeoutMs = HEALTH_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function check(status: ApplicationHealthStatus, latencyMs: number | undefined, reasonCode?: string): ApplicationHealthCheck {
  return {
    status,
    ...(latencyMs === undefined ? {} : { latencyMs: Math.max(0, Math.min(60_000, latencyMs)) }),
    ...(reasonCode ? { reasonCode } : {}),
  };
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.min(60_000, Date.now() - startedAt));
}

let postgresPool: pg.Pool | undefined;
function getPostgresPool(): pg.Pool {
  if (postgresPool) return postgresPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("database_not_configured");
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  postgresPool = new pg.Pool({
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: 2,
    connectionTimeoutMillis: HEALTH_TIMEOUT_MS,
    idleTimeoutMillis: 30_000,
    allowExitOnIdle: true,
  });
  return postgresPool;
}

let redisConnection: IORedis | undefined;
function getRedisConnection(): IORedis {
  if (!redisConnection) redisConnection = createRedisConnection();
  return redisConnection;
}

function defaultRelease(): ReleaseInfo {
  const webSha = stableReleaseSha(process.env.APP_RELEASE_SHA ?? process.env.GIT_SHA ?? process.env.SOURCE_SHA);
  return { webSha, workerSha: stableReleaseSha(process.env.WORKER_RELEASE_SHA) };
}

async function defaultCheckPostgres(): Promise<ApplicationHealthCheck> {
  const started = Date.now();
  await getPostgresPool().query("select 1");
  return check("HEALTHY", elapsedMs(started));
}

async function defaultCheckRedis(): Promise<ApplicationHealthCheck> {
  const started = Date.now();
  await getRedisConnection().ping();
  return check("HEALTHY", elapsedMs(started));
}

function sanitizeHeartbeat(value: unknown): WorkerHeartbeat | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.at !== "string" || !Number.isFinite(Date.parse(record.at))) return null;
  if (typeof record.profile !== "string" || typeof record.releaseSha !== "string" || typeof record.listenerCount !== "number") return null;
  if (!/^[A-Za-z0-9._-]{7,128}$/u.test(record.releaseSha) || !Number.isInteger(record.listenerCount) || record.listenerCount < 0 || record.listenerCount > 32) return null;
  return { at: record.at, profile: record.profile.slice(0, 32), releaseSha: record.releaseSha, listenerCount: record.listenerCount };
}

async function defaultReadWorkerHeartbeat(): Promise<WorkerHeartbeat | null> {
  const raw = await getRedisConnection().get(HEARTBEAT_KEY);
  if (!raw) return null;
  try {
    return sanitizeHeartbeat(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function defaultReadQueueCounts(): Promise<QueueCounts> {
  const connection = getRedisConnection();
  const now = Date.now();
  const queueSnapshots = await Promise.all(QUEUE_NAMES.map(async (name) => {
    const queue = new Queue(name, { connection, prefix: process.env.BULLMQ_PREFIX });
    try {
      const current = await queue.getJobCounts("waiting", "active", "delayed", "failed");
      const waitingJobs = await queue.getJobs(["waiting"], 0, 0, false);
      const oldest = waitingJobs[0]?.timestamp;
      return {
        waiting: clampCount(current.waiting),
        active: clampCount(current.active),
        delayed: clampCount(current.delayed),
        failed: clampCount(current.failed),
        oldestWaitingAgeSeconds: typeof oldest === "number" ? clampCount((now - oldest) / 1_000) : 0,
      };
    } finally {
      await queue.close().catch(() => undefined);
    }
  }));
  const counts = queueSnapshots.reduce<QueueCounts>((total, current) => ({
    waiting: total.waiting + current.waiting,
    active: total.active + current.active,
    delayed: total.delayed + current.delayed,
    failed: total.failed + current.failed,
    oldestWaitingAgeSeconds: Math.max(total.oldestWaitingAgeSeconds, current.oldestWaitingAgeSeconds),
  }), { waiting: 0, active: 0, delayed: 0, failed: 0, oldestWaitingAgeSeconds: 0 });
  return sanitizeQueueCounts(counts);
}

const defaultDependencies: ApplicationHealthDependencies = {
  now: () => new Date(),
  release: defaultRelease(),
  checkWeb: async () => check("HEALTHY", 0),
  checkPostgres: defaultCheckPostgres,
  checkRedis: defaultCheckRedis,
  readWorkerHeartbeat: defaultReadWorkerHeartbeat,
  readQueueCounts: defaultReadQueueCounts,
};

export async function getApplicationHealth(
  overrides: Partial<ApplicationHealthDependencies> = {},
): Promise<ApplicationHealth> {
  const dependencies = { ...defaultDependencies, ...overrides };
  const now = dependencies.now();
  const workerRead = withTimeoutValue(dependencies.readWorkerHeartbeat(), null).then((value) => {
    if (!value) return { value: null, check: check("CRITICAL", undefined, "worker_heartbeat_stale") as ApplicationHealthCheck };
    const age = now.getTime() - Date.parse(value.at);
    if (!Number.isFinite(age) || age > HEARTBEAT_MAX_AGE_MS || age < -HEALTH_TIMEOUT_MS) {
      return { value, check: check("CRITICAL", undefined, "worker_heartbeat_stale") as ApplicationHealthCheck };
    }
    return { value, check: { status: "HEALTHY" as const, heartbeatAt: value.at, profile: value.profile, listenerCount: value.listenerCount } };
  });
  const queueResult = withTimeoutValue(dependencies.readQueueCounts(), null);
  const [web, postgres, redis, workerResult, queueSnapshot] = await Promise.all([
    withTimeout(dependencies.checkWeb(), check("CRITICAL", undefined, "web_unreachable")),
    withTimeout(dependencies.checkPostgres(), check("CRITICAL", undefined, "postgres_unreachable")),
    withTimeout(dependencies.checkRedis(), check("DEGRADED", undefined, "redis_unreachable")),
    workerRead,
    queueResult,
  ]);
  const heartbeat = workerResult.check;
  const queue = sanitizeQueueCounts(queueSnapshot);
  const queueAvailable = queueSnapshot !== null;
  const checks = { web, worker: heartbeat, postgres, redis };
  const critical = web.status === "CRITICAL" || postgres.status === "CRITICAL" || heartbeat.status === "CRITICAL";
  // Failed jobs are retained for post-mortem visibility. They do not by
  // themselves mean the service is currently degraded when no work is
  // queued or executing; active pressure is represented by waiting jobs.
  const degraded = !critical && (
    redis.status !== "HEALTHY" ||
    queue.waiting >= QUEUE_WARNING_WAITING || !queueAvailable
  );
  const overall = critical ? "CRITICAL" : degraded ? "DEGRADED" : "HEALTHY";
  return applicationHealthSchema.parse({
    schemaVersion: 1,
    service: "1giaovien",
    generatedAt: now.toISOString(),
    overall,
    release: {
      webSha: stableReleaseSha(dependencies.release.webSha),
      workerSha: stableReleaseSha(workerResult.value?.releaseSha ?? dependencies.release.workerSha),
      sameSha: stableReleaseSha(dependencies.release.webSha) === stableReleaseSha(workerResult.value?.releaseSha ?? dependencies.release.workerSha),
    },
    checks,
    queue,
  });
}

export function applicationQueueNames(): readonly QueueName[] {
  return QUEUE_NAMES;
}

export const applicationHealthConstants = {
  heartbeatKey: HEARTBEAT_KEY,
  heartbeatMaxAgeMs: HEARTBEAT_MAX_AGE_MS,
  healthTimeoutMs: HEALTH_TIMEOUT_MS,
  queueWarningWaiting: QUEUE_WARNING_WAITING,
  queueCriticalWaiting: QUEUE_CRITICAL_WAITING,
};

export async function closeApplicationHealthClients(): Promise<void> {
  await Promise.all([
    postgresPool?.end().catch(() => undefined),
    redisConnection?.quit().catch(() => undefined),
  ]);
  postgresPool = undefined;
  redisConnection = undefined;
}
