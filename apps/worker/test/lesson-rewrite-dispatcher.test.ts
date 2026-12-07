import { afterEach, describe, expect, it, vi } from "vitest";

import { QUEUE } from "@soanday/domain";
import {
  dispatchQueuedLessonRewrites,
  startLessonRewriteDispatcher,
} from "../src/lesson-rewrite-dispatcher.js";

const rows = [
  {
    id: "22222222-2222-4222-8222-222222222222",
    lesson_plan_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    organization_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    status: "queued",
    created_at: "2026-09-01T00:00:02.000Z",
    lesson_rewrite_requests: [{ generation_run_id: "22222222-2222-4222-8222-222222222222" }],
  },
  {
    id: "11111111-1111-4111-8111-111111111111",
    lesson_plan_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    organization_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    user_id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    status: "queued",
    created_at: "2026-09-01T00:00:01.000Z",
    lesson_rewrite_requests: [{ generation_run_id: "11111111-1111-4111-8111-111111111111" }],
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    lesson_plan_id: "99999999-9999-4999-8999-999999999999",
    organization_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    status: "completed",
    created_at: "2026-09-01T00:00:00.000Z",
    lesson_rewrite_requests: [{ generation_run_id: "33333333-3333-4333-8333-333333333333" }],
  },
];

function fakeDb(sourceRows = rows, settlementError?: Error) {
  const selected: string[] = [];
  const filters = new Map<string, unknown>();
  const orders: string[] = [];
  let requestedLimit = 0;
  const builder: Record<string, any> = {};
  builder.select = vi.fn((columns: string) => { selected.push(columns); return builder; });
  builder.eq = vi.fn((column: string, value: unknown) => { filters.set(column, value); return builder; });
  builder.order = vi.fn((column: string) => { orders.push(column); return builder; });
  builder.limit = vi.fn(async (limit: number) => {
    requestedLimit = limit;
    const data = sourceRows
      .filter((row) => filters.get("status") === undefined || row.status === filters.get("status"))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map(({ status: _status, created_at: _createdAt, ...row }) => row);
    return { data, error: null };
  });
  const rpc = vi.fn(async () => {
    if (settlementError) return { data: null, error: settlementError };
    return { data: { ok: true, refunded: true }, error: null };
  });
  const db = { from: vi.fn(() => builder), rpc };
  return { db, rpc, selected, orders, get requestedLimit() { return requestedLimit; } };
}

function fakeQueue() {
  const jobs = new Map<string, { data: unknown; getState(): Promise<string>; retry(): Promise<void> }>();
  const add = vi.fn(async (_name: string, data: { runId: string }, options: { jobId: string }) => {
    jobs.set(options.jobId, { data, getState: async () => "waiting", retry: async () => undefined });
  });
  const getJob = vi.fn(async (id: string) => jobs.get(id));
  return { jobs, queue: { add, getJob }, add };
}

describe("lesson rewrite dispatcher", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("enqueues queued identities in deterministic order and deduplicates the next tick", async () => {
    const source = fakeDb();
    const target = fakeQueue();

    await dispatchQueuedLessonRewrites({ db: source.db as never, queue: target.queue as never, limit: 100 });
    await dispatchQueuedLessonRewrites({ db: source.db as never, queue: target.queue as never, limit: 100 });

    expect(target.add.mock.calls.map(([, payload, options]) => ({ payload, jobId: options.jobId }))).toEqual([
      {
        jobId: "11111111-1111-4111-8111-111111111111",
        payload: {
          version: 1,
          jobId: "11111111-1111-4111-8111-111111111111",
          runId: "11111111-1111-4111-8111-111111111111",
          lessonPlanId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          organizationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        },
      },
      {
        jobId: "22222222-2222-4222-8222-222222222222",
        payload: {
          version: 1,
          jobId: "22222222-2222-4222-8222-222222222222",
          runId: "22222222-2222-4222-8222-222222222222",
          lessonPlanId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        },
      },
    ]);
    expect(source.selected.join(",")).not.toContain("instruction");
    expect(source.selected[0]).toBe("id,lesson_plan_id,organization_id,user_id,lesson_rewrite_requests!inner(generation_run_id)");
    expect(source.orders).toEqual(["created_at", "id", "created_at", "id"]);
    expect(target.add.mock.calls.every(([name]) => name === QUEUE.lessonRewrite)).toBe(true);
  });

  it("uses the bounded defaults and stops polling before resources close", async () => {
    vi.useFakeTimers();
    const source = fakeDb();
    const target = fakeQueue();
    const dispatcher = startLessonRewriteDispatcher({
      db: source.db as never,
      queue: target.queue as never,
    });
    await dispatcher.runOnce();
    expect(source.requestedLimit).toBe(100);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(source.db.from).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(source.db.from).toHaveBeenCalledTimes(2);

    await dispatcher.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(source.db.from).toHaveBeenCalledTimes(2);
  });

  it("settles a poisoned oldest identity without mutating it or starving later rows", async () => {
    const poisonedRows = [
      rows[1]!,
      rows[0]!,
      {
        id: "33333333-3333-4333-8333-333333333333",
        lesson_plan_id: "99999999-9999-4999-8999-999999999999",
        organization_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        status: "queued",
        created_at: "2026-09-01T00:00:03.000Z",
        lesson_rewrite_requests: [{ generation_run_id: "33333333-3333-4333-8333-333333333333" }],
      },
    ];
    const source = fakeDb(poisonedRows, new Error("temporary settlement outage"));
    const target = fakeQueue();
    const poisonedJob = {
      data: { version: 1, jobId: poisonedRows[0]!.id, runId: poisonedRows[0]!.id, lessonPlanId: "foreign" },
      getState: vi.fn(async () => "waiting"),
      retry: vi.fn(async () => undefined),
    };
    target.jobs.set(poisonedRows[0]!.id, poisonedJob);

    await expect(dispatchQueuedLessonRewrites({
      db: source.db as never,
      queue: target.queue as never,
      limit: 100,
    })).resolves.toBe(2);

    expect(source.rpc).toHaveBeenCalledWith("fail_lesson_ai_run_and_refund", {
      p_generation_run_id: poisonedRows[0]!.id,
      p_error_code: "invalid_lesson_rewrite_job",
    });
    expect(poisonedJob.retry).not.toHaveBeenCalled();
    expect(poisonedJob.getState).not.toHaveBeenCalled();
    expect(target.jobs.get(poisonedRows[0]!.id)).toBe(poisonedJob);
    expect(target.add.mock.calls.map(([, payload]) => payload.runId)).toEqual([
      poisonedRows[1]!.id,
      poisonedRows[2]!.id,
    ]);
    expect(source.selected.join(",")).not.toContain("instruction");
  });
});
