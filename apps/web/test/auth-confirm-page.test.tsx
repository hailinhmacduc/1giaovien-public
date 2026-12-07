// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

const routerReplace = vi.fn();
const routerRefresh = vi.fn();
const setSession = vi.fn();
const exchangeCodeForSession = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, refresh: routerRefresh }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("../lib/supabase/client.js", () => ({
  createBrowserSupabase: () => ({ auth: { setSession, exchangeCodeForSession } }),
}));

import ConfirmPage from "../components/auth/confirm-email-page.js";

beforeEach(() => {
  window.history.replaceState({}, "", "/auth/confirm?next=%2Fpricing#access_token=access-token&refresh_token=refresh-token&type=signup");
  setSession.mockResolvedValue({ data: { user: { id: "teacher-1" }, session: { access_token: "access-token" } }, error: null });
  exchangeCodeForSession.mockResolvedValue({ data: { user: { id: "teacher-1" }, session: { access_token: "access-token" } }, error: null });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("/auth/confirm", () => {
  it("consumes an implicit confirmation fragment and redirects with a cookie-backed session", async () => {
    render(<ConfirmPage />);

    await waitFor(() => expect(setSession).toHaveBeenCalledWith({ access_token: "access-token", refresh_token: "refresh-token" }));
    expect(window.location.hash).toBe("");
    expect(routerReplace).toHaveBeenCalledWith("/pricing");
    expect(routerRefresh).toHaveBeenCalled();
  });

  it("redirects to login when the confirmation payload is missing", async () => {
    window.history.replaceState({}, "", "/auth/confirm?next=%2Fdashboard");

    render(<ConfirmPage />);

    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/login?error=email_confirmation_failed"));
    expect(screen.getByText("Đang xác minh email…")).toBeTruthy();
    expect(setSession).not.toHaveBeenCalled();
  });

  it("explains when Auth rejects a one-time link as expired", async () => {
    window.history.replaceState({}, "", "/auth/confirm?next=%2Fdashboard#error=access_denied&error_code=otp_expired");

    render(<ConfirmPage />);

    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/login?error=email_confirmation_expired"));
    expect(setSession).not.toHaveBeenCalled();
  });

  it("supports a PKCE confirmation code when the verifier is available in browser storage", async () => {
    window.history.replaceState({}, "", "/auth/confirm?next=%2Fdashboard&code=pkce-code");

    render(<ConfirmPage />);

    await waitFor(() => expect(exchangeCodeForSession).toHaveBeenCalledWith("pkce-code"));
    expect(window.location.search).toBe("?next=%2Fdashboard");
    expect(routerReplace).toHaveBeenCalledWith("/dashboard");
  });
});
