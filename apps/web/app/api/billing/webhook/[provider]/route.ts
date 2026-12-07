import { NextResponse } from "next/server";
import { isPublicAccessPaused, PUBLIC_PAUSE_MESSAGE } from "../../../../../lib/public-access.js";
import { billingErrorResponse, BillingError, toBillingError } from "../../../../../lib/billing/errors.js";
import { verifyAndActivatePayment, verifyAndActivateSepayPayment, verifyWebhookSignature } from "../../../../../lib/billing/service.js";
import { getSepayIpnRoutes, getSepaySecretKey, parseSepayNotification, resolveSepayIpnRoute, verifySepaySecretKey } from "../../../../../lib/billing/sepay.js";
import { notify1GiaoVienPaidOrder } from "../../../../../lib/billing/telegram.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function forwardSepayIpn(rawBody: string, secret: string, target: string): Promise<void> {
  const response = await fetch(target, {
    method: "POST",
    headers: { "content-type": "application/json", "x-secret-key": secret },
    body: rawBody,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new BillingError("BILLING_SCHEMA_UNAVAILABLE", "Endpoint IPN đích không xác nhận giao dịch.", { status: response.status });
}

export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  if (isPublicAccessPaused()) {
    return NextResponse.json({ error: { code: "BILLING_CLOSED", message: PUBLIC_PAUSE_MESSAGE } }, { status: 410, headers: { "cache-control": "no-store" } });
  }
  const provider = (await params).provider.trim().toLowerCase();
  const rawBody = await request.text();

  if (provider === "sepay") {
    const authorization = request.headers.get("authorization");
    const bearer = authorization?.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : null;
    const providedSecret = request.headers.get("x-secret-key") ?? bearer;
    const configuredSecret = getSepaySecretKey();
    if (!verifySepaySecretKey(providedSecret, configuredSecret)) {
      return NextResponse.json({ error: { code: "PAYMENT_SIGNATURE_INVALID", message: "Chữ ký SePay không hợp lệ." } }, { status: 401 });
    }
    let body: unknown;
    try { body = JSON.parse(rawBody); } catch { return NextResponse.json({ success: true, ignored: true }); }
    const parsed = parseSepayNotification(body);
    if (!parsed) return NextResponse.json({ success: true, ignored: true }, { headers: { "cache-control": "no-store" } });
    const routes = getSepayIpnRoutes();
    if (routes.error) {
      console.error("POST /api/billing/webhook/sepay route registry failed", { code: "BILLING_SCHEMA_UNAVAILABLE" });
      return NextResponse.json(billingErrorResponse(new BillingError("BILLING_SCHEMA_UNAVAILABLE", "Cấu hình định tuyến IPN SePay không hợp lệ.")), { status: 503 });
    }
    const route = resolveSepayIpnRoute(parsed.invoiceNumber);
    if (!route) {
      return NextResponse.json({ success: true, ignored: true, reason: "UNKNOWN_INVOICE_NAMESPACE" }, { headers: { "cache-control": "no-store" } });
    }
    if (route.target === "forward") {
      try {
        await forwardSepayIpn(rawBody, configuredSecret!, route.url);
        return NextResponse.json({ success: true, routed: route.prefix }, { headers: { "cache-control": "no-store" } });
      } catch (error) {
        const resolved = toBillingError(error);
        console.error("POST /api/billing/webhook/sepay forward route failed", { code: resolved.code });
        return NextResponse.json(billingErrorResponse(resolved), { status: 502 });
      }
    }
    try {
      const result = await verifyAndActivateSepayPayment(parsed);
      if (result.activated === true) {
        const order = parsed.payload.order;
        const description = order && typeof order === "object" && !Array.isArray(order) && typeof (order as Record<string, unknown>).order_description === "string"
          ? (order as Record<string, unknown>).order_description as string
          : null;
        try {
          await notify1GiaoVienPaidOrder({
            invoiceNumber: parsed.invoiceNumber,
            amount: parsed.amount,
            currency: parsed.currency,
            providerEventId: parsed.providerEventId,
            providerTransactionId: parsed.providerTransactionId,
            paidAt: parsed.paidAt,
            description,
          });
        } catch {
          console.error("POST /api/billing/webhook/sepay Telegram notification failed", {
            code: "TELEGRAM_SEND_FAILED",
            invoiceNumber: parsed.invoiceNumber,
          });
        }
      }
      return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      const resolved = toBillingError(error);
      if (resolved.status >= 500) console.error("POST /api/billing/webhook/sepay failed", { code: resolved.code });
      return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
    }
  }

  const signature = request.headers.get("x-billing-signature") ?? request.headers.get("x-webhook-signature");
  if (!(await verifyWebhookSignature(rawBody, signature))) return NextResponse.json({ error: { code: "PAYMENT_SIGNATURE_INVALID", message: "Chữ ký thanh toán không hợp lệ." } }, { status: 401 });
  let body: unknown;
  try { body = JSON.parse(rawBody); } catch { return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Payload thanh toán không hợp lệ." } }, { status: 400 }); }
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const eventId = typeof source.event_id === "string" ? source.event_id : typeof source.id === "string" ? source.id : null;
  const orderId = typeof source.order_id === "string" ? source.order_id : typeof source.billing_order_id === "string" ? source.billing_order_id : null;
  const transactionId = typeof source.transaction_id === "string" ? source.transaction_id : null;
  const eventType = typeof source.event_type === "string" ? source.event_type : typeof source.status === "string" ? source.status : "UNKNOWN";
  const amount = Number(source.amount);
  const currency = typeof source.currency === "string" ? source.currency.toUpperCase() : "";
  if (!eventId || !orderId || !Number.isSafeInteger(amount) || amount < 0 || !currency || (source.paid_at !== undefined && (typeof source.paid_at !== "string" || Number.isNaN(new Date(source.paid_at).valueOf()))) || !eventType || eventType === "UNKNOWN") return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Thiếu thông tin sự kiện thanh toán." } }, { status: 400 });
  try {
    const result = await verifyAndActivatePayment({ provider, providerEventId: eventId, providerTransactionId: transactionId, orderId, eventType, amount, currency, payload: source, paidAt: typeof source.paid_at === "string" ? source.paid_at : null });
    if (result.error === "PAYMENT_AMOUNT_MISMATCH") throw new BillingError("PAYMENT_AMOUNT_MISMATCH", "Số tiền thanh toán không khớp đơn hàng.");
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const resolved = toBillingError(error);
    if (resolved.status >= 500) console.error("POST /api/billing/webhook failed", { provider, code: resolved.code });
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
}
