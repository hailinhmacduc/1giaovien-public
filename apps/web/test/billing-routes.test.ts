import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serviceDb: { auth: { getUser: vi.fn() } },
  sessionDb: { auth: { getUser: vi.fn() } },
  quoteBilling: vi.fn(),
  createBillingOrder: vi.fn(),
  verifyWebhookSignature: vi.fn(),
  verifyAndActivatePayment: vi.fn(),
  verifyAndActivateSepayPayment: vi.fn(),
  notify1GiaoVienPaidOrder: vi.fn(),
  getOrderStatus: vi.fn(),
  publicCatalog: vi.fn(),
}));

vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: vi.fn(() => mocks.serviceDb) }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: vi.fn(() => mocks.sessionDb) }));
vi.mock("../lib/billing/service.js", () => ({
  quoteBilling: mocks.quoteBilling,
  createBillingOrder: mocks.createBillingOrder,
  verifyWebhookSignature: mocks.verifyWebhookSignature,
  verifyAndActivatePayment: mocks.verifyAndActivatePayment,
  verifyAndActivateSepayPayment: mocks.verifyAndActivateSepayPayment,
  getOrderStatus: mocks.getOrderStatus,
  publicCatalog: mocks.publicCatalog,
  checkoutIdempotencyKey: (value: string | null) => value?.trim() || "generated-key-1234",
}));
vi.mock("../lib/billing/telegram.js", () => ({ notify1GiaoVienPaidOrder: mocks.notify1GiaoVienPaidOrder }));

import { GET as getCatalog } from "../app/api/billing/catalog/route.js";
import { POST as postQuote } from "../app/api/billing/quote/route.js";
import { POST as postCheckout } from "../app/api/billing/checkout/route.js";
import { POST as postWebhook } from "../app/api/billing/webhook/[provider]/route.js";

