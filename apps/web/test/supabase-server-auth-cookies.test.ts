import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieSet = vi.fn();
const cookieStore = { get: vi.fn(), set: cookieSet };

vi.mock("next/headers", () => ({ cookies: async () => cookieStore }));

const { createServerClient } = vi.hoisted(() => ({ createServerClient: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient }));

import { createServerSupabase } from "../lib/supabase/server.js";

describe("createServerSupabase cookie options", () => {
  let capturedOptions: Record<string, unknown> | null = null;

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    cookieSet.mockReset();
    createServerClient.mockReset();
    createServerClient.mockImplementation((_url: string, _key: string, options: Record<string, unknown>) => {
      capturedOptions = options;
      return { auth: { getUser: vi.fn() } };
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("passes shared cookie domain to the SSR client when configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_COOKIE_DOMAIN", ".1giaovien.example");
    await createServerSupabase();
    expect(capturedOptions?.cookieOptions).toEqual({ domain: ".1giaovien.example" });
  });

  it("does not pass cookie options when the shared domain is unset", async () => {
    await createServerSupabase();
    expect(capturedOptions?.cookieOptions).toBeUndefined();
  });

  it("sets a cookie exactly once per name without duplicate host-only clears", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_COOKIE_DOMAIN", ".1giaovien.example");
    await createServerSupabase();
    const { cookies } = capturedOptions as { cookies: { set: (name: string, value: string, options: { path?: string; domain?: string; maxAge?: number }) => void } };
    cookieSet.mockReset();
    cookies.set("sb-test-auth-token", "value", { path: "/", domain: ".1giaovien.example", maxAge: 3600 });

    expect(cookieSet).toHaveBeenCalledTimes(1);
    expect(cookieSet).toHaveBeenCalledWith({ name: "sb-test-auth-token", value: "value", path: "/", domain: ".1giaovien.example", maxAge: 3600 });
  });
});
