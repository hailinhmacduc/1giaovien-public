import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { middleware } from "../middleware.js";

const site = "https://1giaovien.example";
const store = "https://store.1giaovien.example";

beforeEach(() => {
  vi.stubEnv("ONEGIAOVIEN_LANDING_ONLY", "true");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", site);
  vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", store);
});

afterEach(() => vi.unstubAllEnvs());

describe("1giaovien public pause", () => {
  it.each(["/login?mode=sign-up", "/dashboard", "/demo", "/store"])(
    "sends old app links to the landing notice (%s)",
    async (path) => {
      const response = await middleware(new NextRequest(site + path));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(site + "/?tam-dung=1");
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("sends the storefront to the main landing", async () => {
    const response = await middleware(new NextRequest(store));
    expect(response.headers.get("location")).toBe(site + "/?tam-dung=1");
  });

  it.each(["/api/reports/render.png", "/login"])(
    "rejects app writes before routing (%s)",
    async (path) => {
      const response = await middleware(new NextRequest(site + path, { method: "POST" }));
      expect(response.status).toBe(503);
      expect((await response.json()).error.code).toBe("PUBLIC_ACCESS_PAUSED");
    },
  );

  it.each(["/", "/privacy", "/terms", "/marketing/dashboard.png", "/api/ops/health"])(
    "keeps landing, legal pages, assets and signed health available (%s)",
    async (path) => {
      expect((await middleware(new NextRequest(site + path))).headers.get("x-middleware-next")).toBe("1");
    },
  );

  it("retires the pricing page", async () => {
    const response = await middleware(new NextRequest(site + "/pricing"));
    expect(response.status).toBe(410);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each(["/api/billing/checkout", "/api/billing/webhook/manual", "/api/billing/webhook/sepay"])(
    "retires purchase routes and local payment callbacks (%s)",
    async (path) => {
      const response = await middleware(new NextRequest(site + path, { method: "POST" }));
      expect(response.status).toBe(410);
      expect((await response.json()).error.code).toBe("BILLING_CLOSED");
    },
  );
});
