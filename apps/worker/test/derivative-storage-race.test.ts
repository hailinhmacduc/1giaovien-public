import { describe, expect, it, vi } from "vitest";
import { persistDerivativeReady } from "../src/jobs/generate-derivative.js";

function fakeDatabase(
  readyResponse: { data: unknown; error: { message: string } | null },
  observedResponse: { data: unknown; error: { message: string } | null },
) {
  let calls = 0;
  return {
    from: vi.fn(() => {
      const response = calls++ === 0 ? readyResponse : observedResponse;
      const chain: Record<string, unknown> = {};
      chain.update = vi.fn(() => chain);
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.maybeSingle = vi.fn(async () => response);
      return chain;
    }),
  };
}

describe("derivative Storage fencing", () => {
  it("keeps an attempt object when the ready CAS reports an error after committing", async () => {
    const database = fakeDatabase(
      { data: null, error: { message: "connection reset after commit" } },
      { data: { status: "ready", storage_path: "org/output/attempt-11111111-1111-4111-8111-111111111111.docx" }, error: null },
    );
    const onAmbiguous = vi.fn();

    await expect(persistDerivativeReady(database as never, {
      derivativeId: "output",
      claimUpdatedAt: "2026-08-15T00:00:00.000Z",
      storagePath: "org/output/attempt-11111111-1111-4111-8111-111111111111.docx",
      content: { ready: true },
      answerKey: null,
      onAmbiguous,
    })).resolves.toBeUndefined();
    expect(onAmbiguous).not.toHaveBeenCalled();
  });

  it("marks persistence ambiguous when both the ready response and confirmation read fail", async () => {
    const database = fakeDatabase(
      { data: null, error: { message: "connection reset" } },
      { data: null, error: { message: "database unavailable" } },
    );
    const onAmbiguous = vi.fn();

    await expect(persistDerivativeReady(database as never, {
      derivativeId: "output",
      claimUpdatedAt: "2026-08-15T00:00:00.000Z",
      storagePath: "org/output/attempt-11111111-1111-4111-8111-111111111111.docx",
      content: { ready: true },
      answerKey: null,
      onAmbiguous,
    })).rejects.toThrow("connection reset");
    expect(onAmbiguous).toHaveBeenCalledOnce();
  });
});
