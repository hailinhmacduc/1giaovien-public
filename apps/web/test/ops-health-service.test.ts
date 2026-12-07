import { afterEach, describe, expect, it, vi } from "vitest";
import { getApplicationHealth } from "../lib/ops-health/service.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("application health service", () => {
  it("returns sanitized component status and release parity", async () => {
    const response = await getApplicationHealth({
      now: () => new Date("2026-09-03T05:00:00.000Z"),
      release: { webSha: "a".repeat(40), workerSha: "a".repeat(40) },
      checkWeb: async () => ({ status: "HEALTHY", latencyMs: 18 }),
      checkPostgres: async () => ({ status: "HEALTHY", latencyMs: 7 }),
      checkRedis: async () => ({ status: "HEALTHY", latencyMs: 3 }),
      readWorkerHeartbeat: async () => ({ at: "2026-09-03T04:59:59.000Z", profile: "all", releaseSha: "a".repeat(40), listenerCount: 14 }),
      readQueueCounts: async () => ({ waiting: 0, active: 1, delayed: 0, failed: 0, oldestWaitingAgeSeconds: 0 }),
    });
    expect(response.overall).toBe("HEALTHY");
    expect(response.release.sameSha).toBe(true);
    expect(JSON.stringify(response)).not.toMatch(/secret|password|student|prompt|jobId|postgresql:/iu);
  });

  it("maps a stale heartbeat to a critical status without exposing provider text", async () => {
    const response = await getApplicationHealth({
      now: () => new Date("2026-09-03T05:00:00.000Z"),
      release: { webSha: "a".repeat(40), workerSha: "b".repeat(40) },
      checkWeb: async () => ({ status: "HEALTHY", latencyMs: 18 }),
      checkPostgres: async () => ({ status: "HEALTHY", latencyMs: 7 }),
      checkRedis: async () => ({ status: "HEALTHY", latencyMs: 3 }),
      readWorkerHeartbeat: async () => null,
      readQueueCounts: async () => ({ waiting: 0, active: 0, delayed: 0, failed: 0, oldestWaitingAgeSeconds: 0 }),
    });
    expect(response.overall).toBe("CRITICAL");
    expect(response.checks.worker.status).toBe("CRITICAL");
  });

  it("keeps the service healthy when only historical failed jobs remain", async () => {
    const response = await getApplicationHealth({
      now: () => new Date("2026-09-03T05:00:00.000Z"),
      release: { webSha: "a".repeat(40), workerSha: "a".repeat(40) },
      checkWeb: async () => ({ status: "HEALTHY", latencyMs: 18 }),
      checkPostgres: async () => ({ status: "HEALTHY", latencyMs: 7 }),
      checkRedis: async () => ({ status: "HEALTHY", latencyMs: 3 }),
      readWorkerHeartbeat: async () => ({ at: "2026-09-03T04:59:59.000Z", profile: "all", releaseSha: "a".repeat(40), listenerCount: 14 }),
      readQueueCounts: async () => ({ waiting: 0, active: 0, delayed: 0, failed: 314, oldestWaitingAgeSeconds: 0 }),
    });
    expect(response.overall).toBe("HEALTHY");
    expect(response.queue.failed).toBe(314);
  });

  it("returns a bounded health response when queue inspection is slow", async () => {
    vi.useFakeTimers();
    try {
      const queueScan = new Promise<never>(() => undefined);
      const healthPromise = getApplicationHealth({
        now: () => new Date("2026-09-03T05:00:00.000Z"),
        release: { webSha: "a".repeat(40), workerSha: "a".repeat(40) },
        checkWeb: async () => ({ status: "HEALTHY", latencyMs: 1 }),
        checkPostgres: async () => ({ status: "HEALTHY", latencyMs: 1 }),
        checkRedis: async () => ({ status: "HEALTHY", latencyMs: 1 }),
        readWorkerHeartbeat: async () => ({ at: "2026-09-03T04:59:59.000Z", profile: "all", releaseSha: "a".repeat(40), listenerCount: 14 }),
        readQueueCounts: () => queueScan,
      });

      let settled = false;
      void healthPromise.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(1_100);
      expect(settled).toBe(true);
      await expect(healthPromise).resolves.toMatchObject({ overall: "DEGRADED", queue: { waiting: 0, active: 0, delayed: 0, failed: 0, oldestWaitingAgeSeconds: 0 } });
    } finally {
      vi.useRealTimers();
    }
  });
});
