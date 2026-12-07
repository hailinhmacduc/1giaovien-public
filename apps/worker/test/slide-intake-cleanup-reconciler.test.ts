import { afterEach, describe, expect, it, vi } from "vitest";

import {
  reconcileExpiredSlideIntakes,
  startSlideIntakeCleanupReconciler,
  type ClaimedSlideIntakeCleanup,
  type SlideIntakeCleanupDependencies,
} from "../src/slide-intake-cleanup-reconciler.js";

const NOW = new Date("2026-09-28T12:00:00.000Z");

function claimed(id: string, overrides: Partial<ClaimedSlideIntakeCleanup> = {}): ClaimedSlideIntakeCleanup {
  return {
    id,
    status: "ready",
    storagePath: `org/user/${id}.pdf`,
    lessonPlanId: null,
    lessonPlanVersionId: null,
    cleanupToken: `token-${id}`,
    ...overrides,
  };
}

function dependencies(
  rows: ClaimedSlideIntakeCleanup[],
  overrides: Partial<SlideIntakeCleanupDependencies> = {},
): SlideIntakeCleanupDependencies {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    listCandidates: vi.fn().mockResolvedValue(rows.map((row) => row.id)),
    claim: vi.fn().mockImplementation(async (id) => byId.get(id) ?? null),
    removeExact: vi.fn().mockResolvedValue(undefined),
    tombstone: vi.fn().mockResolvedValue(undefined),
    deleteAbandoned: vi.fn().mockResolvedValue(undefined),
    markFailure: vi.fn().mockResolvedValue(undefined),
    randomUuid: vi.fn().mockImplementation(() => `lease-${crypto.randomUUID()}`),
    logError: vi.fn(),
    ...overrides,
  };
}

describe("reconcileExpiredSlideIntakes", () => {
  it("requests candidates in bounded expiry order and claims no more than the limit", async () => {
    const rows = [claimed("a"), claimed("b")];
    const deps = dependencies(rows);
    await reconcileExpiredSlideIntakes(null as never, NOW, 2, deps);
    expect(deps.listCandidates).toHaveBeenCalledWith(NOW, 2, new Date("2026-09-28T11:45:00.000Z"));
    expect(deps.claim).toHaveBeenNthCalledWith(1, "a", expect.any(String), new Date("2026-09-28T11:45:00.000Z"));
    expect(deps.claim).toHaveBeenNthCalledWith(2, "b", expect.any(String), new Date("2026-09-28T11:45:00.000Z"));
  });

  it("deletes only the exact object and then deletes an abandoned intake", async () => {
    const row = claimed("abandoned");
    const deps = dependencies([row]);
    const result = await reconcileExpiredSlideIntakes(null as never, NOW, 50, deps);
    expect(deps.removeExact).toHaveBeenCalledWith("org/user/abandoned.pdf");
    expect(deps.deleteAbandoned).toHaveBeenCalledWith("abandoned", row.cleanupToken);
    expect(deps.tombstone).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 1, deleted: 1, tombstoned: 0, failed: 0 });
  });

  it("treats verified storage not-found as success", async () => {
    const row = claimed("missing");
    const notFound = Object.assign(new Error("not found"), { statusCode: 404 });
    const deps = dependencies([row], { removeExact: vi.fn().mockRejectedValue(notFound) });
    await expect(reconcileExpiredSlideIntakes(null as never, NOW, 50, deps)).resolves.toMatchObject({ deleted: 1 });
    expect(deps.markFailure).not.toHaveBeenCalled();
  });

  it("marks a retryable cleanup failure without exposing provider details", async () => {
    const row = claimed("retry");
    const secret = "storage-provider-secret";
    const deps = dependencies([row], { removeExact: vi.fn().mockRejectedValue(new Error(secret)) });
    const result = await reconcileExpiredSlideIntakes(null as never, NOW, 50, deps);
    expect(result.failed).toBe(1);
    expect(deps.markFailure).toHaveBeenCalledWith("retry", row.cleanupToken, "storage_delete_failed");
    expect(deps.logError).toHaveBeenCalledWith("retry", "storage_delete_failed");
    expect(JSON.stringify((deps.logError as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(secret);
  });

  it("recovers a stale lease and preserves the finalized tombstone and linked version", async () => {
    const versionId = "11111111-1111-4111-8111-111111111111";
    const lessonId = "22222222-2222-4222-8222-222222222222";
    const row = claimed("finalized", {
      status: "cleanup_pending",
      lessonPlanId: lessonId,
      lessonPlanVersionId: versionId,
    });
    const deps = dependencies([row]);
    const result = await reconcileExpiredSlideIntakes(null as never, NOW, 50, deps);
    expect(deps.tombstone).toHaveBeenCalledWith(row, NOW);
    expect(deps.deleteAbandoned).not.toHaveBeenCalled();
    expect(row.lessonPlanVersionId).toBe(versionId);
    expect(result).toEqual({ processed: 1, deleted: 0, tombstoned: 1, failed: 0 });
  });
});

describe("startSlideIntakeCleanupReconciler", () => {
  afterEach(() => vi.useRealTimers());

  it("runs once on startup, repeats hourly, and closes cleanly", async () => {
    vi.useFakeTimers();
    const runOnce = vi.fn().mockResolvedValue({ processed: 0, deleted: 0, tombstoned: 0, failed: 0 });
    const reconciler = startSlideIntakeCleanupReconciler({ runOnce, intervalMs: 60 * 60_000 });
    await vi.runAllTicks();
    expect(runOnce).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(runOnce).toHaveBeenCalledTimes(2);
    await reconciler.close();
  });
});
