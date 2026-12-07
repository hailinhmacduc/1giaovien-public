import { describe, expect, it, vi } from "vitest";
import { startWorkerHeartbeat } from "../src/ops/heartbeat.js";

describe("worker heartbeat", () => {
  it("writes a TTL heartbeat and does not reject job processing when Redis write fails", async () => {
    const set = vi.fn().mockRejectedValue(new Error("redis unavailable"));
    const heartbeat = startWorkerHeartbeat({ set } as never, { now: () => new Date("2026-09-03T05:00:00.000Z"), intervalMs: 60_000, releaseSha: "a".repeat(40), profile: "all", listenerCount: 14 });
    await heartbeat.flush();
    expect(set).toHaveBeenCalledWith("ops:worker:heartbeat", expect.any(String), "EX", 60);
    await expect(heartbeat.close()).resolves.toBeUndefined();
  });
});
