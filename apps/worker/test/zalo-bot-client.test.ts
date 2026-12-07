import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isValidZaloBotTokenShape,
  LONG_POLL_TIMEOUT_SECONDS,
  ZaloBotClient,
  ZaloBotError,
  ZALO_TEXT_MESSAGE_EVENT,
} from "../src/zalo-bot-client.js";

const TOKEN = "1234567890123456789:super-secret-bot-token";

interface Call { url: string; body: unknown }

/** Mọi phản hồi của Zalo đều là HTTP 200; sự thật nằm trong thân JSON. */
const envelope = (payload: unknown): Response =>
  new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });

function harness(respond: (url: string) => Response) {
  const calls: Call[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return respond(url);
  };
  return { calls, client: new ZaloBotClient(TOKEN, fakeFetch) };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("base URL", () => {
  it("mặc định là host chính thức bot-api.zaloplatforms.com", async () => {
    const test = harness(() => envelope({ ok: true, result: {}, error_code: 0 }));

    await test.client.getMe();

    expect(test.calls[0]!.url).toBe(`https://bot-api.zaloplatforms.com/bot${TOKEN}/getMe`);
  });

  it("đổi được bằng ZALO_BOT_API_BASE, vì tài liệu Zalo đã từng ghi sai host", async () => {
    vi.stubEnv("ZALO_BOT_API_BASE", "https://bot-api.zapps.me");
    const test = harness(() => envelope({ ok: true, result: {}, error_code: 0 }));

    await test.client.getMe();

    expect(test.calls[0]!.url).toBe(`https://bot-api.zapps.me/bot${TOKEN}/getMe`);
  });
});

describe("isValidZaloBotTokenShape", () => {
  it("đòi dạng <botId>:<secret>", () => {
    expect(isValidZaloBotTokenShape("1234567890123456789:ABC-DEF1234ghIkl")).toBe(true);
    // Thiếu dấu hai chấm ⇒ Zalo trả 404 cho mọi lệnh, chạy vòng lặp là vô ích.
    expect(isValidZaloBotTokenShape("1234567890123456789ABCDEF")).toBe(false);
  });
});

describe("ZaloBotClient.sendMessage", () => {
  it("gọi đúng URL và thân { chat_id, text }", async () => {
    const test = harness(() => envelope({
      ok: true, result: { message_id: "635caa65d2d5458c1cc3", date: 1788890040589 }, error_code: 0,
    }));

    await test.client.sendMessage("ab203644a2074b591216", "Xin chào");

    expect(test.calls).toHaveLength(1);
    expect(test.calls[0]!.url).toBe(`https://bot-api.zaloplatforms.com/bot${TOKEN}/sendMessage`);
    expect(test.calls[0]!.body).toEqual({ chat_id: "ab203644a2074b591216", text: "Xin chào" });
  });

  it("cắt text dài hơn 2000 ký tự trước khi gửi", async () => {
    const test = harness(() => envelope({ ok: true, result: {}, error_code: 0 }));

    await test.client.sendMessage("chat-1", "x".repeat(2500));

    expect((test.calls[0]!.body as { text: string }).text).toHaveLength(2000);
  });

  it("ném lỗi khi thân JSON nói ok:false, dù HTTP vẫn 200", async () => {
    // Kiểm theo response.ok của fetch là SAI hoàn toàn ở API này.
    const test = harness(() => envelope({ ok: false, description: "Unauthorized", error_code: 401 }));

    const error = await test.client.sendMessage("chat-1", "Xin chào").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ZaloBotError);
    expect((error as ZaloBotError).status).toBe(401);
    expect((error as ZaloBotError).message).not.toContain(TOKEN);
  });
});

