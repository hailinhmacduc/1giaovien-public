import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiSlideDeckDocumentV1 } from "@soanday/domain";
import { prepareDeckHtmlForExport, prepareDeckHtmlForView } from "../lib/derivatives/derivative-render.js";
import {
  aiSlideRenderCsp,
  AiSlideServiceError,
  createAiSlideDeck,
  editAiSlide,
  recoverStaleAiSlideDecks,
  type AiSlideBilling,
} from "../lib/ai-slides/ai-slide-service.js";

interface RecordedQuery {
  table: string;
  method: "select" | "insert" | "update" | "delete";
  filters: Array<[string, unknown]>;
  payload?: unknown;
}
interface QueryResult { data: unknown; error: unknown }

function recordingClient(results: QueryResult[]): { client: SupabaseClient; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  let cursor = 0;
  const nextResult = async (): Promise<QueryResult> => results[cursor++] ?? { data: null, error: null };
  const client = {
    from(table: string) {
      const record: RecordedQuery = { table, method: "select", filters: [] };
      queries.push(record);
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (payload: unknown) => { record.method = "insert"; record.payload = payload; return builder; },
        update: (payload: unknown) => { record.method = "update"; record.payload = payload; return builder; },
        delete: () => { record.method = "delete"; return builder; },
        eq: (column: string, value: unknown) => { record.filters.push([column, value]); return builder; },
        in: (column: string, values: unknown) => { record.filters.push([column, values]); return builder; },
        gt: (column: string, value: unknown) => { record.filters.push([column, value]); return builder; },
        lt: (column: string, value: unknown) => { record.filters.push([column, value]); return builder; },
        or: (value: unknown) => { record.filters.push(["or", value]); return builder; },
        order: () => builder,
        limit: () => builder,
        maybeSingle: () => nextResult(),
        single: () => nextResult(),
        then: (resolve: (value: QueryResult) => void, reject?: (reason: unknown) => void) => nextResult().then(resolve, reject),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
  return { client, queries };
}

const DECK_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "22222222-2222-4222-8222-222222222222";
const INTAKE_ID = "33333333-3333-4333-8333-333333333333";

function billing(): AiSlideBilling & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    assert: vi.fn(async () => { calls.push("assert"); return { subscriptionId: "sub-1" }; }),
    consume: vi.fn(async (args: { key: string }) => { calls.push(`consume:${args.key}`); }),
    refund: vi.fn(async (args: { key: string }) => { calls.push(`refund:${args.key}`); }),
  };
}

function queueStub(add = vi.fn(async () => ({}))) {
  return { factory: vi.fn(() => ({ add })) as unknown as typeof import("../lib/queue.js").getQueue, add };
}

