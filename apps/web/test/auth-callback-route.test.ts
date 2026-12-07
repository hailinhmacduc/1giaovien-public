import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  ensureUserWorkspace: vi.fn(),
  exchangeCodeForSession: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/auth/ensure-workspace.js", () => ({ ensureUserWorkspace: mocks.ensureUserWorkspace }));

import { GET } from "../app/auth/callback/route.js";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_STORE_ORIGIN", "https://store.1giaovien.example");
  mocks.exchangeCodeForSession.mockReset();
  mocks.exchangeCodeForSession.mockResolvedValue({
    data: { user: { id: "teacher-1" } },
    error: null,
  });
  mocks.createServerSupabase.mockReset();
  mocks.createServerSupabase.mockResolvedValue({
    auth: { exchangeCodeForSession: mocks.exchangeCodeForSession },
  });
  mocks.ensureUserWorkspace.mockReset();
  mocks.ensureUserWorkspace.mockResolvedValue({ organizationId: "org-1" });
});

afterEach(() => vi.unstubAllEnvs());

describe("GET /auth/callback", () => {
  it("redirects to the requested internal path after a successful exchange", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=%2Fpricing"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/pricing");
    expect(mocks.ensureUserWorkspace).toHaveBeenCalledWith("teacher-1");
  });

  it("uses the callback flow id to exchange the matching PKCE verifier", async () => {
    const response = await GET(new Request(
      "https://web.test/auth/callback?code=oauth-code&sb_flow_id=flow-123&next=%2Fdashboard",
    ));

    expect(response.status).toBe(307);
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("oauth-code", { flowId: "flow-123" });
  });

  it("sends a new Google account to profile setup before the dashboard", async () => {
    mocks.ensureUserWorkspace.mockResolvedValue({ organizationId: "org-1", needsProfileSetup: true });

    const response = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=%2Fdashboard"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/settings?onboarding=1");
  });

  it("falls back to the dashboard for external or protocol-relative next values", async () => {
    const external = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=https%3A%2F%2Fevil.test"));
    const protocolRelative = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=%2F%2Fevil.test"));

    expect(external.headers.get("location")).toBe("/dashboard");
    expect(protocolRelative.headers.get("location")).toBe("/dashboard");
  });

  it("returns to login when the exchange fails", async () => {
    mocks.exchangeCodeForSession.mockResolvedValue({ data: { user: null }, error: new Error("expired") });

    const response = await GET(new Request("https://web.test/auth/callback?code=expired"));

    expect(response.headers.get("location")).toBe("/login?error=auth_callback_failed");
    expect(mocks.ensureUserWorkspace).not.toHaveBeenCalled();
  });

  it("returns to login with a Google-specific message when the provider denies access", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?error=access_denied&error_description=User+cancelled"));

    expect(response.headers.get("location")).toBe("/login?error=google_auth_cancelled");
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("does not route an OAuth provider error through the email confirmation flow", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?error=server_error"));

    expect(response.headers.get("location")).toBe("/login?error=google_auth_failed");
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("hands implicit confirmation fragments to the browser confirmation page", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?next=%2Fpricing"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/auth/confirm?next=%2Fpricing");
    expect(mocks.ensureUserWorkspace).not.toHaveBeenCalled();
  });

  it("redirects to an allowed Store origin after a successful exchange", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=https%3A%2F%2Fstore.1giaovien.example%2Fsome-slug"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://store.1giaovien.example/some-slug");
  });

  it("falls back to the dashboard for an external next origin", async () => {
    const response = await GET(new Request("https://web.test/auth/callback?code=oauth-code&next=https%3A%2F%2Fevil.test%2Fx"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/dashboard");
  });
});
