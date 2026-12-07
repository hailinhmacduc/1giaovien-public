import { createHmac, timingSafeEqual } from "node:crypto";

export const MONITOR_TIMESTAMP_HEADER = "X-1GIAOVIEN-Monitor-Timestamp";
export const MONITOR_SIGNATURE_HEADER = "X-1GIAOVIEN-Monitor-Signature";
export const MONITOR_MAX_SKEW_SECONDS = 300;

function canonicalMessage(timestamp: number, method: string, pathname: string): string {
  return `${timestamp}\n${method.toUpperCase()}\n${pathname}`;
}

export function signMonitorRequest(secret: string, timestamp: number, method: string, pathname: string): string {
  if (!secret || !Number.isSafeInteger(timestamp) || !pathname.startsWith("/")) {
    throw new Error("invalid_monitor_signature_input");
  }
  return createHmac("sha256", secret).update(canonicalMessage(timestamp, method, pathname), "utf8").digest("hex");
}

export type MonitorSignatureInput = {
  timestamp: string | null | undefined;
  signature: string | null | undefined;
};

export function verifyMonitorRequest(
  input: MonitorSignatureInput,
  method: string,
  pathname: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !Number.isSafeInteger(nowSeconds) || !pathname.startsWith("/")) return false;
  const timestamp = Number(input.timestamp);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MONITOR_MAX_SKEW_SECONDS) return false;
  const provided = input.signature ?? "";
  if (!/^[a-f0-9]{64}$/u.test(provided)) return false;
  const expected = signMonitorRequest(secret, timestamp, method, pathname);
  const expectedBuffer = Buffer.from(expected, "hex");
  const providedBuffer = Buffer.from(provided, "hex");
  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}