describe("createAiSlideDeck", () => {
  it("tạo từ giáo án: đọc qua RLS, trừ lượt đúng khoá, chụp nội dung, đưa vào queue", async () => {
    const session = recordingClient([
      { data: { id: VERSION_ID, lesson_plan_id: "lp-1", content: { metadata: { title: "Bài 21" } } }, error: null },
      { data: { organization_id: "org-1", title: "Bài 21: Dãy tỉ số" }, error: null },
    ]);
    const service = recordingClient([{ data: { id: DECK_ID, status: "queued" }, error: null }]);
    const bill = billing();
    const queue = queueStub();
    const out = await createAiSlideDeck({
      sessionDb: session.client,
      userId: "user-1",
      body: { source: { kind: "lesson", versionId: VERSION_ID }, prompt: "  Hoạt hình vui  " },
      deps: { serviceDb: service.client, billing: bill, allowance: async () => ({ allowed: true }), queue: queue.factory, newId: () => DECK_ID },
    });
    expect(out).toEqual({ deckId: DECK_ID, status: "queued" });
    expect(session.queries[0]!.table).toBe("lesson_plan_versions");
    expect(bill.calls).toEqual(["assert", `consume:ai-slide:${DECK_ID}`]);
    const insert = service.queries.find((q) => q.method === "insert")!;
    expect(insert.table).toBe("ai_slide_decks");
    expect(insert.payload).toMatchObject({
      id: DECK_ID, organization_id: "org-1", owner_user_id: "user-1", source_kind: "lesson",
      lesson_plan_version_id: VERSION_ID, prompt: "Hoạt hình vui", title: "Bài 21: Dãy tỉ số", quota_subscription_id: "sub-1",
      source_text: JSON.stringify({ metadata: { title: "Bài 21" } }),
    });
    expect(queue.add).toHaveBeenCalledWith("slide.canvas", { deckId: DECK_ID, mode: "generate" }, expect.objectContaining({ jobId: `ai-slide-${DECK_ID}-generate` }));
  });

  it("file tải lên của người khác thì 404 và không trừ lượt", async () => {
    const service = recordingClient([{ data: null, error: null }]);
    const bill = billing();
    await expect(createAiSlideDeck({
      sessionDb: recordingClient([]).client,
      userId: "user-1",
      body: { source: { kind: "upload", intakeId: INTAKE_ID }, prompt: "" },
      deps: { serviceDb: service.client, billing: bill, allowance: async () => ({ allowed: true }), queue: queueStub().factory, newId: () => DECK_ID },
    })).rejects.toMatchObject({ code: "source_not_found", status: 404 });
    expect(service.queries[0]!.filters).toContainEqual(["owner_user_id", "user-1"]);
    expect(bill.consume).not.toHaveBeenCalled();
  });

  it("enqueue lỗi thì hoàn lượt và đánh dấu failed", async () => {
    const session = recordingClient([
      { data: { id: VERSION_ID, lesson_plan_id: "lp-1", content: { metadata: { title: "Bài" } } }, error: null },
      { data: { organization_id: "org-1", title: "Bài" }, error: null },
    ]);
    const service = recordingClient([{ data: { id: DECK_ID, status: "queued" }, error: null }, { data: null, error: null }]);
    const bill = billing();
    const queue = queueStub(vi.fn(async () => { throw new Error("redis down"); }));
    await expect(createAiSlideDeck({
      sessionDb: session.client, userId: "user-1",
      body: { source: { kind: "lesson", versionId: VERSION_ID } },
      deps: { serviceDb: service.client, billing: bill, allowance: async () => ({ allowed: true }), queue: queue.factory, newId: () => DECK_ID },
    })).rejects.toMatchObject({ code: "enqueue_failed", status: 503 });
    expect(bill.calls).toContain(`refund:ai-slide:${DECK_ID}`);
    expect(service.queries.at(-1)).toMatchObject({ method: "update", payload: { status: "failed", error_code: "enqueue_failed" } });
  });

  it("hết lượt trong ngày thì 429 trước khi đụng tới gói", async () => {
    const session = recordingClient([
      { data: { id: VERSION_ID, lesson_plan_id: "lp-1", content: { metadata: { title: "Bài" } } }, error: null },
      { data: { organization_id: "org-1", title: "Bài" }, error: null },
    ]);
    const bill = billing();
    await expect(createAiSlideDeck({
      sessionDb: session.client, userId: "user-1",
      body: { source: { kind: "lesson", versionId: VERSION_ID } },
      deps: { serviceDb: recordingClient([]).client, billing: bill, allowance: async () => ({ allowed: false }), queue: queueStub().factory, newId: () => DECK_ID },
    })).rejects.toMatchObject({ code: "daily_limit_reached", status: 429 });
    expect(bill.assert).not.toHaveBeenCalled();
  });

  it("body sai thì 400", async () => {
    await expect(createAiSlideDeck({ sessionDb: recordingClient([]).client, userId: "u", body: { source: { kind: "lesson" } } }))
      .rejects.toBeInstanceOf(AiSlideServiceError);
  });
});

function doc(): AiSlideDeckDocumentV1 {
  return {
    schemaVersion: "ai-slide-deck-v1",
    title: "Bài 21",
    themeCss: "",
    slides: [
      { id: "s1", html: '<h1 data-slot="t1">Cũ</h1><p data-slot="t2">Giữ</p>', notes: "", image: null },
      { id: "s2", html: '<h2 data-slot="t1">Tranh</h2><img data-img alt="x">', notes: "", image: { prompt: "p", aspect: "square", storagePath: "a/b/s2.png" } },
    ],
  };
}

