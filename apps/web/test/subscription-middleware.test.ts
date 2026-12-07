import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));

import { middleware } from "../middleware.js";

function request(pathname: string): NextRequest {
  return new NextRequest(`https://1giaovien.test${pathname}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  mocks.createServerClient.mockReturnValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
});

describe("subscription middleware", () => {
  it("blocks an authenticated request to any paid API when the entitlement is missing", async () => {
    const response = await middleware(request("/api/materials"));

    expect(mocks.createServerClient).toHaveBeenCalled();
    expect(mocks.getUser).toHaveBeenCalled();
    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({ error: { code: "SUBSCRIPTION_REQUIRED", message: "Vui lòng chọn gói để tiếp tục." } });
    expect(mocks.rpc).toHaveBeenCalledWith("has_active_billing_subscription");
  });

  it("allows an authenticated request when the database entitlement check passes", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });

    const response = await middleware(request("/api/derivatives"));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("keeps a refreshed auth cookie when the blocked response is returned", async () => {
    mocks.createServerClient.mockImplementationOnce((_url: string, _key: string, options: { cookies: { setAll: (cookies: Array<{ name: string; value: string; options?: Record<string, unknown> }>) => void } }) => {
      options.cookies.setAll([{ name: "sb-refresh-token", value: "rotated", options: { httpOnly: true } }]);
      return { auth: { getUser: mocks.getUser }, rpc: mocks.rpc };
    });

    const response = await middleware(request("/api/materials"));

    expect(response.status).toBe(402);
    expect(response.headers.get("set-cookie") ?? "").toContain("sb-refresh-token=rotated");
  });

  it("fails closed when the entitlement check cannot be resolved", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "PGRST000" } });

    const response = await middleware(request("/api/materials"));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: { code: "BILLING_UNAVAILABLE", message: "Billing chưa sẵn sàng." } });
  });

  it("does not block activation, settings onboarding, or anonymous route handling", async () => {
    const activation = await middleware(request("/api/license/redeem"));
    const settings = await middleware(request("/api/settings"));
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const anonymous = await middleware(request("/api/materials"));

    expect(activation.status).toBe(200);
    expect(settings.status).toBe(200);
    expect(anonymous.status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
