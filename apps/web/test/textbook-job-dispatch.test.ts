import { beforeEach, describe, expect, it, vi } from "vitest";

const { getQueue } = vi.hoisted(() => ({ getQueue: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("../lib/queue.js", () => ({ getQueue }));

import { dispatchTextbookOutboxJob } from "../lib/textbooks/job-dispatch.js";

describe("web textbook outbox dispatch", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fails closed when a stable BullMQ job id already has different payload", async () => {
    const getState = vi.fn();
    getQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        data: { fileId: "different-file" },
        getState,
      }),
    });

    await expect(dispatchTextbookOutboxJob({
      id: crypto.randomUUID(),
      ingestionRunId: crypto.randomUUID(),
      jobKind: "ingest",
      jobId: "ingest:stable",
      payload: { fileId: "expected-file" },
      dispatchAttempts: 1,
      lockToken: crypto.randomUUID(),
    })).rejects.toThrow("textbook outbox payload conflict");
    expect(getState).not.toHaveBeenCalled();
  });
});
