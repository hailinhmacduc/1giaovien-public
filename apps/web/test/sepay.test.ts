import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSepayCheckout,
  classifySepayInvoice,
  createSepayInvoiceReference,
  getSepayIpnRoutes,
  parseSepayAmount,
  parseSepayNotification,
  resolveSepayIpnRoute,
  verifySepaySecretKey,
} from "../lib/billing/sepay.js";

describe("SePay adapter", () => {
  beforeEach(() => {
    vi.stubEnv("SEPAY_MERCHANT_ID", "SP-LIVE-TEST");
    vi.stubEnv("SEPAY_SECRET_KEY", "secret-key");
    vi.stubEnv("SEPAY_CALLBACK_BASE_URL", "https://1giaovien.example");
    vi.stubEnv("SEPAY_ENV", "sandbox");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("creates a distinct 1giaovien invoice namespace", () => {
    expect(createSepayInvoiceReference(1_757_000_000_000)).toMatch(/^1GV_[A-Z0-9]+_[A-Z0-9]{6}$/u);
    expect(classifySepayInvoice("1GV_ABC_123")).toBe("1GIAOVIEN");
    expect(classifySepayInvoice("ZGM_ABC_123")).toBe("ZALO");
    expect(classifySepayInvoice("INV_ABC")).toBe("UNKNOWN");
  });

  it("uses the built-in local and legacy fallback routes when no registry is configured", () => {
    vi.stubEnv("SEPAY_IPN_ROUTES", "");
    vi.stubEnv("LEGACY_ZALO_IPN_URL", "https://example.test/api/payment/ipn");
    expect(getSepayIpnRoutes()).toEqual({
      error: null,
      routes: [
        { prefix: "1GV_", target: "local_1giaovien" },
        { prefix: "ZGM_", target: "forward", url: "https://example.test/api/payment/ipn" },
      ],
    });
  });

  it("resolves a configured future product route by case-insensitive prefix", () => {
    vi.stubEnv("SEPAY_IPN_ROUTES", JSON.stringify([
      { prefix: "ABC_", target: "forward", url: "https://example.com/api/payment/ipn" },
    ]));
    expect(resolveSepayIpnRoute("abc_order_1")).toEqual({
      prefix: "ABC_", target: "forward", url: "https://example.com/api/payment/ipn",
    });
  });

  it("rejects duplicate prefixes and unsafe forward URLs", () => {
    vi.stubEnv("SEPAY_IPN_ROUTES", JSON.stringify([
      { prefix: "ABC_", target: "forward", url: "http://example.com/ipn" },
      { prefix: "abc_", target: "forward", url: "https://example.com/other" },
    ]));
    expect(getSepayIpnRoutes().routes).toEqual([]);
    expect(getSepayIpnRoutes().error).toMatch(/route|prefix|URL/i);
  });

  it("builds the signed Checkout form with SePay's documented field order", () => {
    const checkout = buildSepayCheckout({ orderId: "00000000-0000-4000-8000-000000000001", invoiceNumber: "1GV_TEST_001", amount: 249000, planName: "Pro", billingCycle: "MONTHLY", customerId: "user-1" });
    expect(checkout?.url).toBe("https://pay-sandbox.sepay.vn/v1/checkout/init");
    const fields = checkout!.fields;
    const signed = [
      "order_amount", "merchant", "currency", "operation", "order_description", "order_invoice_number", "customer_id", "payment_method", "success_url", "error_url", "cancel_url",
    ].map((key) => `${key}=${fields[key]}`).join(",");
    expect(fields.signature).toBe(createHmac("sha256", "secret-key").update(signed).digest("base64"));
    expect(JSON.parse(fields.custom_data!)).toMatchObject({ product: "1GIAOVIEN", orderId: "00000000-0000-4000-8000-000000000001" });
  });

  it("normalizes ORDER_PAID and raw transaction payloads without trusting descriptions", () => {
    const parsed = parseSepayNotification({
      timestamp: 1757058220,
      notification_type: "ORDER_PAID",
      order: { id: "sepay-order", order_id: "SP-1", order_status: "CAPTURED", order_currency: "VND", order_amount: "249000.00", order_invoice_number: "1GV_TEST_001" },
      transaction: { id: "event-1", payment_method: "BANK_TRANSFER", transaction_id: "txn-1", transaction_status: "APPROVED", transaction_amount: "249000", transaction_currency: "VND" },
    });
    expect(parsed).toMatchObject({ invoiceNumber: "1GV_TEST_001", providerEventId: "event-1", providerTransactionId: "txn-1", eventType: "PAID", amount: 249000, currency: "VND" });

    const raw = parseSepayNotification({ id: "bank-event-1", gateway: "VCB", transactionContent: "Thanh toan 1GV_TEST_002", amount: 149000, currency: "VND", referenceNumber: "bank-txn" });
    expect(raw).toMatchObject({ invoiceNumber: "1GV_TEST_002", providerEventId: "bank-event-1", amount: 149000, eventType: "PAID" });
    expect(parseSepayNotification({ notification_type: "ORDER_PAID", order: { order_invoice_number: "1GV_TEST_003", order_amount: "100000" }, transaction: { id: "event-2", transaction_amount: "99000", transaction_currency: "VND" } })).toBeNull();
  });

  it("uses SePay's Unix notification timestamp instead of treating its timezone-less transaction date as UTC", () => {
    const parsed = parseSepayNotification({
      timestamp: 1_788_608_123,
      notification_type: "ORDER_PAID",
      order: { order_invoice_number: "1GV_TEST_TIMEZONE", order_currency: "VND", order_amount: "99000.00" },
      transaction: {
        id: "event-timezone",
        transaction_status: "APPROVED",
        transaction_amount: "99000",
        transaction_currency: "VND",
        transaction_date: "2026-09-05 18:35:24",
      },
    });

    expect(parsed?.paidAt).toBe("2026-09-05T11:35:23.000Z");
  });

  it("accepts only the configured secret and integer VND amounts", () => {
    expect(verifySepaySecretKey("secret-key")).toBe(true);
    expect(verifySepaySecretKey("wrong")).toBe(false);
    expect(parseSepayAmount("100000.00")).toBe(100000);
    expect(parseSepayAmount("100000.50")).toBeNull();
  });
});
