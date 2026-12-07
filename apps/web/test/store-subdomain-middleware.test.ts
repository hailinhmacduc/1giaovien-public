import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ createServerClient: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: mocks.createServerClient }));

import { middleware } from "../middleware.js";

function request(pathname: string, host = "1giaovien.example", cookies?: string, forwardedHost?: string): NextRequest {
  const url = new URL(`https://${host}${pathname}`);
  const headers = new Headers({ host });
  if (cookies) headers.set("cookie", cookies);
  if (forwardedHost) headers.set("x-forwarded-host", forwardedHost);
  return new NextRequest(url, { headers });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
  vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", "https://store.1giaovien.example");
  vi.stubEnv("NEXT_PUBLIC_AUTH_COOKIE_DOMAIN", ".1giaovien.example");
  mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.createServerClient.mockReturnValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
});

afterEach(() => vi.unstubAllEnvs());

describe("store host routing", () => {
  it("rewrites the root path to /store", async () => {
    const response = await middleware(request("/", "store.1giaovien.example"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/store");
  });

  it("rewrites a store slug to /store/<slug>", async () => {
    const response = await middleware(request("/some-slug", "store.1giaovien.example"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/store/some-slug");
  });

  it("passes through legacy /store/* links", async () => {
    const response = await middleware(request("/store/some-slug", "store.1giaovien.example"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each([
    ["/login", "https://1giaovien.example/login"],
    ["/dashboard", "https://1giaovien.example/dashboard"],
    ["/settings/profile", "https://1giaovien.example/settings/profile"],
  ])("redirects app path %s to the main origin", async (pathname, expected) => {
    const response = await middleware(request(pathname, "store.1giaovien.example"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(expected);
  });

  it("passes through internal Next.js and store-demo paths", async () => {
    expect((await middleware(request("/_next/static/chunk.js", "store.1giaovien.example"))).headers.get("x-middleware-next")).toBe("1");
    expect((await middleware(request("/store-demo/preview", "store.1giaovien.example"))).headers.get("x-middleware-next")).toBe("1");
  });

  it("still runs the billing gate for /api on the store host", async () => {
    const response = await middleware(request("/api/lesson-plans", "store.1giaovien.example"));
    expect(response.status).toBe(200);
    expect(mocks.createServerClient).toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledWith("has_active_billing_subscription");
  });
});

describe("app host store redirect", () => {
  it.each([
    ["/store", "https://store.1giaovien.example/"],
    ["/store/some-slug", "https://store.1giaovien.example/some-slug"],
    ["/store/some-slug?ref=banner", "https://store.1giaovien.example/some-slug?ref=banner"],
  ])("redirects %s to the Store host", async (pathname, expected) => {
    const response = await middleware(request(pathname));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(expected);
  });

  it("keeps contact route handlers on the app host", async () => {
    expect((await middleware(request("/store/contact"))).headers.get("x-middleware-next")).toBe("1");
    expect((await middleware(request("/store/items/123/contact"))).headers.get("x-middleware-next")).toBe("1");
  });

  it("does not redirect /admin/store", async () => {
    const response = await middleware(request("/admin/store"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("cookie domain", () => {
  it("creates the SSR client with the configured cookie domain", async () => {
    await middleware(request("/api/lesson-plans"));
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ cookieOptions: { domain: ".1giaovien.example" } }),
    );
  });

  it("falls back to no cookie options when the shared domain is unset", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", "https://store.1giaovien.example");

    await middleware(request("/api/lesson-plans"));
    expect(mocks.createServerClient).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ cookieOptions: undefined }),
    );
  });
});

function findCookie(headers: string[], name: string, expectDelete = false): string | undefined {
  return headers.find((h) => h.startsWith(`${name}=`) && (expectDelete ? h.includes("Max-Age=0") : !h.includes("Max-Age=0")));
}

describe("one-time auth cookie migration", () => {
  it("migrates a host-only sb-* cookie to domain-scoped on first store request", async () => {
    const response = await middleware(request("/", "store.1giaovien.example", "sb-abc-auth-token=session-value"));
    expect(response.status).toBe(200);

    const setCookies = response.headers.getSetCookie();
    expect(setCookies).toHaveLength(3);
    expect(findCookie(setCookies, "sb-abc-auth-token", true)).toBe("sb-abc-auth-token=; Path=/; Max-Age=0");
    expect(findCookie(setCookies, "sb-abc-auth-token")).toContain("Domain=.1giaovien.example");
    expect(findCookie(setCookies, "sb-abc-auth-token")).toContain("session-value");
    expect(findCookie(setCookies, "sb-abc-auth-token")).toContain("Secure");
    expect(findCookie(setCookies, "sb-abc-auth-token")).toContain("SameSite=Lax");
    expect(findCookie(setCookies, "gv_auth_domain_v1")).toContain("Domain=.1giaovien.example");
  });

  it("migrates on the app host as well", async () => {
    const response = await middleware(request("/dashboard", "1giaovien.example", "sb-abc-auth-token=session-value"));
    expect(response.status).toBe(200);

    const setCookies = response.headers.getSetCookie();
    expect(findCookie(setCookies, "sb-abc-auth-token", true)).toContain("Max-Age=0");
    expect(findCookie(setCookies, "sb-abc-auth-token")).toContain("Domain=.1giaovien.example");
    expect(findCookie(setCookies, "gv_auth_domain_v1")).toContain("Domain=.1giaovien.example");
  });

  it("does not migrate when the marker cookie is already present", async () => {
    const response = await middleware(request("/", "store.1giaovien.example", "sb-abc-auth-token=session-value; gv_auth_domain_v1=1"));
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(0);
  });

  it("does not migrate on /api routes where Supabase refreshes cookies", async () => {
    const response = await middleware(request("/api/lesson-plans", "store.1giaovien.example", "sb-abc-auth-token=session-value"));
    expect(response.status).toBe(200);
    expect(mocks.createServerClient).toHaveBeenCalled();
    expect(response.headers.getSetCookie()).toHaveLength(0);
  });

  it("does not migrate on unknown hosts", async () => {
    const response = await middleware(request("/", "preview.evil.com", "sb-abc-auth-token=session-value"));
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(0);
  });

  it("does not migrate when the auth cookie domain env is unset", async () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://1giaovien.example");
    vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", "https://store.1giaovien.example");

    const response = await middleware(request("/", "store.1giaovien.example", "sb-abc-auth-token=session-value"));
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(0);
  });
});