describe("ZaloBotClient.getUpdates", () => {
  it("chuẩn hoá một update thật của Zalo", async () => {
    // Payload nguyên văn đo được từ máy chủ thật.
    const test = harness(() => envelope({
      ok: true,
      result: {
        message: {
          chat: { id: "ab203644a2074b591216", chat_type: "PRIVATE" },
          text: "Xin chào",
          message_id: "42ad18cb6f7bf822a16d",
          date: 1788890013848,
          from: { id: "ab203644a2074b591216", is_bot: false, display_name: "Hải Linh" },
        },
        event_name: "message.text.received",
      },
      error_code: 0,
    }));

    const update = await test.client.getUpdates();

    expect(test.calls[0]!.url).toBe(`https://bot-api.zaloplatforms.com/bot${TOKEN}/getUpdates`);
    // Không có `offset`: API này không có con trỏ, đọc là mất.
    expect(test.calls[0]!.body).toEqual({ timeout: LONG_POLL_TIMEOUT_SECONDS });
    expect(update).toEqual({
      messageId: "42ad18cb6f7bf822a16d",
      chatId: "ab203644a2074b591216",
      text: "Xin chào",
      eventName: ZALO_TEXT_MESSAGE_EVENT,
    });
  });

  it("error_code 408 nghĩa là KHÔNG CÓ TIN, trả null chứ không ném lỗi", async () => {
    // Điểm dễ sai nhất của cả nhiệm vụ: 408 là trạng thái bình thường của
    // long-poll. Ném lỗi ở đây sẽ sinh một dòng log lỗi mỗi 25 giây suốt ngày
    // trong khi hệ thống hoàn toàn khoẻ mạnh, che mất lỗi thật.
    const test = harness(() => envelope({ ok: false, description: "Request timeout", error_code: 408 }));

    await expect(test.client.getUpdates(1)).resolves.toBeNull();
  });

  it("gửi đúng timeout được yêu cầu", async () => {
    const test = harness(() => envelope({ ok: false, description: "Request timeout", error_code: 408 }));

    await test.client.getUpdates(25);

    expect(test.calls[0]!.body).toEqual({ timeout: 25 });
  });

  it("không ném lỗi khi update thiếu message", async () => {
    const test = harness(() => envelope({ ok: true, result: {}, error_code: 0 }));

    await expect(test.client.getUpdates(1)).resolves.toBeNull();
  });

  it("vẫn trả về sự kiện không phải tin nhắn văn bản, để nơi gọi tự lọc", async () => {
    const test = harness(() => envelope({
      ok: true,
      result: { message: { chat: { id: "chat-9" }, message_id: "m9" }, event_name: "message.image.received" },
      error_code: 0,
    }));

    expect(await test.client.getUpdates(1)).toEqual({
      messageId: "m9", chatId: "chat-9", text: null, eventName: "message.image.received",
    });
  });

  it("ném ZaloBotError cho lỗi thật, và thông điệp KHÔNG chứa token", async () => {
    const test = harness(() => envelope({ ok: false, description: "Conflict", error_code: 409 }));

    const error = await test.client.getUpdates(1).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ZaloBotError);
    expect((error as ZaloBotError).status).toBe(409);
    expect((error as ZaloBotError).message).not.toContain(TOKEN);
    expect(String(error)).not.toContain(TOKEN);
  });

  it("để lọt AbortError ra ngoài để vòng lặp phân biệt với lỗi mạng thật", async () => {
    const abort: typeof fetch = async () => {
      throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
    };
    const client = new ZaloBotClient(TOKEN, abort);

    const error = await client.getUpdates(1).catch((caught: unknown) => caught);

    expect((error as Error).name).toBe("AbortError");
    expect(error).not.toBeInstanceOf(ZaloBotError);
  });
});

describe("ZaloBotClient khi request hỏng ở tầng vận chuyển", () => {
  it("ném ZaloBotError không kèm token cho lỗi HTTP", async () => {
    const test = harness(() => new Response(`unauthorized for bot${TOKEN}`, { status: 502 }));

    const error = await test.client.getMe().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ZaloBotError);
    expect((error as ZaloBotError).status).toBe(502);
    expect((error as ZaloBotError).message).not.toContain(TOKEN);
  });

  it("nuốt lỗi mạng gốc vì Node đính nguyên URL có token vào message", async () => {
    const failing: typeof fetch = async () => {
      throw new Error(`request to https://bot-api.zaloplatforms.com/bot${TOKEN}/getMe failed`);
    };
    const client = new ZaloBotClient(TOKEN, failing);

    const error = await client.getMe().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ZaloBotError);
    expect((error as ZaloBotError).message).not.toContain(TOKEN);
  });
});

describe("ZaloBotClient.getMe", () => {
  it("chuẩn hoá tên bot về { ok, name } từ phản hồi thật", async () => {
    const test = harness(() => envelope({
      ok: true,
      result: {
        id: "1234567890123456789", account_name: "bot.TestOnly1", account_type: "BASIC",
        can_join_groups: true, display_name: "Bot 1Giaovien",
      },
      error_code: 0,
    }));

    expect(await test.client.getMe()).toEqual({ ok: true, name: "Bot 1Giaovien" });
  });
});
