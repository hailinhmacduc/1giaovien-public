import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatFeedbackTelegramMessage,
  sendFeedbackToTelegram,
  summarizeUserAgent,
  type FeedbackTelegramInput,
} from "../lib/feedback/feedback-telegram.js";

const BASE: FeedbackTelegramInput = {
  code: "GY-2026-0142",
  kind: "bug",
  severity: "blocking",
  ideaKind: null,
  area: "Soạn giáo án",
  title: "Bấm Tạo giáo án bằng AI thì quay vòng mãi",
  body: "Em vào lớp 6A1 môn Ngữ văn, chờ 2 phút thì báo Không tạo được kế hoạch.",
  contact: "0900 000 000",
  pagePath: "/lessons/new",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  viewport: "1920×1080",
  userName: "Cô Khánh Vy",
  userEmail: "co.vy@example.com",
  userPlan: "pro",
  attachmentCount: 1,
  createdAt: new Date("2026-09-30T08:24:00.000Z"),
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("formatFeedbackTelegramMessage", () => {
  it("báo lỗi kèm chỗ gặp và thiết bị để đội ngũ lần ra lỗi", () => {
    const message = formatFeedbackTelegramMessage(BASE);

    expect(message).toContain("GÓP Ý MỚI · BÁO LỖI · Không dùng được");
    expect(message).toContain("Chỗ gặp: Soạn giáo án (/lessons/new)");
    expect(message).toContain("Thiết bị: Chrome 141 · Windows · 1920×1080");
    expect(message).toContain("Giáo viên: Cô Khánh Vy · co.vy@example.com · Gói pro");
    expect(message).toContain("Liên hệ lại: 0900 000 000 (Zalo)");
    expect(message).toContain("Mã: GY-2026-0142 · 30/09/2026, 15:24");
  });

  it("đề xuất bỏ hẳn chỗ gặp và thiết bị — hai dòng đó chỉ làm nhiễu", () => {
    const message = formatFeedbackTelegramMessage({
      ...BASE,
      kind: "idea",
      severity: null,
      ideaKind: "new_feature",
      area: null,
      title: "In nhiều giáo án một lượt",
    });

    expect(message).toContain("GÓP Ý MỚI · ĐỀ XUẤT · Thêm chức năng mới");
    expect(message).toContain("Đề xuất: In nhiều giáo án một lượt");
    expect(message).toContain("Mong muốn:");
    expect(message).not.toContain("Chỗ gặp:");
    expect(message).not.toContain("Thiết bị:");
  });

  it("góp ý khác chỉ có người gửi và nội dung, không có dòng liên hệ", () => {
    const message = formatFeedbackTelegramMessage({
      ...BASE,
      kind: "other",
      severity: null,
      area: null,
      title: null,
      contact: null,
      attachmentCount: 0,
    });

    expect(message).toContain("GÓP Ý MỚI · GÓP Ý KHÁC");
    expect(message).not.toContain("Tóm tắt:");
    expect(message).not.toContain("Liên hệ lại:");
    expect(message).toContain("Ảnh đính kèm: 0");
  });

  it("rút gọn User-Agent thay vì dán cả chuỗi vào nhóm chat", () => {
    expect(summarizeUserAgent(BASE.userAgent)).toBe("Chrome 141 · Windows");
    expect(summarizeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari 18 · iOS");
    expect(summarizeUserAgent(null)).toBeNull();
  });
});

describe("sendFeedbackToTelegram", () => {
  it("không gửi khi chưa khai chat id — tính năng coi như chưa bật", async () => {
    vi.stubEnv("TELEGRAM_1GV_BOT_TOKEN", "test-token");
    vi.stubEnv("TELEGRAM_FEEDBACK_CHAT_ID", "");
    const fetchMock = vi.spyOn(globalThis, "fetch");

    expect(await sendFeedbackToTelegram(BASE)).toEqual({ status: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dùng lại token bot đơn hàng nhưng gửi vào chat id góp ý", async () => {
    vi.stubEnv("TELEGRAM_1GV_BOT_TOKEN", "order-token");
    vi.stubEnv("TELEGRAM_FEEDBACK_CHAT_ID", "-100777");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 }));

    expect(await sendFeedbackToTelegram(BASE)).toEqual({ status: "sent", messageId: 42 });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.telegram.org/botorder-token/sendMessage");
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toMatchObject({ chat_id: "-100777" });
  });

  it("gửi thêm từng ảnh, và một ảnh hỏng không làm mất tin nhắn chữ", async () => {
    vi.stubEnv("TELEGRAM_FEEDBACK_BOT_TOKEN", "feedback-token");
    vi.stubEnv("TELEGRAM_FEEDBACK_CHAT_ID", "-100777");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, description: "PHOTO_INVALID_DIMENSIONS" }), { status: 200 }));

    const result = await sendFeedbackToTelegram(BASE, [
      { fileName: "loi.png", mimeType: "image/png", bytes: Buffer.from([1, 2, 3]) },
    ]);

    expect(result).toEqual({ status: "sent", messageId: 7 });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("https://api.telegram.org/botfeedback-token/sendPhoto");
  });

  it("Telegram trả HTTP 200 cho cả lỗi nghiệp vụ, nên đọc trường ok", async () => {
    vi.stubEnv("TELEGRAM_FEEDBACK_BOT_TOKEN", "feedback-token");
    vi.stubEnv("TELEGRAM_FEEDBACK_CHAT_ID", "-100777");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, description: "chat not found" }), { status: 200 }),
    );

    await expect(sendFeedbackToTelegram(BASE)).rejects.toThrow("chat not found");
  });
});
