import { z } from "zod";

export const applicationHealthStatuses = ["HEALTHY", "DEGRADED", "CRITICAL", "UNKNOWN"] as const;
export type ApplicationHealthStatus = (typeof applicationHealthStatuses)[number];

const statusSchema = z.enum(applicationHealthStatuses);
const nonNegativeFinite = z.number().finite().nonnegative();
const boundedCount = z.number().int().nonnegative().max(2_147_483_647);
const isoTimestamp = z.string().datetime({ offset: true });
const reasonCode = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/u);
const releaseSha = z.string().regex(/^[A-Za-z0-9._-]{7,128}$/u);

export const applicationHealthCheckSchema = z.object({
  status: statusSchema,
  latencyMs: nonNegativeFinite.max(60_000).optional(),
  heartbeatAt: isoTimestamp.optional(),
  profile: z.string().trim().min(1).max(32).optional(),
  listenerCount: z.number().int().nonnegative().max(32).optional(),
  reasonCode: reasonCode.optional(),
}).strict();

export type ApplicationHealthCheck = z.infer<typeof applicationHealthCheckSchema>;

export const applicationHealthQueueSchema = z.object({
  waiting: boundedCount,
  active: boundedCount,
  delayed: boundedCount,
  failed: boundedCount,
  oldestWaitingAgeSeconds: boundedCount,
}).strict();

export type ApplicationHealthQueue = z.infer<typeof applicationHealthQueueSchema>;

export const applicationHealthSchema = z.object({
  schemaVersion: z.literal(1),
  service: z.literal("1giaovien"),
  generatedAt: isoTimestamp,
  overall: statusSchema,
  release: z.object({ webSha: releaseSha, workerSha: releaseSha, sameSha: z.boolean() }).strict(),
  checks: z.object({
    web: applicationHealthCheckSchema,
    worker: applicationHealthCheckSchema,
    postgres: applicationHealthCheckSchema,
    redis: applicationHealthCheckSchema,
  }).strict(),
  queue: applicationHealthQueueSchema,
}).strict();

export type ApplicationHealth = z.infer<typeof applicationHealthSchema>;

export const applicationHealthFailureSchema = z.object({
  schemaVersion: z.literal(1),
  service: z.literal("1giaovien"),
  generatedAt: isoTimestamp,
  overall: z.literal("UNKNOWN"),
  reasonCode,
}).strict();

export type ApplicationHealthFailure = z.infer<typeof applicationHealthFailureSchema>;
