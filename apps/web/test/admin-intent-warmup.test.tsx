// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AdminStandaloneShell } from "../components/admin/admin-standalone-shell.js";
import { createAdminIntentWarmup } from "../lib/client-data/admin-intent-warmup.js";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ prefetch, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...props} data-rsc-prefetch={String(prefetch)} onClick={(event) => { onClick?.(event); event.preventDefault(); }} /> }));
vi.mock("next/image", () => ({ default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} /> }));

let calls: Array<{ url: string; signal: AbortSignal; method: string | undefined }>;
let reply: () => Promise<Response>;
const responseBodyRead = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState({}, "", "/admin/accounts");
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  Object.defineProperty(navigator, "connection", { configurable: true, value: undefined });
  calls = [];
  responseBodyRead.mockReset();
  reply = async () => {
    const response = new Response('{"private":"discard me"}');
    response.json = responseBodyRead;
    return response;
  };
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, signal: init.signal as AbortSignal, method: init.method });
    return reply();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

const rail = () => render(<AdminStandaloneShell><p>Current protected content</p></AdminStandaloneShell>);
const link = (label: string) => screen.getByRole("link", { name: label });
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const touch = (label: string) => fireEvent.touchStart(link(label));

describe("Admin rail read-only intent warmup", () => {
  it("rejects paths outside the exact GET allowlist and stays closed after disposal", async () => {
    const controller = createAdminIntentWarmup();
    for (const href of ["/admin/accounts", "/admin/content", "/admin/store/new", "/admin/store?view=presentation", "https://foreign.test/admin", "/api/admin/summary?surface=overview"]) controller.request(href, true);
    expect(calls).toHaveLength(0);
    controller.dispose();
    controller.request("/admin", true);
    controller.request("/admin/store");
    await advance(120);
    expect(calls).toHaveLength(0);
  });

  it("keeps only the latest pending hover and an old leave cannot cancel the new destination", async () => {
    rail();
    fireEvent.pointerEnter(link("Tổng quan"));
    await advance(60);
    fireEvent.pointerEnter(link("Traffic & hiệu suất"));
    fireEvent.pointerLeave(link("Tổng quan"));
    await advance(119);
    expect(calls).toHaveLength(0);
    await advance(1);
    expect(calls.map(({ url }) => url)).toEqual(["/api/admin/summary?surface=traffic"]);
  });

  it("does no mount reads, requires sustained hover and cancels when the pointer leaves", async () => {
    rail();
    expect(calls).toHaveLength(0);
    fireEvent.pointerEnter(link("Traffic & hiệu suất"));
    await advance(119);
    expect(calls).toHaveLength(0);
    fireEvent.pointerLeave(link("Traffic & hiệu suất"));
    await advance(1_000);
    expect(calls).toHaveLength(0);
    fireEvent.pointerEnter(link("Traffic & hiệu suất"));
    await advance(120);
    expect(calls.map(({ url, method }) => [url, method])).toEqual([["/api/admin/summary?surface=traffic", "GET"]]);
    expect(responseBodyRead).not.toHaveBeenCalled();
    expect(link("Traffic & hiệu suất").getAttribute("data-rsc-prefetch")).toBe("false");
    expect(screen.getByText("Current protected content")).toBeTruthy();
  });

  it("cancels focus on blur, warms sustained focus and admits touch immediately", async () => {
    rail();
    fireEvent.focus(link("Traffic & hiệu suất"));
    fireEvent.blur(link("Traffic & hiệu suất"));
    await advance(120);
    expect(calls).toHaveLength(0);
    fireEvent.focus(link("Traffic & hiệu suất"));
    await advance(120);
    touch("Nhật ký hệ thống");
    expect(calls.map(({ url }) => url)).toEqual(["/api/admin/summary?surface=traffic", "/api/admin/summary?surface=activity"]);
  });

  it("allows only the four shared-cache destinations and never accounts, content or active destination", async () => {
    rail();
    touch("Tài khoản");
    touch("Nội dung & SGK");
    expect(calls).toHaveLength(0);
    for (const label of ["Tổng quan", "Traffic & hiệu suất", "Nhật ký hệ thống", "Kho tiện ích & dịch vụ"]) {
      touch(label);
      await advance(1_001);
    }
    expect(calls.map(({ url }) => url)).toEqual([
      "/api/admin/summary?surface=overview", "/api/admin/summary?surface=traffic",
      "/api/admin/summary?surface=activity", "/api/admin/store/items",
    ]);
    window.history.replaceState({}, "", "/admin/store");
    await advance(10_001);
    touch("Kho tiện ích & dịch vụ");
    expect(calls).toHaveLength(4);
  });

  it("caps active reads at two, drops overflow without a queue and leaves click feedback immediate", async () => {
    reply = () => new Promise<Response>(() => {});
    rail();
    touch("Tổng quan"); touch("Traffic & hiệu suất"); touch("Nhật ký hệ thống");
    expect(calls).toHaveLength(2);
    await advance(1_001);
    touch("Kho tiện ích & dịch vụ");
    expect(calls).toHaveLength(2);
    fireEvent.click(link("Kho tiện ích & dịch vụ"));
    expect(screen.getByRole("progressbar", { name: "Đang chuyển trang" })).toBeTruthy();
    expect(link("Kho tiện ích & dịch vụ").getAttribute("aria-busy")).toBe("true");
    expect(calls).toHaveLength(2);
  });

  it("limits even fast completions to two admissions per second and never starts dropped work later", async () => {
    rail();
    touch("Tổng quan"); await advance(0);
    touch("Traffic & hiệu suất"); await advance(0);
    touch("Nhật ký hệ thống"); await advance(999);
    expect(calls).toHaveLength(2);
    await advance(2);
    expect(calls).toHaveLength(2);
    touch("Nhật ký hệ thống");
    expect(calls).toHaveLength(3);
  });

  it("deduplicates successful destinations for ten seconds and coalesces pending hover/focus", async () => {
    rail();
    fireEvent.pointerEnter(link("Tổng quan"));
    fireEvent.focus(link("Tổng quan"));
    await advance(120);
    touch("Tổng quan");
    await advance(9_999);
    touch("Tổng quan");
    expect(calls).toHaveLength(1);
    await advance(1);
    touch("Tổng quan");
    expect(calls).toHaveLength(2);
  });

  it.each(["http", "network"])("retries a failed %s read after the admission window without a poisoned cache", async (failure) => {
    reply = failure === "http" ? async () => new Response("", { status: 503 }) : async () => { throw new Error("offline"); };
    rail();
    touch("Tổng quan"); await advance(0);
    touch("Tổng quan"); await advance(0);
    touch("Tổng quan");
    expect(calls).toHaveLength(1);
    await advance(1_001);
    touch("Tổng quan");
    expect(calls).toHaveLength(2);
  });

  it("aborts at five seconds, releases admission, and aborts/clears all work on unmount", async () => {
    reply = () => new Promise<Response>(() => {});
    const view = rail();
    touch("Tổng quan"); touch("Traffic & hiệu suất");
    expect(calls).toHaveLength(2);
    await advance(4_999);
    expect(calls.every(({ signal }) => !signal.aborted)).toBe(true);
    await advance(1);
    expect(calls.every(({ signal }) => signal.aborted)).toBe(true);
    touch("Nhật ký hệ thống");
    expect(calls).toHaveLength(3);
    fireEvent.pointerEnter(link("Kho tiện ích & dịch vụ"));
    view.unmount();
    expect(calls[2]?.signal.aborted).toBe(true);
    await advance(10_000);
    expect(calls).toHaveLength(3);
  });

  it("ignores late timed-out responses and starts a fresh controller on rail remount", async () => {
    const complete: Array<(response: Response) => void> = [];
    reply = () => new Promise<Response>((resolve) => { complete.push(resolve); });
    const view = rail();
    touch("Tổng quan");
    await advance(5_000);
    touch("Tổng quan");
    await act(async () => { complete[0]!(new Response("{}")); });
    touch("Traffic & hiệu suất");
    expect(calls).toHaveLength(3);
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls[1]?.signal.aborted).toBe(false);
    view.unmount();
    expect(calls.slice(1).every(({ signal }) => signal.aborted)).toBe(true);
    await act(async () => { complete[1]!(new Response("{}")); });
    rail();
    touch("Tổng quan");
    expect(calls).toHaveLength(4);
  });

  it.each(["hidden", "saveData", "slow-2g", "2g"])("skips %s conditions including changes while hover admission is pending", async (condition) => {
    rail();
    fireEvent.pointerEnter(link("Tổng quan"));
    if (condition === "hidden") Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    else Object.defineProperty(navigator, "connection", { configurable: true, value: condition === "saveData" ? { saveData: true } : { effectiveType: condition } });
    await advance(120);
    touch("Traffic & hiệu suất");
    expect(calls).toHaveLength(0);
  });
});
