import { afterEach, describe, expect, it, vi } from "vitest";
import {
  pollZaloUpdatesOnce,
  startZaloLinkReconciler,
  ZALO_LINK_CHAT_TAKEN,
  ZALO_LINK_CONFIRMATION,
  ZALO_LINK_REJECTION,
  type ZaloPollState,
} from "../src/zalo-link-reconciler.js";
import { LONG_POLL_TIMEOUT_SECONDS, ZALO_TEXT_MESSAGE_EVENT, type ZaloUpdate } from "../src/zalo-bot-client.js";

const NOW = new Date("2026-09-09T01:00:00.000Z");

interface CodeRow {
  id: string;
  owner_user_id: string;
  expires_at: string;
  consumed_at: string | null;
}

function harness(options: {
  codes?: CodeRow[];
  /** Tin nhắn đã xử lý rồi, tra theo `last_message_id`. */
  seenMessageIds?: string[];
  update: ZaloUpdate | null;
  failCode?: string;
  /** Chủ sở hữu đang giữ `chat_id` này, nếu có — để dựng cảnh Zalo đã bị chiếm. */
  existingChatOwner?: string;
}) {
  const codes = new Map((options.codes ?? []).map((row) => [row.id.toUpperCase(), row]));
  const seen = new Set(options.seenMessageIds ?? []);
  const state = {
    links: [] as Array<Record<string, unknown>>,
    consumed: [] as Array<{ id: string; patch: Record<string, unknown> }>,
    prefs: [] as Array<{ row: Record<string, unknown>; options: Record<string, unknown> }>,
  };
  const sent: Array<{ chatId: string; text: string }> = [];
  const polls: Array<{ timeoutSeconds: number }> = [];

  const db = {
    from(table: string) {
      if (table === "timetable_zalo_link_codes") {
        return {
          select: () => ({
            eq: (_column: string, code: string) => ({
              is: () => ({
                maybeSingle: async () => {
                  if (options.failCode && code === options.failCode) throw new Error("boom");
                  return { data: codes.get(code) ?? null, error: null };
                },
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: async (_column: string, id: string) => {
              state.consumed.push({ id, patch });
              return { error: null };
            },
          }),
        };
      }
      if (table === "timetable_zalo_links") {
        return {
          // Bảng này bị tra bằng HAI cột khác nhau: `last_message_id` để bỏ qua
          // tin đã xử lý, và `chat_id` để biết Zalo này đã thuộc về ai. Bộ giả
          // phải phân biệt được, nếu không một phép tra sẽ trả lời thay cho
          // phép tra kia và test mất hết ý nghĩa.
          select: () => ({
            eq: (column: string, value: string) => ({
              maybeSingle: async () => {
                if (column === "chat_id") {
                  return {
                    data: options.existingChatOwner ? { owner_user_id: options.existingChatOwner } : null,
                    error: null,
                  };
                }
                return { data: seen.has(value) ? { owner_user_id: "user-old" } : null, error: null };
              },
            }),
          }),
          upsert: async (row: Record<string, unknown>) => {
            state.links.push(row);
            return { error: null };
          },
        };
      }
      if (table === "timetable_notification_prefs") {
        return {
          upsert: async (row: Record<string, unknown>, upsertOptions: Record<string, unknown>) => {
            state.prefs.push({ row, options: upsertOptions });
            return { error: null };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };

  const bot = {
    getUpdates: async (timeoutSeconds: number) => {
      polls.push({ timeoutSeconds });
      return options.update;
    },
    sendMessage: async (chatId: string, text: string) => {
      sent.push({ chatId, text });
    },
  };

  return { db, bot, state, sent, polls };
}

const textUpdate = (overrides: Partial<ZaloUpdate> = {}): ZaloUpdate => ({
  messageId: "42ad18cb6f7bf822a16d",
  chatId: "ab203644a2074b591216",
  text: "ABC123",
  eventName: ZALO_TEXT_MESSAGE_EVENT,
  ...overrides,
});

const freshState = (): ZaloPollState => ({ lastMessageId: null });

const liveCode = (): CodeRow =>
  ({ id: "ABC123", owner_user_id: "user-1", expires_at: "2026-09-09T02:00:00.000Z", consumed_at: null });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pollZaloUpdatesOnce", () => {
  it("mã đúng thì ghi liên kết kèm last_message_id, đánh dấu đã dùng, gửi xác nhận", async () => {
    const test = harness({ codes: [liveCode()], update: textUpdate({ text: " abc123 " }) });

    const outcome = await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(outcome).toBe("handled");
    // Mã chuẩn hoá trim + hoa thường: giáo viên gõ tay trên điện thoại.
    expect(test.state.links).toEqual([expect.objectContaining({
      owner_user_id: "user-1",
      chat_id: "ab203644a2074b591216",
      last_message_id: "42ad18cb6f7bf822a16d",
    })]);
    expect(test.state.consumed).toHaveLength(1);
    expect(test.state.consumed[0]!.patch.consumed_at).toBe(NOW.toISOString());
    expect(test.sent).toEqual([{ chatId: "ab203644a2074b591216", text: ZALO_LINK_CONFIRMATION }]);
  });

  it("ghi liên kết TRƯỚC khi gửi tin xác nhận", async () => {
    // Zalo không gửi lại tin nhắn: chết giữa chừng sau khi ghi chỉ mất một lời
    // chào, còn chết trước khi ghi là giáo viên chờ mãi.
    const order: string[] = [];
    const test = harness({ codes: [liveCode()], update: textUpdate() });
    const db = {
      from: (table: string) => {
        const real = test.db.from(table) as Record<string, unknown>;
        if (table === "timetable_zalo_links" && "upsert" in real) {
          const upsert = real.upsert as (row: Record<string, unknown>) => Promise<unknown>;
          return { ...real, upsert: async (row: Record<string, unknown>) => {
            order.push("write-link");
            return upsert(row);
          } };
        }
        return real;
      },
    };
    const bot = { ...test.bot, sendMessage: async () => { order.push("send-confirmation"); } };

    await pollZaloUpdatesOnce(db as never, bot, freshState(), { now: NOW });

    expect(order).toEqual(["write-link", "send-confirmation"]);
  });

  it("gieo sẵn hàng tuỳ chọn để lời hứa trong tin xác nhận là thật", async () => {
    const test = harness({ codes: [liveCode()], update: textUpdate() });

    await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(test.state.prefs).toEqual([{
      row: expect.objectContaining({ owner_user_id: "user-1" }),
      options: expect.objectContaining({ onConflict: "owner_user_id", ignoreDuplicates: true }),
    }]);
  });

  it("từ chối khi Zalo này đã thuộc tài khoản khác, và KHÔNG tiêu mã", async () => {
    // Hai giáo viên nối chung một Zalo sẽ nhận bản tin của cả hai vào cùng một
    // hộp thoại và không phân biệt được tiết nào của ai.
    const test = harness({
      codes: [liveCode()],
      update: textUpdate({ text: "abc123" }),
      existingChatOwner: "user-khac",
    });

    const outcome = await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(outcome).toBe("handled");
    expect(test.state.links).toEqual([]);
    // Mã phải còn nguyên: giáo viên cần đi ngắt kết nối ở tài khoản kia rồi
    // quay lại nhắn ĐÚNG mã này. Tiêu mã ở đây là bắt họ làm lại từ đầu.
    expect(test.state.consumed).toEqual([]);
    expect(test.sent).toEqual([{ chatId: "ab203644a2074b591216", text: ZALO_LINK_CHAT_TAKEN }]);
  });

  it("nối lại từ chính Zalo cũ của mình thì vẫn được", async () => {
    // Chủ cũ trùng chủ mới ⇒ không phải chiếm chỗ, chỉ là nối lại.
    const test = harness({
      codes: [liveCode()],
      update: textUpdate({ text: "abc123" }),
      existingChatOwner: "user-1",
    });

    await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(test.state.links).toHaveLength(1);
    expect(test.sent).toEqual([{ chatId: "ab203644a2074b591216", text: ZALO_LINK_CONFIRMATION }]);
  });

  it("mã sai thì không ghi liên kết, chỉ gửi tin hướng dẫn", async () => {
    const test = harness({ codes: [], update: textUpdate({ text: "SAIBET" }) });

    await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(test.state.links).toEqual([]);
    expect(test.state.consumed).toEqual([]);
    expect(test.sent).toEqual([{ chatId: "ab203644a2074b591216", text: ZALO_LINK_REJECTION }]);
  });

  it("mã đã hết hạn bị xử như mã sai", async () => {
    const test = harness({
      codes: [{ ...liveCode(), expires_at: "2026-09-09T00:30:00.000Z" }],
      update: textUpdate(),
    });

    await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(test.state.links).toEqual([]);
    expect(test.sent).toEqual([{ chatId: "ab203644a2074b591216", text: ZALO_LINK_REJECTION }]);
  });

  it("không có tin thì trả empty, và long-poll xin đúng 25 giây", async () => {
    // error_code 408 của Zalo đã được client đổi thành null — trạng thái bình
    // thường, không phải lỗi.
    const test = harness({ update: null });

    expect(await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW })).toBe("empty");
    expect(test.polls).toEqual([{ timeoutSeconds: LONG_POLL_TIMEOUT_SECONDS }]);
    expect(test.sent).toEqual([]);
  });

  it("bỏ qua sự kiện không phải tin nhắn văn bản", async () => {
    const test = harness({ codes: [liveCode()], update: textUpdate({ eventName: "message.image.received" }) });

    expect(await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW })).toBe("skipped");
    expect(test.sent).toEqual([]);
  });

  it("bỏ qua tin nhắn có message_id trùng lượt trước", async () => {
    const test = harness({ codes: [liveCode()], update: textUpdate() });
    const state: ZaloPollState = { lastMessageId: "42ad18cb6f7bf822a16d" };

    expect(await pollZaloUpdatesOnce(test.db as never, test.bot, state, { now: NOW })).toBe("skipped");
    expect(test.state.links).toEqual([]);
    expect(test.sent).toEqual([]);
  });

  it("bỏ qua tin nhắn đã ghi vào liên kết ở lần chạy trước", async () => {
    // Chống trùng qua các lần khởi động lại: nếu không có bước này, lần xử lý
    // lại sẽ thấy mã đã "đã dùng" rồi trả lời "mã không đúng" cho một giáo
    // viên vừa kết nối thành công.
    const test = harness({
      codes: [liveCode()],
      seenMessageIds: ["42ad18cb6f7bf822a16d"],
      update: textUpdate(),
    });

    await pollZaloUpdatesOnce(test.db as never, test.bot, freshState(), { now: NOW });

    expect(test.state.links).toEqual([]);
    expect(test.sent).toEqual([]);
  });

  it("nhớ message_id TRƯỚC khi xử lý, nên một tin gây lỗi không lặp vô hạn", async () => {
    const test = harness({ codes: [liveCode()], update: textUpdate({ text: "HONG" }), failCode: "HONG" });
    const state = freshState();

    await expect(
      pollZaloUpdatesOnce(test.db as never, test.bot, state, { now: NOW }),
    ).rejects.toThrow("boom");

    expect(state.lastMessageId).toBe("42ad18cb6f7bf822a16d");
    // Lượt sau gặp lại đúng tin đó thì bỏ qua thay vì lỗi lại.
    expect(await pollZaloUpdatesOnce(test.db as never, test.bot, state, { now: NOW })).toBe("skipped");
  });

  it("bỏ qua tin nhắn không có text hoặc không có chat", async () => {
    const noText = harness({ update: textUpdate({ text: null }) });
    expect(await pollZaloUpdatesOnce(noText.db as never, noText.bot, freshState(), { now: NOW })).toBe("handled");
    expect(noText.sent).toEqual([]);

    const noChat = harness({ update: textUpdate({ chatId: null }) });
    await pollZaloUpdatesOnce(noChat.db as never, noChat.bot, freshState(), { now: NOW });
    expect(noChat.sent).toEqual([]);
  });
});

describe("vòng lặp long-poll của startZaloLinkReconciler", () => {
  /** Bật đủ biến môi trường để reconciler khởi động thật. */
  function enableEnvironment(): void {
    vi.stubEnv("ZALO_BOT_TOKEN", "1234567890123456789:secret");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
  }

  it("gọi lại NGAY sau mỗi lượt, không có khoảng nghỉ", async () => {
    // Zalo không xếp hàng tin nhắn cũ: mỗi khe hở giữa hai lần gọi là một
    // khoảng thời gian tin nhắn của giáo viên mất vĩnh viễn. Nếu vòng lặp lỡ
    // nghỉ giữa hai lượt "không có tin" thì số lần gọi sẽ tụt xuống 1.
    enableEnvironment();
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      // Máy chủ giữ kết nối một chút rồi báo "chưa có tin" — long-poll thật.
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(
        JSON.stringify({ ok: false, description: "Request timeout", error_code: 408 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const reconciler = startZaloLinkReconciler();
    await new Promise((resolve) => setTimeout(resolve, 80));
    await reconciler.close();

    // ~80ms / 5ms mỗi lượt: phải nhiều lượt. Có nghỉ dù chỉ 1 giây thì chỉ 1.
    expect(calls).toBeGreaterThan(3);
  });

  it("close() huỷ được request đang treo thay vì chờ hết long-poll", async () => {
    enableEnvironment();
    let aborted = false;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) =>
      // Treo mãi cho tới khi bị huỷ, đúng như một long-poll 25 giây.
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      }));

    const reconciler = startZaloLinkReconciler();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const started = Date.now();
    await reconciler.close();

    expect(aborted).toBe(true);
    // Không huỷ được thì chỗ này sẽ mất tới 25 giây.
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("lùi dần khi lỗi thật, và không coi 408 là lỗi", async () => {
    enableEnvironment();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ ok: false, description: "Conflict", error_code: 409 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const reconciler = startZaloLinkReconciler();
    await new Promise((resolve) => setTimeout(resolve, 80));
    await reconciler.close();

    // Lượt đầu chạy ngay, rồi lùi 1 giây — nên trong 80ms chỉ có đúng một lượt.
    expect(calls).toBe(1);
    expect(error).toHaveBeenCalled();
    for (const call of error.mock.calls) {
      expect(String(call[1])).not.toContain("1234567890123456789:secret");
    }
  });
});

describe("startZaloLinkReconciler", () => {
  it("tự tắt và ghi cảnh báo khi thiếu ZALO_BOT_TOKEN", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");

    await startZaloLinkReconciler().close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("ZALO_BOT_TOKEN"));
  });

  it("tự tắt khi ZALO_BOT_TOKEN sai định dạng, và KHÔNG in giá trị token", async () => {
    // Token thiếu dấu hai chấm ⇒ Zalo trả 404 cho mọi lệnh. Chạy vòng lặp chỉ
    // sinh ra 404 vô tận, che mất lỗi thật.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "test-only-fixture");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");

    await startZaloLinkReconciler().close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sai định dạng"));
    for (const call of warn.mock.calls) {
      expect(String(call[0])).not.toContain("test-only-fixture");
    }
  });

  it("tự tắt khi thiếu thông tin Supabase", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("ZALO_BOT_TOKEN", "123456:secret");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    await startZaloLinkReconciler().close();

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Supabase"));
  });
});
