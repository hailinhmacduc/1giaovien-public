// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "../components/app-shell.js";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams(), useRouter: () => router }));
vi.mock("next/image", () => ({ default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} /> }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function shell() {
  return <QueryClientProvider client={new QueryClient()}><AppShell userName="Giáo viên" userEmail="teacher@test.local" demoMode><p>Nội dung</p></AppShell></QueryClientProvider>;
}

describe("desktop sidebar collapse", () => {
  it("toggles between the full sidebar and an icon rail while keeping link names accessible", () => {
    render(shell());
    const wrapper = screen.getByRole("navigation", { name: "Điều hướng chính" }).parentElement!;
    expect(wrapper.classList.contains("lg:w-[72px]")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Thu gọn thanh bên" }));
    expect(wrapper.classList.contains("lg:w-[72px]")).toBe(true);
    const link = screen.getByRole("link", { name: "Kho giáo án" });
    expect(link.getAttribute("title")).toBe("Kho giáo án");

    fireEvent.click(screen.getByRole("button", { name: "Mở rộng thanh bên" }));
    expect(wrapper.classList.contains("lg:w-[72px]")).toBe(false);
    expect(screen.getByRole("link", { name: "Kho giáo án" }).getAttribute("title")).toBeNull();
  });
});