describe("editAiSlide", () => {
  it("sửa chữ một ô: lưu nguyên công thức, tăng revision, khoá bằng revision", async () => {
    const service = recordingClient([
      { data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null },
      { data: { revision: 4 }, error: null },
    ]);
    const out = await editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "text", revision: 3, slot: "t1", text: "Ta có \\(x^2\\)" },
      deps: { serviceDb: service.client },
    });
    expect(out).toEqual({ status: "ready", revision: 4 });
    const update = service.queries[1]!;
    expect(update.filters).toContainEqual(["revision", 3]);
    expect(update.filters).toContainEqual(["owner_user_id", "user-1"]);
    const saved = (update.payload as { document: AiSlideDeckDocumentV1 }).document;
    expect(saved.slides[0]!.html).toContain("Ta có \\(x^2\\)");
    expect(saved.slides[0]!.html).toContain('data-slot="t2">Giữ');
  });

  it("lưu nhiều ô của một slide trong một lần, revision chỉ tăng 1", async () => {
    const service = recordingClient([
      { data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null },
      { data: { revision: 4 }, error: null },
    ]);
    const out = await editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "texts", revision: 3, edits: [{ slot: "t1", text: "Mới" }, { slot: "t2", text: "Ta có \\(x^2\\)" }] },
      deps: { serviceDb: service.client },
    });
    expect(out).toEqual({ status: "ready", revision: 4 });
    const saved = (service.queries[1]!.payload as { document: AiSlideDeckDocumentV1; revision: number });
    expect(saved.revision).toBe(4);
    expect(saved.document.slides[0]!.html).toContain('data-slot="t1">Mới');
    expect(saved.document.slides[0]!.html).toContain("Ta có \\(x^2\\)");
  });

  it("lưu nhiều ô mà có ô không tồn tại thì 404, không lưu gì", async () => {
    const service = recordingClient([{ data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null }]);
    await expect(editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "texts", revision: 3, edits: [{ slot: "t1", text: "a" }, { slot: "t9", text: "b" }] },
      deps: { serviceDb: service.client },
    })).rejects.toMatchObject({ code: "slot_not_found", status: 404 });
    expect(service.queries.filter((q) => q.method === "update")).toHaveLength(0);
  });

  it("revision lệch thì 409 stale_revision", async () => {
    const service = recordingClient([{ data: { id: DECK_ID, status: "ready", revision: 5, document: doc(), updated_at: new Date().toISOString() }, error: null }]);
    await expect(editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "text", revision: 3, slot: "t1", text: "x" },
      deps: { serviceDb: service.client },
    })).rejects.toMatchObject({ code: "stale_revision", status: 409 });
  });

  it("đang làm lại một slide khác thì bấm tiếp nhận 409 deck_busy", async () => {
    const service = recordingClient([{ data: { id: DECK_ID, status: "updating", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null }]);
    const allowance = vi.fn(async () => ({ allowed: true }));
    await expect(editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "redesign", revision: 3 },
      deps: { serviceDb: service.client, allowance, queue: queueStub().factory },
    })).rejects.toMatchObject({ code: "deck_busy", status: 409 });
    expect(allowance).not.toHaveBeenCalled();
  });

  it("redesign chuyển sang updating rồi đưa vào queue kèm revision", async () => {
    const service = recordingClient([
      { data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null },
      { data: { id: DECK_ID }, error: null },
    ]);
    const queue = queueStub();
    const out = await editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "redesign", revision: 3, instruction: "chữ to hơn" },
      deps: { serviceDb: service.client, allowance: async () => ({ allowed: true }), queue: queue.factory },
    });
    expect(out).toEqual({ status: "updating", revision: 3 });
    expect(service.queries[1]).toMatchObject({ method: "update", payload: { status: "updating", error_code: null } });
    expect(queue.add).toHaveBeenCalledWith("slide.canvas", { deckId: DECK_ID, mode: "redesign", slideId: "s1", instruction: "chữ to hơn", revision: 3 }, expect.objectContaining({ jobId: expect.stringMatching(new RegExp(`^ai-slide-${DECK_ID}-redesign-3-[0-9a-f]{8,}$`, "u")), removeOnComplete: expect.anything(), removeOnFail: expect.anything() }));
  });

  it("thử lại sau một lần sửa thất bại ở cùng revision vẫn đưa được job MỚI vào queue", async () => {
    const jobIds: string[] = [];
    const add = vi.fn(async (_name: string, _payload: unknown, opts: { jobId: string }) => { jobIds.push(opts.jobId); return {}; });
    for (let i = 0; i < 2; i += 1) {
      const service = recordingClient([
        { data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null },
        { data: { id: DECK_ID }, error: null },
      ]);
      await editAiSlide({
        userId: "user-1", deckId: DECK_ID, slideId: "s2",
        body: { action: "redraw", revision: 3 },
        deps: { serviceDb: service.client, allowance: async () => ({ allowed: true }), queue: queueStub(add as never).factory },
      });
    }
    expect(jobIds).toHaveLength(2);
    expect(jobIds[0]).not.toBe(jobIds[1]);
  });

  it("vẽ lại tranh trên slide không có tranh thì 409", async () => {
    const service = recordingClient([{ data: { id: DECK_ID, status: "ready", revision: 3, document: doc(), updated_at: new Date().toISOString() }, error: null }]);
    await expect(editAiSlide({
      userId: "user-1", deckId: DECK_ID, slideId: "s1",
      body: { action: "redraw", revision: 3 },
      deps: { serviceDb: service.client, allowance: async () => ({ allowed: true }), queue: queueStub().factory },
    })).rejects.toMatchObject({ code: "slide_has_no_image", status: 409 });
  });
});

