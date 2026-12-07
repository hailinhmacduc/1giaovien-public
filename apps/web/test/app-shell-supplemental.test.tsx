// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AppShell } from "../components/app-shell.js";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../components/sidebar.js", () => ({ Sidebar: ({ referralCode }: { referralCode: string | null }) => <span>{referralCode}</span> }));
vi.mock("../components/header.js", () => ({ Header: () => null }));
vi.mock("../components/navigation-progress.js", () => ({ NavigationProgress: () => null }));
vi.mock("../components/page-transition.js", () => ({ PageTransition: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../components/auth/license-gate-modal.js", () => ({ LicenseGateModal: () => null }));
beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("shell optional hydration", () => {
  it("renders primary content immediately, coalesces focus refresh and aborts the pending optional request on teardown", async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<AppShell userName="A" userEmail="a@test.local">Primary content</AppShell>);
    expect(screen.getByText("Primary content")).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/billing/me?includeReferral=1");
    act(() => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const signal = (fetchMock.mock.calls[0]?.[1] as RequestInit)?.signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("displays the referral after hydration and skips referral work on subsequent polls", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ subscription: { plan: "PRO", quotas: [] }, referralCode: "1GV-TEACHER" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<AppShell userName="A" userEmail="a@test.local">Primary content</AppShell>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("1GV-TEACHER")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/billing/me");
  });

  it("keeps the mandatory snapshot and primary content when optional reads fail", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    render(<AppShell userName="A" userEmail="a@test.local" subscriptionHasAccess subscriptionPlan="pro">Primary content</AppShell>);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText("Primary content")).toBeTruthy();
  });
});
