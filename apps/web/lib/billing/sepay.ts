import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const SEPAY_INVOICE_PREFIX = "1GV_";
export const LEGACY_ZALO_INVOICE_PREFIX = "ZGM_";

const SIGNED_FIELDS = [
  "order_amount",
  "merchant",
  "currency",
  "operation",
  "order_description",
  "order_invoice_number",
  "customer_id",
  "payment_method",
  "success_url",
  "error_url",
  "cancel_url",
] as const;

type RecordLike = Record<string, unknown>;

export type SepayInvoiceKind = "1GIAOVIEN" | "ZALO" | "UNKNOWN";

export type SepayIpnRoute =
  | { prefix: string; target: "local_1giaovien" }
  | { prefix: string; target: "forward"; url: string };

export interface SepayIpnRoutesResult {
  routes: readonly SepayIpnRoute[];
  error: string | null;
}

export interface SepayPaymentNotification {
  invoiceNumber: string;
  providerEventId: string;
  providerTransactionId: string | null;
  eventType: "PAID" | "FAILED";
  amount: number;
  currency: string;
  payload: RecordLike;
  paidAt: string | null;
}

function isRecord(value: unknown): value is RecordLike {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** SePay sends order amounts as either integers or strings with `.00`. */
export function parseSepayAmount(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const normalized = value.trim().replaceAll(",", "");
  if (!/^\d+(?:\.0+)?$/u.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

export function classifySepayInvoice(invoiceNumber: string): SepayInvoiceKind {
  const normalized = invoiceNumber.trim().toUpperCase();
  if (normalized.startsWith(SEPAY_INVOICE_PREFIX)) return "1GIAOVIEN";
  if (normalized.startsWith(LEGACY_ZALO_INVOICE_PREFIX)) return "ZALO";
  return "UNKNOWN";
}

const SEPAY_IPN_PREFIX_PATTERN = /^[A-Z0-9][A-Z0-9_]{1,31}_$/u;

function isUnsafeForwardHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (normalized === "localhost" || normalized.endsWith(".local")) return true;
  const version = isIP(normalized);
  if (version === 6) return normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb");
  if (version !== 4) return false;
  const octets = normalized.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return true;
  const first = octets[0] ?? -1;
  const second = octets[1] ?? -1;
  return first === 0 || first === 10 || first === 127 || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

function normalizeForwardUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash || isUnsafeForwardHostname(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseRouteEntry(value: unknown, index: number): SepayIpnRoute {
  if (!isRecord(value)) throw new Error(`Invalid SePay IPN route at index ${index}.`);
  const prefix = stringValue(value.prefix)?.toUpperCase();
  if (!prefix || !SEPAY_IPN_PREFIX_PATTERN.test(prefix)) throw new Error(`Invalid SePay IPN route prefix at index ${index}.`);
  const target = stringValue(value.target)?.toLowerCase();
  if (target === "local_1giaovien") return { prefix, target };
  if (target !== "forward") throw new Error(`Invalid SePay IPN route target at index ${index}.`);
  const url = normalizeForwardUrl(value.url);
  if (!url) throw new Error(`Invalid SePay IPN route URL at index ${index}.`);
  return { prefix, target, url };
}

function fallbackSepayIpnRoutes(): SepayIpnRoutesResult {
  const routes: SepayIpnRoute[] = [{ prefix: SEPAY_INVOICE_PREFIX, target: "local_1giaovien" }];
  const legacyUrl = process.env.LEGACY_ZALO_IPN_URL?.trim();
  if (legacyUrl) {
    const url = normalizeForwardUrl(legacyUrl);
    if (!url) return { routes: [], error: "Invalid LEGACY_ZALO_IPN_URL." };
    routes.push({ prefix: LEGACY_ZALO_INVOICE_PREFIX, target: "forward", url });
  }
  return { routes, error: null };
}

export function getSepayIpnRoutes(): SepayIpnRoutesResult {
  const raw = process.env.SEPAY_IPN_ROUTES?.trim();
  if (!raw) return fallbackSepayIpnRoutes();

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("SEPAY_IPN_ROUTES must be a JSON array.");
    const routes = parsed.map(parseRouteEntry);
    const prefixes = new Set<string>();
    for (const route of routes) {
      if (prefixes.has(route.prefix)) throw new Error(`Duplicate SePay IPN route prefix ${route.prefix}.`);
      prefixes.add(route.prefix);
    }

    const localRoute = routes.find((route) => route.prefix === SEPAY_INVOICE_PREFIX);
    if (localRoute && localRoute.target !== "local_1giaovien") throw new Error("The 1GV_ route must target local_1giaovien.");
    if (!localRoute) routes.unshift({ prefix: SEPAY_INVOICE_PREFIX, target: "local_1giaovien" });

    if (!prefixes.has(LEGACY_ZALO_INVOICE_PREFIX)) {
      const legacyUrl = process.env.LEGACY_ZALO_IPN_URL?.trim();
      if (legacyUrl) {
        const url = normalizeForwardUrl(legacyUrl);
        if (!url) throw new Error("Invalid LEGACY_ZALO_IPN_URL.");
        routes.push({ prefix: LEGACY_ZALO_INVOICE_PREFIX, target: "forward", url });
      }
    }
    return { routes, error: null };
  } catch (error) {
    return { routes: [], error: error instanceof Error ? error.message : "Invalid SEPAY_IPN_ROUTES." };
  }
}

export function resolveSepayIpnRoute(invoiceNumber: string): SepayIpnRoute | null {
  const result = getSepayIpnRoutes();
  if (result.error) return null;
  const normalized = invoiceNumber.trim().toUpperCase();
  return [...result.routes].filter((route) => normalized.startsWith(route.prefix)).sort((left, right) => right.prefix.length - left.prefix.length)[0] ?? null;
}

export function createSepayInvoiceReference(now = Date.now()): string {
  const entropy = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${SEPAY_INVOICE_PREFIX}${now.toString(36).toUpperCase()}_${entropy}`;
}

function configuredValue(...names: string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

export function getSepayMerchantId(): string | null {
  return configuredValue("SEPAY_MERCHANT_ID");
}

export function getSepaySecretKey(): string | null {
  return configuredValue("SEPAY_SECRET_KEY");
}

export function getSepayPublicBaseUrl(): string | null {
  return configuredValue("SEPAY_CALLBACK_BASE_URL", "BILLING_PUBLIC_BASE_URL", "NEXT_PUBLIC_SITE_URL", "APP_URL");
}

export function isSepayConfigured(): boolean {
  return Boolean(getSepayMerchantId() && getSepaySecretKey() && getSepayPublicBaseUrl());
}

export function getSepayCheckoutUrl(): string {
  return process.env.SEPAY_ENV?.trim().toLowerCase() === "sandbox"
    ? "https://pay-sandbox.sepay.vn/v1/checkout/init"
    : "https://pay.sepay.vn/v1/checkout/init";
}

function signFields(fields: Record<string, string>, secretKey: string): string {
  const signed = SIGNED_FIELDS
    .filter((field) => fields[field] !== undefined && fields[field] !== "")
    .map((field) => `${field}=${fields[field]}`)
    .join(",");
  return createHmac("sha256", secretKey).update(signed).digest("base64");
}

export interface SepayCheckout {
  url: string;
  fields: Record<string, string>;
}

export function buildSepayCheckout(input: {
  orderId: string;
  invoiceNumber: string;
  amount: number;
  planName: string;
  billingCycle: "MONTHLY" | "ANNUAL";
  customerId: string;
}): SepayCheckout | null {
  const merchant = getSepayMerchantId();
  const secret = getSepaySecretKey();
  const publicBaseUrl = getSepayPublicBaseUrl();
  if (!merchant || !secret || !publicBaseUrl) return null;
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) return null;

  const base = publicBaseUrl.replace(/\/$/u, "");
  const fields: Record<string, string> = {
    order_amount: String(input.amount),
    merchant,
    currency: "VND",
    operation: "PURCHASE",
    order_description: `1GIAOVIEN - ${input.planName} - ${input.billingCycle === "ANNUAL" ? "Theo nam" : "Theo thang"}`,
    order_invoice_number: input.invoiceNumber,
    customer_id: input.customerId,
    payment_method: "BANK_TRANSFER",
    success_url: `${base}/pricing?payment=success&order_id=${encodeURIComponent(input.orderId)}`,
    error_url: `${base}/pricing?payment=error&order_id=${encodeURIComponent(input.orderId)}`,
    cancel_url: `${base}/pricing?payment=cancel&order_id=${encodeURIComponent(input.orderId)}`,
  };
  fields.custom_data = JSON.stringify({ product: "1GIAOVIEN", orderId: input.orderId, invoiceNumber: input.invoiceNumber });
  fields.signature = signFields(fields, secret);
  return { url: getSepayCheckoutUrl(), fields };
}

export function verifySepaySecretKey(provided: string | null, secret = getSepaySecretKey()): boolean {
  if (!provided || !secret) return false;
  const expected = Buffer.from(secret, "utf8");
  const actual = Buffer.from(provided.trim(), "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function extractInvoiceFromRawTransaction(source: RecordLike): string | null {
  const content = stringValue(source.transactionContent);
  if (!content) return null;
  const match = content.match(/\b((?:1GV|ZGM)_[A-Z0-9_]+)\b/iu);
  return match?.[1]?.toUpperCase() ?? null;
}

function validPaidAt(value: unknown): string | null {
  const candidate = stringValue(value);
  if (!candidate) return null;
  const date = new Date(candidate.includes(" ") && !candidate.includes("T") ? candidate.replace(" ", "T") : candidate);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function validUnixTimestamp(value: unknown): string | null {
  const seconds = typeof value === "number" ? value : Number(stringValue(value));
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1_000);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

/** Normalizes both SePay Checkout IPN and the raw bank-transaction fallback. */
export function parseSepayNotification(body: unknown): SepayPaymentNotification | null {
  if (!isRecord(body)) return null;
  const order = isRecord(body.order) ? body.order : null;
  const transaction = isRecord(body.transaction) ? body.transaction : null;
  const notificationType = stringValue(body.notification_type)?.toUpperCase();
  const rawInvoiceNumber = stringValue(order?.order_invoice_number) ?? extractInvoiceFromRawTransaction(body);
  const invoiceNumber = rawInvoiceNumber?.toUpperCase() ?? null;
  if (!invoiceNumber) return null;

  const orderAmount = parseSepayAmount(order?.order_amount);
  const transactionAmount = parseSepayAmount(transaction?.transaction_amount ?? body.amount);
  const amount = orderAmount ?? transactionAmount;
  if (amount === null || (orderAmount !== null && transactionAmount !== null && orderAmount !== transactionAmount)) return null;

  const currency = (stringValue(transaction?.transaction_currency) ?? stringValue(order?.order_currency) ?? stringValue(body.currency) ?? "").toUpperCase();
  if (currency !== "VND") return null;

  const isPaid = notificationType === "ORDER_PAID" || Boolean(order) && stringValue(transaction?.transaction_status)?.toUpperCase() === "APPROVED";
  const isVoided = notificationType === "TRANSACTION_VOID";
  if (!isPaid && !isVoided && !transactionAmount) return null;

  const providerEventId = stringValue(transaction?.id) ?? stringValue(order?.id) ?? stringValue(body.id) ?? stringValue(body.referenceNumber);
  if (!providerEventId) return null;
  return {
    invoiceNumber,
    providerEventId,
    providerTransactionId: stringValue(transaction?.transaction_id) ?? stringValue(body.referenceNumber),
    eventType: isVoided ? "FAILED" : "PAID",
    amount,
    currency,
    payload: body,
    // Payment Gateway IPN includes an absolute Unix timestamp. Prefer it over
    // transaction_date, whose timezone-less value otherwise depends on the
    // server timezone (UTC in production, Asia/Ho_Chi_Minh in local dev).
    paidAt: validUnixTimestamp(body.timestamp) ?? validPaidAt(transaction?.transaction_date) ?? validPaidAt(body.paid_at),
  };
}
