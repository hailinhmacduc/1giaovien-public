import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createBrowserClient } = vi.hoisted(() => ({ createBrowserClient: vi.fn() }));

vi.mock("@supabase/ssr", () => ({ createBrowserClient }));

import { createBrowserSupabase } from "../lib/supabase/client.js";

describe("createBrowserSupabase", () => {
  beforeEach(() => {
    createBrowserClient.mockReset();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("SUPABASE_INTERNAL_URL", "http://kong:8000");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("keeps a separate PKCE verifier for each concurrent OAuth flow", () => {
    createBrowserSupabase();

    expect(createBrowserClient).toHaveBeenCalledWith(
      "https://supabase.test",
      "anon-key",
      {
        auth: {
          experimental: {
            appendPkceFlowIdToRedirects: true,
          },
        },
      },
    );
  });

  it("uses a shared auth cookie domain when configured", () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_COOKIE_DOMAIN", ".1giaovien.example");
    createBrowserSupabase();

    expect(createBrowserClient).toHaveBeenCalledWith(
      "https://supabase.test",
      "anon-key",
      {
        auth: {
          experimental: {
            appendPkceFlowIdToRedirects: true,
          },
        },
        cookieOptions: { domain: ".1giaovien.example" },
      },
    );
  });
});
