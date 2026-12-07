import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));

import { middleware } from "../middleware.js";

function request(pathname: string, host = "1giaovien.test"): NextRequest { return new NextRequest(`https://${host}${pathname}`); }

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.createServerClient.mockReturnValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
});

describe("billing middleware", () => {
  it("canonicalizes the production www host before auth cookies are created", async () => {
    const response = await middleware(request("/login?next=%2Fdashboard", "www.1giaovien.example"));

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://1giaovien.example/login?next=%2Fdashboard");
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it("blocks an authenticated paid API when no active subscription exists", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    const response = await middleware(request("/api/derivatives"));
    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "SUBSCRIPTION_REQUIRED" } });
    expect(mocks.rpc).toHaveBeenCalledWith("has_active_billing_subscription");
  });

  it("allows an active subscriber and does not gate public quote/catalog endpoints", async () => {
    expect((await middleware(request("/api/lesson-plans"))).status).toBe(200);
    expect((await middleware(request("/api/billing/quote"))).status).toBe(200);
    expect((await middleware(request("/api/billing/catalog"))).status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it("does not block anonymous requests before the route applies its own auth response", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const response = await middleware(request("/api/lesson-plans"));
    expect(response.status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("leaves Admin APIs to their stricter role guards without requiring a teacher subscription", async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });

    const response = await middleware(request("/api/admin/accounts"));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });
});
