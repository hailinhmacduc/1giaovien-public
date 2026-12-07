import { describe, expect, it } from "vitest";
import { signMonitorRequest, verifyMonitorRequest } from "./signature";

describe("monitor request signature", () => {
  it("accepts an exact method/path/timestamp signature", () => {
    const timestamp = 1_757_000_000;
    const signature = signMonitorRequest("secret", timestamp, "GET", "/api/ops/health");
    expect(verifyMonitorRequest({ timestamp: String(timestamp), signature }, "GET", "/api/ops/health", "secret", timestamp)).toBe(true);
  });

  it("rejects stale, altered and wrong-path requests", () => {
    const now = 1_757_000_000;
    const signature = signMonitorRequest("secret", now, "GET", "/api/ops/health");
    expect(verifyMonitorRequest({ timestamp: String(now - 301), signature }, "GET", "/api/ops/health", "secret", now)).toBe(false);
    expect(verifyMonitorRequest({ timestamp: String(now), signature }, "POST", "/api/ops/health", "secret", now)).toBe(false);
    expect(verifyMonitorRequest({ timestamp: String(now), signature: `${signature}00` }, "GET", "/api/ops/health", "secret", now)).toBe(false);
  });
});
