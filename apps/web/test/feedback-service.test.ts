import { describe, expect, it, vi } from "vitest";
import { createFeedback, FeedbackServiceError } from "../lib/feedback/feedback-service.js";
import type { FeedbackInput } from "../lib/feedback/feedback-contract.js";

const INPUT: FeedbackInput = {
  kind: "bug",
  severity: "blocking",
  ideaKind: null,
  area: "Soạn giáo án",
  title: "Không tạo được giáo án",
  body: "Em bấm Tạo giáo án bằng AI, chờ hai phút thì báo lỗi, thử ba lần vẫn vậy.",
  contact: "0900 000 000",
  pagePath: "/lessons/new",
  userAgent: "Mozilla/5.0 Chrome/141.0.0.0",
  viewport: "1920×1080",
};

function sessionClient() {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    limit: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: { full_name: "Cô Khánh Vy", organization_id: "org-1" }, error: null })),
  };
  return { from: vi.fn(() => query) } as never;
}

function serviceClient(options: { todayCount?: number; insertError?: { message: string } } = {}) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const uploads: Array<{ path: string; contentType: string }> = [];
  const removed: string[][] = [];

  const countQuery = {
    select: vi.fn(() => countQuery),
    eq: vi.fn(() => countQuery),
    gte: vi.fn(async () => ({ count: options.todayCount ?? 0, error: null })),
  };
  const updateChain = {
    eq: vi.fn(async () => ({ error: null })),
  };
  const table = {
    select: countQuery.select,
    eq: countQuery.eq,
    gte: countQuery.gte,
    insert: vi.fn((row: Record<string, unknown>) => {
      inserts.push(row);
      return {
        select: vi.fn(() => ({
          single: vi.fn(async () =>
            options.insertError
              ? { data: null, error: options.insertError }
              : { data: { code: "GY-2026-0142", created_at: "2026-09-30T08:24:00.000Z" }, error: null },
          ),
        })),
      };
    }),
    update: vi.fn((row: Record<string, unknown>) => {
      updates.push(row);
      return updateChain;
    }),
  };

  const client = {
    from: vi.fn(() => table),
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async (path: string, _bytes: Buffer, opts: { contentType: string }) => {
          uploads.push({ path, contentType: opts.contentType });
          return { error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        }),
      })),
    },
  };
  return { client: client as never, inserts, updates, uploads, removed };
}

const resolvePlan = async () => "pro";

describe("createFeedback", () => {
  it("lưu góp ý rồi mới báo Telegram, và ghi lại message id", async () => {
    const service = serviceClient();
    const send = vi.fn(async () => ({ status: "sent" as const, messageId: 42 }));

    const created = await createFeedback({
      db: sessionClient(),
      service: service.client,
      userId: "teacher-1",
      userEmail: "co.vy@example.com",
      input: INPUT,
      send,
      resolvePlan,
    });

    expect(created).toEqual({ code: "GY-2026-0142", telegramStatus: "sent" });
    expect(service.inserts[0]).toMatchObject({
      kind: "bug",
      severity: "blocking",
      area: "Soạn giáo án",
      user_name: "Cô Khánh Vy",
      user_email: "co.vy@example.com",
      user_plan: "pro",
      organization_id: "org-1",
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ code: "GY-2026-0142" }), []);
    expect(service.updates[0]).toMatchObject({ telegram_status: "sent", telegram_message_id: 42 });
  });

  it("Telegram hỏng thì góp ý vẫn được nhận, chỉ đánh dấu failed để gửi lại", async () => {
    const service = serviceClient();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async () => {
      throw new Error("Telegram sendMessage failed: chat not found");
    });

    const created = await createFeedback({
      db: sessionClient(),
      service: service.client,
      userId: "teacher-1",
      userEmail: "co.vy@example.com",
      input: INPUT,
      send,
      resolvePlan,
    });

    expect(created).toEqual({ code: "GY-2026-0142", telegramStatus: "failed" });
    expect(service.updates[0]).toMatchObject({ telegram_status: "failed" });
    expect(String(service.updates[0]?.telegram_error)).toContain("chat not found");
  });

  it("tải ảnh lên bucket riêng tư theo tổ chức rồi gửi kèm ảnh sang Telegram", async () => {
    const service = serviceClient();
    const send = vi.fn(async (_input: unknown, _photos?: readonly unknown[]) => ({ status: "sent" as const, messageId: 1 }));

    await createFeedback({
      db: sessionClient(),
      service: service.client,
      userId: "teacher-1",
      userEmail: "co.vy@example.com",
      input: INPUT,
      attachments: [{ fileName: "màn hình lỗi.png", mimeType: "image/png", bytes: Buffer.from([1, 2, 3]) }],
      send,
      resolvePlan,
    });

    expect(service.uploads[0]?.path).toMatch(/^org-1\/[0-9a-f-]+\/1-màn-hình-lỗi\.png$/u);
    expect(send.mock.calls[0]?.[1]).toHaveLength(1);
    expect((service.inserts[0]?.attachments as Array<{ name: string }>)[0]?.name).toBe("màn hình lỗi.png");
  });

  it("chặn ở góp ý thứ sáu trong 24 giờ", async () => {
    const service = serviceClient({ todayCount: 5 });

    await expect(
      createFeedback({
        db: sessionClient(),
        service: service.client,
        userId: "teacher-1",
        userEmail: "co.vy@example.com",
        input: INPUT,
        send: vi.fn(),
        resolvePlan,
      }),
    ).rejects.toMatchObject({ code: "daily_limit_reached", status: 429 });
    expect(service.inserts).toHaveLength(0);
  });

  it("từ chối ảnh quá to trước khi tải lên", async () => {
    const service = serviceClient();

    await expect(
      createFeedback({
        db: sessionClient(),
        service: service.client,
        userId: "teacher-1",
        userEmail: "co.vy@example.com",
        input: INPUT,
        attachments: [{ fileName: "to.png", mimeType: "image/png", bytes: Buffer.alloc(6 * 1024 * 1024) }],
        send: vi.fn(),
        resolvePlan,
      }),
    ).rejects.toBeInstanceOf(FeedbackServiceError);
    expect(service.uploads).toHaveLength(0);
  });

  it("dọn ảnh đã tải khi ghi hàng thất bại, không để rác trong bucket", async () => {
    const service = serviceClient({ insertError: { message: "insert failed" } });
    const send = vi.fn();

    await expect(
      createFeedback({
        db: sessionClient(),
        service: service.client,
        userId: "teacher-1",
        userEmail: "co.vy@example.com",
        input: INPUT,
        attachments: [{ fileName: "loi.png", mimeType: "image/png", bytes: Buffer.from([1]) }],
        send,
        resolvePlan,
      }),
    ).rejects.toMatchObject({ message: "insert failed" });

    expect(service.removed[0]).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
  });
});
