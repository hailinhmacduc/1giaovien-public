import { afterEach, describe, expect, it, vi } from "vitest";
import {
  reconcileExpiredPreschoolGenerations,
  startPreschoolGenerationReconciler,
} from "../src/preschool/reconcile.js";

function listQuery(rows: Array<{ id: string }>) {
  const chain = {
    select: vi.fn(() => chain),
    in: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(async () => ({ data: rows, error: null })),
  };
  return chain;
}

afterEach(() => vi.useRealTimers());

describe("preschool expiry reconciler", () => {
  it("reads at most 50 expired nonterminal runs and settles each idempotently", async () => {
    const rows = [{ id: "11111111-1111-4111-8111-111111111111" }, { id: "22222222-2222-4222-8222-222222222222" }];
    const query = listQuery(rows);
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    const result = await reconcileExpiredPreschoolGenerations({ from: vi.fn(() => query), rpc } as never);
    expect(query.in).toHaveBeenCalledWith("status", ["queued", "running"]);
    expect(query.limit).toHaveBeenCalledWith(50);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ processed: 2, failed: 0 });
  });

  it("reports individual errors so the next interval retries them", async () => {
    const query = listQuery([{ id: "11111111-1111-4111-8111-111111111111" }]);
    const result = await reconcileExpiredPreschoolGenerations({
      from: vi.fn(() => query),
      rpc: vi.fn(async () => ({ data: null, error: new Error("temporary") })),
    } as never, { logError: vi.fn() });
    expect(result).toEqual({ processed: 0, failed: 1 });
  });

  it("stops its 60 second lifecycle timer", async () => {
    vi.useFakeTimers();
    const runOnce = vi.fn(async () => ({ processed: 0, failed: 0 }));
    const reconciler = startPreschoolGenerationReconciler({ runOnce });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
    await reconciler.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
  });
});