function sepayRequest(invoiceNumber: string): Request {
  return new Request("http://localhost/api/billing/webhook/sepay", {
    method: "POST",
    headers: { "x-secret-key": "sepay-secret" },
    body: JSON.stringify({
      notification_type: "ORDER_PAID",
      order: { order_invoice_number: invoiceNumber, order_currency: "VND", order_amount: "199000.00" },
      transaction: { id: `sepay-${invoiceNumber}`, transaction_id: `txn-${invoiceNumber}`, transaction_status: "APPROVED", transaction_amount: "199000", transaction_currency: "VND" },
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.serviceDb.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.sessionDb.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.publicCatalog.mockReturnValue({ currency: "VND", recommended_plan: "PRO", plans: [] });
  mocks.quoteBilling.mockResolvedValue({ currency: "VND", plan_key: "PRO", billing_cycle: "MONTHLY", base_amount: 249000, discount_amount: 0, tax_amount: 0, final_amount: 249000, promo: null, plan_id: "plan-1", price_id: "price-1" });
  mocks.createBillingOrder.mockResolvedValue({ orderId: "order-1", status: "PENDING", checkoutUrl: null });
  mocks.verifyWebhookSignature.mockResolvedValue(true);
  mocks.verifyAndActivatePayment.mockResolvedValue({ ok: true, activated: true });
  mocks.verifyAndActivateSepayPayment.mockResolvedValue({ ok: true, activated: true, plan_key: "PRO" });
  mocks.notify1GiaoVienPaidOrder.mockResolvedValue({ sent: true });
});

afterEach(() => vi.unstubAllEnvs());

describe("billing API contracts", () => {
  it("serves catalog from the server-owned catalog", async () => {
    const response = await getCatalog();
    expect(response.status).toBe(200);
    expect(mocks.publicCatalog).toHaveBeenCalledOnce();
  });

  it("passes only plan, cycle and code to the authoritative quote service", async () => {
    const response = await postQuote(new Request("http://localhost/api/billing/quote", { method: "POST", body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY", promo_code: "TEACHER10", final_amount: 1 }) }));
    expect(response.status).toBe(200);
    expect(mocks.quoteBilling).toHaveBeenCalledWith(mocks.serviceDb, { planKey: "PRO", billingCycle: "MONTHLY", promoCode: "TEACHER10" }, "user-1");
  });

  it("creates checkout without accepting a client final amount", async () => {
    const response = await postCheckout(new Request("http://localhost/api/billing/checkout", { method: "POST", headers: { "Idempotency-Key": "client-key-1234" }, body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY", promo_code: "TEACHER10", final_amount: 1 }) }));
    expect(response.status).toBe(201);
    expect(mocks.createBillingOrder).toHaveBeenCalledWith(mocks.serviceDb, "user-1", { planKey: "PRO", billingCycle: "MONTHLY", promoCode: "TEACHER10", idempotencyKey: "client-key-1234" });
  });

  it("requires an idempotency key before creating a provider order", async () => {
    const response = await postCheckout(new Request("http://localhost/api/billing/checkout", { method: "POST", body: JSON.stringify({ plan_key: "PRO", billing_cycle: "MONTHLY" }) }));
    expect(response.status).toBe(400);
    expect(mocks.createBillingOrder).not.toHaveBeenCalled();
  });

  it("rejects a webhook with an invalid signature before parsing or activation", async () => {
    mocks.verifyWebhookSignature.mockResolvedValue(false);
    const response = await postWebhook(new Request("http://localhost/api/billing/webhook/manual", { method: "POST", headers: { "x-billing-signature": "bad" }, body: "{}" }), { params: Promise.resolve({ provider: "manual" }) });
    expect(response.status).toBe(401);
    expect(mocks.verifyAndActivatePayment).not.toHaveBeenCalled();
  });

  it("forwards a verified webhook and leaves duplicate handling to the transaction service", async () => {
    const response = await postWebhook(new Request("http://localhost/api/billing/webhook/manual", { method: "POST", headers: { "x-billing-signature": "good" }, body: JSON.stringify({ event_id: "evt-1", order_id: "order-1", transaction_id: "txn-1", event_type: "PAID", amount: 249000, currency: "VND" }) }), { params: Promise.resolve({ provider: "manual" }) });
    expect(response.status).toBe(200);
    expect(mocks.verifyAndActivatePayment).toHaveBeenCalledWith(expect.objectContaining({ provider: "manual", providerEventId: "evt-1", orderId: "order-1", amount: 249000, currency: "VND" }));
  });

  it("routes a SePay 1giaovien invoice to the local activation service", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    const response = await postWebhook(new Request("http://localhost/api/billing/webhook/sepay", {
      method: "POST",
      headers: { "x-secret-key": "sepay-secret" },
      body: JSON.stringify({
        notification_type: "ORDER_PAID",
        order: { order_invoice_number: "1GV_TEST_001", order_currency: "VND", order_amount: "249000.00" },
        transaction: { id: "sepay-event-1", transaction_id: "sepay-txn-1", transaction_status: "APPROVED", transaction_amount: "249000", transaction_currency: "VND" },
      }),
    }), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(200);
    expect(mocks.verifyAndActivateSepayPayment).toHaveBeenCalledWith(expect.objectContaining({ invoiceNumber: "1GV_TEST_001", amount: 249000 }));
    expect(mocks.notify1GiaoVienPaidOrder).toHaveBeenCalledWith(expect.objectContaining({ invoiceNumber: "1GV_TEST_001", amount: 249000 }));
  });

  it("does not notify Telegram for a duplicate activation", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    mocks.verifyAndActivateSepayPayment.mockResolvedValue({ ok: true, duplicate: true });
    const response = await postWebhook(new Request("http://localhost/api/billing/webhook/sepay", {
      method: "POST",
      headers: { "x-secret-key": "sepay-secret" },
      body: JSON.stringify({
        notification_type: "ORDER_PAID",
        order: { order_invoice_number: "1GV_TEST_DUPLICATE", order_currency: "VND", order_amount: "249000.00" },
        transaction: { id: "sepay-event-duplicate", transaction_id: "sepay-txn-duplicate", transaction_status: "APPROVED", transaction_amount: "249000", transaction_currency: "VND" },
      }),
    }), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(200);
    expect(mocks.notify1GiaoVienPaidOrder).not.toHaveBeenCalled();
  });

  it("routes a legacy Zalo invoice without activating a 1giaovien order", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    vi.stubEnv("LEGACY_ZALO_IPN_URL", "https://example.test/api/payment/ipn");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const response = await postWebhook(new Request("http://localhost/api/billing/webhook/sepay", {
      method: "POST",
      headers: { "x-secret-key": "sepay-secret" },
      body: JSON.stringify({
        notification_type: "ORDER_PAID",
        order: { order_invoice_number: "ZGM_TEST_001", order_currency: "VND", order_amount: "199000.00" },
        transaction: { id: "sepay-event-2", transaction_amount: "199000", transaction_currency: "VND" },
      }),
    }), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(200);
    expect(mocks.verifyAndActivateSepayPayment).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith("https://example.test/api/payment/ipn", expect.objectContaining({ method: "POST" }));
    fetchMock.mockRestore();
  });

  it("closes the retired SePay endpoint without forwarding or activating signed invoices", async () => {
    vi.stubEnv("ONEGIAOVIEN_LANDING_ONLY", "true");
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    vi.stubEnv("SEPAY_IPN_ROUTES", JSON.stringify([
      { prefix: "ZGM_", target: "forward", url: "https://example.test/api/payment/ipn" },
    ]));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    try {
      const params = Promise.resolve({ provider: "sepay" });
      for (const invoice of ["1GV_TEST_PAUSED", "ZGM_TEST_PAUSED"]) {
        const response = await postWebhook(sepayRequest(invoice), { params });
        expect(response.status).toBe(410);
        expect((await response.json()).error.code).toBe("BILLING_CLOSED");
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(mocks.verifyAndActivateSepayPayment).not.toHaveBeenCalled();
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("forwards a configured future product invoice without local activation", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    vi.stubEnv("SEPAY_IPN_ROUTES", JSON.stringify([
      { prefix: "APP_", target: "forward", url: "https://future.example/ipn" },
    ]));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const response = await postWebhook(sepayRequest("APP_TEST_001"), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith("https://future.example/ipn", expect.objectContaining({ method: "POST" }));
    expect(mocks.verifyAndActivateSepayPayment).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("returns 502 when a configured downstream route rejects the notification", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    vi.stubEnv("SEPAY_IPN_ROUTES", JSON.stringify([
      { prefix: "APP_", target: "forward", url: "https://future.example/ipn" },
    ]));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("failed", { status: 503 }));
    const response = await postWebhook(sepayRequest("APP_TEST_002"), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(502);
    fetchMock.mockRestore();
  });

  it("does not activate or forward an unknown invoice namespace", async () => {
    vi.stubEnv("SEPAY_SECRET_KEY", "sepay-secret");
    const response = await postWebhook(sepayRequest("UNKNOWN_001"), { params: Promise.resolve({ provider: "sepay" }) });
    expect(response.status).toBe(200);
    expect(mocks.verifyAndActivateSepayPayment).not.toHaveBeenCalled();
  });
});
