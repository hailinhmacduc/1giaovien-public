// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

let pathname = "/admin";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ prefetch: _prefetch, onClick, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => <a {...props} onClick={(event) => { onClick?.(event); event.preventDefault(); }} /> }));
vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} />,
}));

import { AdminStandaloneShell } from "../components/admin/admin-standalone-shell.js";

afterEach(() => {
  cleanup();
  pathname = "/admin";
  window.history.replaceState({}, "", "/admin");
});

describe("Admin navigation shell", () => {
  it.each(["/admin/store/new", "/admin/store/item-1/edit", "/admin/store/categories"])("acknowledges the active Store ancestor from %s", (current) => {
    pathname = current;
    window.history.replaceState({}, "", current);
    const view = render(<AdminStandaloneShell><p>Biểu mẫu đang mở</p></AdminStandaloneShell>);
    const link = screen.getByRole("link", { name: "Kho tiện ích & dịch vụ" });
    expect(link.getAttribute("aria-current")).toBe("page");
    fireEvent.click(link);
    expect(screen.getByRole("progressbar", { name: "Đang chuyển trang" })).toBeTruthy();
    expect(link.getAttribute("aria-busy")).toBe("true");
    pathname = "/admin/store";
    window.history.replaceState({}, "", pathname);
    view.rerender(<AdminStandaloneShell><p>Danh mục Store</p></AdminStandaloneShell>);
    expect(screen.queryByRole("progressbar")).toBeNull();
    const intentEvents: Event[] = [];
    const recordIntent = (event: Event) => { intentEvents.push(event); };
    window.addEventListener("app-navigation-start", recordIntent);
    fireEvent.click(link);
    window.removeEventListener("app-navigation-start", recordIntent);
    expect(intentEvents).toHaveLength(0);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("reloads the console from the header without leaving the current Admin route", () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
    render(<AdminStandaloneShell><p>Trang tài khoản</p></AdminStandaloneShell>);

    fireEvent.click(screen.getByRole("button", { name: "Tải lại trang" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("acknowledges a rail click before route commit and clears feedback after commit without a teacher provider", () => {
    const view = render(<AdminStandaloneShell><p>Trang tổng quan</p></AdminStandaloneShell>);
    const destination = screen.getByRole("link", { name: "Tài khoản" });
    fireEvent.click(destination);
    expect(screen.getByRole("progressbar", { name: "Đang chuyển trang" })).toBeTruthy();
    expect(destination.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Trang tổng quan")).toBeTruthy();
    pathname = "/admin/accounts";
    view.rerender(<AdminStandaloneShell><p>Trang tài khoản</p></AdminStandaloneShell>);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(destination.getAttribute("aria-busy")).toBeNull();
  });

  it("does not start an intent for modifier clicks", () => {
    render(<AdminStandaloneShell><p>Trang tổng quan</p></AdminStandaloneShell>);
    fireEvent.click(screen.getByRole("link", { name: "Tài khoản" }), { ctrlKey: true });
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
  it("keeps the protected header and rail mounted while route content changes", () => {
    const view = render(<AdminStandaloneShell><p>Trang tổng quan</p></AdminStandaloneShell>);
    const protectedHeader = screen.getByRole("banner");
    const protectedRail = screen.getByRole("complementary", { name: "Điều hướng Admin Console" });
    expect(screen.getByRole("link", { name: "Tổng quan" }).getAttribute("aria-current")).toBe("page");

    pathname = "/admin/accounts";
    view.rerender(<AdminStandaloneShell><p>Trang tài khoản</p></AdminStandaloneShell>);

    expect(screen.getByRole("banner")).toBe(protectedHeader);
    expect(screen.getByRole("complementary", { name: "Điều hướng Admin Console" })).toBe(protectedRail);
    expect(screen.getByRole("link", { name: "Tài khoản" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByText("Trang tài khoản")).toBeTruthy();
  });

  it("does not expose protected Admin chrome on the login route", () => {
    pathname = "/admin/login";
    render(<AdminStandaloneShell><h1>Đăng nhập Admin Console</h1></AdminStandaloneShell>);

    expect(screen.getByRole("heading", { name: "Đăng nhập Admin Console" })).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Điều hướng Admin Console" })).toBeNull();
    expect(screen.queryByText("Khu vực quản trị")).toBeNull();
  });
});
