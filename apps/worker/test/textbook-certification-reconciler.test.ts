import { randomUUID } from "node:crypto";

import { config } from "dotenv";
import { Queue, QueueEvents, Worker } from "bullmq";
import { afterEach, describe, expect, it } from "vitest";

import type { SystemCertificationDispatchJob } from "@soanday/db";
import { QUEUE, createRedisConnection } from "@soanday/domain";

import {
  certificationPayloadMatches,
  dispatchSystemCertificationJob,
  startTextbookCertificationReconciler,
  toCertificationBullJobId,
} from "../src/textbook-certification-reconciler.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const payload = {
  certificationJobId: "11111111-1111-4111-8111-111111111111",
  editionId: "22222222-2222-4222-8222-222222222222",
  lessonId: "33333333-3333-4333-8333-333333333333",
  certificationVersion: "sgk-system-cert-v1" as const,
};

const prefixes: string[] = [];

function localRedisUrl(): string {
  const url = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
  if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
    throw new Error("certification reconciler tests require local Redis");
  }
  url.pathname = "/14";
  return url.toString();
}

function dispatchJob(overrides: Partial<SystemCertificationDispatchJob> = {}): SystemCertificationDispatchJob {
  const certificationJobId = randomUUID();
  return {
    id: certificationJobId,
    certificationId: randomUUID(),
    jobId: `certify:${certificationJobId}:sgk-system-cert-v1`,
    payload: {
      certificationJobId,
      editionId: randomUUID(),
      lessonId: randomUUID(),
      certificationVersion: "sgk-system-cert-v1",
    },
    attemptCount: 1,
    leaseToken: randomUUID(),
    sourceFingerprint: "a".repeat(64),
    ...overrides,
  };
}

afterEach(async () => {
  const connection = createRedisConnection(localRedisUrl());
  try {
    for (const prefix of prefixes.splice(0)) {
      const keys = await connection.keys(`${prefix}:*`);
      if (keys.length > 0) await connection.unlink(...keys);
    }
  } finally {
    await connection.quit();
  }
});

describe("textbook certification reconciler contract", () => {
  it("rejects invalid schedules before allocating Redis resources", () => {
    const connection = {
      duplicate: () => { throw new Error("redis_resource_allocated"); },
    } as unknown as ReturnType<typeof createRedisConnection>;
    expect(() => startTextbookCertificationReconciler(connection, "postgres://loopback/fixture", {
      intervalMs: 0,
    })).toThrow("textbook_system_certification_reconcile_interval_invalid");
    expect(() => startTextbookCertificationReconciler(connection, "postgres://loopback/fixture", {
      intervalMs: 1.5,
    })).toThrow("textbook_system_certification_reconcile_interval_invalid");
  });

  it("maps the durable colon-delimited id to one deterministic Bull-safe id", () => {
    expect(toCertificationBullJobId(
      "certify:11111111-1111-4111-8111-111111111111:sgk-system-cert-v1",
    )).toBe("certify__11111111-1111-4111-8111-111111111111__sgk-system-cert-v1");
  });

  it("matches the exact strict payload structurally regardless of object key order", () => {
    expect(certificationPayloadMatches({
      lessonId: payload.lessonId,
      certificationVersion: payload.certificationVersion,
      certificationJobId: payload.certificationJobId,
      editionId: payload.editionId,
    }, payload)).toBe(true);
    expect(certificationPayloadMatches({ ...payload, lessonId: "44444444-4444-4444-8444-444444444444" }, payload)).toBe(false);
    expect(certificationPayloadMatches({ ...payload, unexpected: true }, payload)).toBe(false);
  });

  it("replays a matching failed Redis job and lets a transient failure recover", async () => {
    const prefix = `cert-reconcile:${randomUUID()}`;
    prefixes.push(prefix);
    const producer = createRedisConnection(localRedisUrl());
    const consumer = createRedisConnection(localRedisUrl());
    const eventsConnection = createRedisConnection(localRedisUrl());
    const queue = new Queue(QUEUE.textbookCertify, { connection: producer, prefix });
    const events = new QueueEvents(QUEUE.textbookCertify, { connection: eventsConnection, prefix });
    let worker: Worker<unknown, unknown> = new Worker<unknown, unknown>(
      QUEUE.textbookCertify,
      async () => { throw new Error("fixture_transient_failure"); }, {
      connection: consumer,
      prefix,
      },
    );
    const durable = dispatchJob();
    try {
      await Promise.all([worker.waitUntilReady(), events.waitUntilReady()]);
      await dispatchSystemCertificationJob(durable, queue);
      const failed = await queue.getJob(toCertificationBullJobId(durable.jobId));
      await expect(failed!.waitUntilFinished(events, 8_000)).rejects.toThrow("fixture_transient_failure");
      await worker.close();
      await dispatchSystemCertificationJob(durable, queue);
      expect(await failed!.getState()).toBe("waiting");
      worker = new Worker<unknown, unknown>(QUEUE.textbookCertify, async () => ({ recovered: true }), {
        connection: consumer,
        prefix,
      });
      await worker.waitUntilReady();
      await expect(failed!.waitUntilFinished(events, 5_000)).resolves.toEqual({ recovered: true });
    } finally {
      await Promise.allSettled([worker.close(), events.close(), queue.close()]);
      await Promise.allSettled([producer.quit(), consumer.quit(), eventsConnection.quit()]);
    }
  });

  it("rejects a retained Redis id with a conflicting payload and closes idempotently", async () => {
    const prefix = `cert-reconcile:${randomUUID()}`;
    prefixes.push(prefix);
    const connection = createRedisConnection(localRedisUrl());
    const queue = new Queue(QUEUE.textbookCertify, { connection, prefix });
    const durable = dispatchJob();
    try {
      await queue.add(QUEUE.textbookCertify, { ...durable.payload, unexpected: true }, {
        jobId: toCertificationBullJobId(durable.jobId),
      });
      await expect(dispatchSystemCertificationJob(durable, queue))
        .rejects.toThrow("textbook_system_certification_payload_conflict");
    } finally {
      await queue.close();
      await connection.quit();
    }

    const owner = createRedisConnection(localRedisUrl());
    const reconciler = startTextbookCertificationReconciler(owner, process.env.DATABASE_URL!, {
      prefix,
      intervalMs: 60_000,
      limit: 1,
    });
    await expect(reconciler.close()).resolves.toBeUndefined();
    await expect(reconciler.close()).resolves.toBeUndefined();
    expect(await owner.ping()).toBe("PONG");
    await owner.quit();
  });
});
