import { afterEach, describe, expect, it, vi } from "vitest";
import { format1GiaoVienPaidOrderMessage, notify1GiaoVienPaidOrder } from "../lib/billing/telegram.js";

describe("1GIAOVIEN Telegram notifier", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("formats a paid order in the compact order alert layout", () => {
    const message = format1GiaoVienPaidOrderMessage({
      invoiceNumber: "1GV_TEST_001",
      amount: 249000,
      currency: "VND",
      providerEventId: "event-1",
      providerTransactionId: "txn-1",
      paidAt: "2026-09-07T10:20:30.000Z",
      description: "1GIAOVIEN - Pro - Theo thang",
    });

    expect(message).toBe([
      "✅ ĐƠN HÀNG MỚI!",
      "👉 Số tiền: 249.000 VND",
      "--------",
      "- Đơn hàng: 1GV_TEST_001",
      "- Gói: Pro",
      "- Thời gian: 07/09/2026, 17:20:30",
    ].join("\n"));
  });

  it("extracts the plan after 1GIAOVIEN for dash variants", () => {
    const message = format1GiaoVienPaidOrderMessage({
      invoiceNumber: "1GV_TEST_001",
      amount: 249000,
      currency: "VND",
      providerEventId: "event-1",
      providerTransactionId: null,
      paidAt: "2026-09-07T10:20:30.000Z",
      description: "1GIAOVIEN – Standard – Theo tháng",
    });

    expect(message).toContain("- Gói: Standard");
  });

  it("skips cleanly when Telegram secrets are not configured", async () => {
    const result = await notify1GiaoVienPaidOrder({ invoiceNumber: "1GV_TEST_001", amount: 249000, currency: "VND", providerEventId: "event-1", providerTransactionId: null, paidAt: null, description: null });
    expect(result).toEqual({ sent: false, reason: "NOT_CONFIGURED" });
  });

  it("posts one message to the configured chat", async () => {
    vi.stubEnv("TELEGRAM_1GV_BOT_TOKEN", "test-token");
    vi.stubEnv("TELEGRAM_1GV_CHAT_ID", "-5302934782");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 }));

    const result = await notify1GiaoVienPaidOrder({ invoiceNumber: "1GV_TEST_002", amount: 99000, currency: "VND", providerEventId: "event-2", providerTransactionId: "txn-2", paidAt: "2026-09-07T10:20:30.000Z", description: "1GIAOVIEN - Lite - Theo thang" });

    expect(result).toEqual({ sent: true });
    expect(fetchMock).toHaveBeenCalledWith("https://api.telegram.org/bottest-token/sendMessage", expect.objectContaining({ method: "POST" }));
    const request = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({ chat_id: "-5302934782" });
  });

  it("fails closed when Telegram rejects the message", async () => {
    vi.stubEnv("TELEGRAM_1GV_BOT_TOKEN", "test-token");
    vi.stubEnv("TELEGRAM_1GV_CHAT_ID", "-5302934782");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: false, description: "Forbidden" }), { status: 403 }));

    await expect(notify1GiaoVienPaidOrder({ invoiceNumber: "1GV_TEST_003", amount: 99000, currency: "VND", providerEventId: "event-3", providerTransactionId: null, paidAt: null, description: null })).rejects.toThrow("Telegram notification failed");
  });
});
