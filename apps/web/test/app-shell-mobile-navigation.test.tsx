// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "../components/app-shell.js";
import { DEMO_VIEW_EVENT } from "../lib/teaching-tools/demo-views.js";

let pathname = "/dashboard";
const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => router }));
vi.mock("next/image", () => ({ default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} /> }));
vi.mock("next/link", () => ({ default: ({ prefetch: _prefetch, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...props} onClick={(event) => {
  onClick?.(event);
  if (!event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) router.push(props.href);
  event.preventDefault(); // The harness owns routing; jsdom must not navigate a document.
}} /> }));

beforeEach(() => {
  pathname = "/dashboard";
  window.history.replaceState({}, "", pathname);
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function shell(demoMode = false, cancelNavigation = false) {
  return <QueryClientProvider client={new QueryClient()}><div onClickCapture={(event) => {
    if (cancelNavigation && (event.target as Element).closest("a")) event.preventDefault();
  }}><AppShell userName="Giáo viên" userEmail="teacher@test.local" demoMode={demoMode}><p>Usable destination content</p></AppShell></div></QueryClientProvider>;
}
const open = () => { fireEvent.click(screen.getByRole("button", { name: "Mở điều hướng" })); expect(screen.getByRole("button", { name: "Đóng điều hướng" })).toBeTruthy(); };
const expectClosed = () => {
  expect(screen.queryByRole("button", { name: "Đóng điều hướng" })).toBeNull();
  expect(screen.getByRole("navigation", { name: "Điều hướng chính" }).parentElement?.classList.contains("-translate-x-full")).toBe(true);
};

describe("mobile teacher drawer navigation", () => {
  it.each([["Kiểm tra & phiếu học", "/toolkit/assessments"], ["Slide bài giảng", "/toolkit/slides"]])("closes immediately for %s while preserving routing and progress before pathname commit", (label, href) => {
    render(shell()); open();
    const destination = screen.getByRole("link", { name: label });
    fireEvent.click(destination);
    expectClosed();
    expect(pathname).toBe("/dashboard");
    expect(router.push).toHaveBeenCalledWith(href);
    expect(screen.getByRole("progressbar", { name: "Đang chuyển trang" })).toBeTruthy();
    expect(destination.getAttribute("aria-busy")).toBe("true");
  });

  it("closes for the exact current destination without inventing navigation progress", () => {
    render(shell()); open();
    fireEvent.click(screen.getByRole("link", { name: "Tổng quan" }));
    expectClosed();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }], ["Meta", { metaKey: true }], ["Shift", { shiftKey: true }], ["Alt", { altKey: true }],
    ["middle", { button: 1 }], ["right", { button: 2 }],
  ])("keeps the drawer open for %s clicks under browser control", (_label, init) => {
    render(shell()); open();
    fireEvent.click(screen.getByRole("link", { name: "Kiểm tra & phiếu học" }), init);
    expect(screen.getByRole("button", { name: "Đóng điều hướng" })).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("keeps the drawer open when navigation was canceled before the link handler", () => {
    render(shell(false, true)); open();
    fireEvent.click(screen.getByRole("link", { name: "Kiểm tra & phiếu học" }));
    expect(screen.getByRole("button", { name: "Đóng điều hướng" })).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it.each([["target", "_blank"], ["download", "file"], ["href", "https://other.test/toolkit/assessments"]])("does not close for a link with %s=%s", (attribute, value) => {
    render(shell()); open();
    const destination = screen.getByRole("link", { name: "Kiểm tra & phiếu học" });
    destination.setAttribute(attribute, value);
    fireEvent.click(destination);
    expect(screen.getByRole("button", { name: "Đóng điều hướng" })).toBeTruthy();
  });

  it("closes when another route/back-forward path commits and can open again on the new route", () => {
    const view = render(shell()); open();
    pathname = "/toolkit/assessments";
    window.history.pushState({}, "", pathname);
    view.rerender(shell());
    expectClosed();
    expect(screen.getByText("Usable destination content")).toBeTruthy();
    open();
    pathname = "/dashboard";
    window.history.replaceState({}, "", pathname);
    view.rerender(shell());
    expectClosed();
  });

  it("closes the account-card management link too", () => {
    render(shell()); open();
    fireEvent.click(screen.getByRole("link", { name: "Quản lý" }));
    expectClosed();
    expect(router.push).toHaveBeenCalledWith("/settings#license");
  });

  it("preserves normal demo view selection, suppresses modified selection and stays network-free", () => {
    pathname = "/demo";
    window.history.replaceState({}, "", "/demo?view=templates");
    const demoViews: unknown[] = [];
    const recordDemo = (event: Event) => { demoViews.push((event as CustomEvent).detail); };
    window.addEventListener(DEMO_VIEW_EVENT, recordDemo);
    try {
      render(shell(true)); open();
      fireEvent.click(screen.getByRole("link", { name: "Kiểm tra & phiếu học" }), { ctrlKey: true });
      expect(demoViews).toEqual([]);
      expect(screen.getByRole("button", { name: "Đóng điều hướng" })).toBeTruthy();
      fireEvent.click(screen.getByRole("link", { name: "Kiểm tra & phiếu học" }));
      expectClosed();
      expect(demoViews).toEqual(["quiz"]);
      expect(router.push).toHaveBeenCalledWith("/demo?view=quiz");
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(DEMO_VIEW_EVENT, recordDemo);
    }
  });
});
