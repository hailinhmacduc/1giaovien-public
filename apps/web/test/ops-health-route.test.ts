import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getApplicationHealth: vi.fn(),
}));

vi.mock("../lib/ops-health/service.js", () => ({ getApplicationHealth: mocks.getApplicationHealth }));

import { GET } from "../app/api/ops/health/route.js";
import { signMonitorRequest } from "../lib/ops-health/signature.js";

describe("ops health route", () => {
  beforeEach(() => {
    mocks.getApplicationHealth.mockReset();
    process.env.APP_MONITOR_SHARED_SECRET = "monitor-secret";
  });

  it("rejects missing or altered authentication without revealing a reason", async () => {
    const response = await GET(new Request("https://1giaovien.example/api/ops/health", { method: "GET" }));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.getApplicationHealth).not.toHaveBeenCalled();
  });

  it("returns the sanitized health contract for a valid signature", async () => {
    const now = Math.floor(Date.now() / 1000);
    const signature = signMonitorRequest("monitor-secret", now, "GET", "/api/ops/health");
    mocks.getApplicationHealth.mockResolvedValue({ schemaVersion: 1, service: "1giaovien", generatedAt: new Date().toISOString(), overall: "HEALTHY", release: { webSha: "a".repeat(40), workerSha: "a".repeat(40), sameSha: true }, checks: { web: { status: "HEALTHY", latencyMs: 1 }, worker: { status: "HEALTHY", heartbeatAt: new Date().toISOString(), profile: "all", listenerCount: 14 }, postgres: { status: "HEALTHY", latencyMs: 1 }, redis: { status: "HEALTHY", latencyMs: 1 } }, queue: { waiting: 0, active: 0, delayed: 0, failed: 0, oldestWaitingAgeSeconds: 0 } });
    const response = await GET(new Request("https://1giaovien.example/api/ops/health", { method: "GET", headers: { "X-1GIAOVIEN-Monitor-Timestamp": String(now), "X-1GIAOVIEN-Monitor-Signature": signature } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({ overall: "HEALTHY", service: "1giaovien" });
  });

  it("maps dependency failure to a stable 503 response", async () => {
    const now = Math.floor(Date.now() / 1000);
    const signature = signMonitorRequest("monitor-secret", now, "GET", "/api/ops/health");
    mocks.getApplicationHealth.mockRejectedValue(new Error("provider password must not escape"));
    const response = await GET(new Request("https://1giaovien.example/api/ops/health", { method: "GET", headers: { "X-1GIAOVIEN-Monitor-Timestamp": String(now), "X-1GIAOVIEN-Monitor-Signature": signature } }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "health_unavailable" });
  });
});