describe("render CSP dùng nonce", () => {
  it("script chỉ chạy khi có nonce, không còn 'unsafe-inline' cho script", () => {
    const csp = aiSlideRenderCsp("n0nce");
    expect(csp).toContain("script-src 'nonce-n0nce'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/u);
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("default-src 'none'");
  });

  it("mọi script được chèn thêm (view + export) đều mang nonce, thẻ script có sẵn trong deck thì không", () => {
    const deck = '<html><body><section class="slide active">x</section><script data-ai-deck-runtime nonce="n0nce">1</script><script>evil()</script></body></html>';
    for (const html of [prepareDeckHtmlForView(deck, { nonce: "n0nce" }), prepareDeckHtmlForExport(deck, { nonce: "n0nce" })]) {
      const scripts = html.match(/<script\b[^>]*>/gu) ?? [];
      expect(scripts.length).toBeGreaterThan(3);
      const withoutNonce = scripts.filter((tag) => !tag.includes('nonce="n0nce"'));
      expect(withoutNonce).toEqual(["<script>"]);
    }
  });
});

describe("recoverStaleAiSlideDecks", () => {
  const now = new Date("2026-09-24T12:00:00Z");
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();

  it("bộ kẹt generating quá 15 phút → failed + hoàn lượt đúng khoá; kẹt updating quá 10 phút → mở về ready", async () => {
    const service = recordingClient([
      { data: [
        { id: "d-gen-old", status: "generating", updated_at: minutesAgo(20), quota_subscription_id: "sub-1" },
        { id: "d-gen-new", status: "generating", updated_at: minutesAgo(3), quota_subscription_id: "sub-1" },
        { id: "d-upd-old", status: "updating", updated_at: minutesAgo(12), quota_subscription_id: "sub-1" },
      ], error: null },
      { data: { id: "d-gen-old" }, error: null },
      { data: { id: "d-upd-old" }, error: null },
    ]);
    const bill = billing();
    await recoverStaleAiSlideDecks({ serviceDb: service.client, userId: "user-1", billing: bill, now });
    expect(service.queries[0]!.filters).toContainEqual(["owner_user_id", "user-1"]);
    const updates = service.queries.filter((q) => q.method === "update");
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ payload: { status: "failed", error_code: "generation_timed_out" } });
    expect(updates[0]!.filters).toContainEqual(["updated_at", minutesAgo(20)]);
    expect(updates[1]).toMatchObject({ payload: { status: "ready", error_code: "edit_timed_out" } });
    expect(bill.calls).toEqual(["refund:ai-slide:d-gen-old"]);
  });

  it("không đổi được trạng thái (worker vừa xong) thì không hoàn lượt", async () => {
    const service = recordingClient([
      { data: [{ id: "d1", status: "queued", updated_at: minutesAgo(30), quota_subscription_id: "sub-1" }], error: null },
      { data: null, error: null },
    ]);
    const bill = billing();
    await recoverStaleAiSlideDecks({ serviceDb: service.client, userId: "user-1", billing: bill, now });
    expect(bill.refund).not.toHaveBeenCalled();
  });
});
