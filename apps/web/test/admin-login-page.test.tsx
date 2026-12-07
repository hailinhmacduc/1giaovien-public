// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  createBrowserSupabase: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  searchParams: new URLSearchParams("next=/admin"),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  useSearchParams: () => mocks.searchParams,
}));
vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} />,
}));
vi.mock("../lib/supabase/client.js", () => ({ createBrowserSupabase: mocks.createBrowserSupabase }));

import AdminLoginPage from "../components/auth/admin-login-page.js";

function signedInSupabase(role: "content_admin" | "content_reviewer" | null, roleError: { message: string } | null = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: role ? { role } : null, error: roleError });
  const limit = vi.fn(() => ({ maybeSingle }));
  const roleFilter = vi.fn(() => ({ limit }));
  const userFilter = vi.fn(() => ({ in: roleFilter }));
  const select = vi.fn(() => ({ eq: userFilter }));
  const from = vi.fn(() => ({ select }));
  const signInWithPassword = vi.fn().mockResolvedValue({ error: null, data: { user: { id: "user-1" } } });
  const signOut = vi.fn().mockResolvedValue({ error: null });

  return { auth: { signInWithPassword, signOut }, from, signOut };
}

async function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText("Email quản trị"), { target: { value: "admin@example.com" } });
  fireEvent.change(screen.getByLabelText("Mật khẩu quản trị"), { target: { value: "Passw0rd!" } });
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập Admin" }));
  await waitFor(() => expect(mocks.createBrowserSupabase).toHaveBeenCalled());
}

describe("AdminLoginPage", () => {
  beforeEach(() => {
    mocks.createBrowserSupabase.mockReset();
    mocks.push.mockReset();
    mocks.refresh.mockReset();
    mocks.searchParams = new URLSearchParams("next=/admin");
  });

  afterEach(() => cleanup());

  it("renders a role-gated Admin login surface instead of the teacher login", () => {
    render(<AdminLoginPage />);

    expect(screen.getByRole("heading", { name: "Đăng nhập Admin Console" })).toBeTruthy();
    expect(screen.getByText("Khu vực riêng cho Quản trị viên và Kiểm duyệt viên.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đăng nhập Admin" })).toBeTruthy();
    expect(screen.queryByText("Soạn bài nhẹ nhàng hơn mỗi ngày")).toBeNull();
    expect(screen.queryByText("Đăng ký miễn phí")).toBeNull();
    expect(screen.queryByRole("button", { name: "Tiếp tục với Google" })).toBeNull();
  });

  it("routes a content admin to the Admin Console", async () => {
    const supabase = signedInSupabase("content_admin");
    mocks.createBrowserSupabase.mockReturnValue(supabase);

    render(<AdminLoginPage />);
    await fillAndSubmit();

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/admin"));
    expect(supabase.signOut).not.toHaveBeenCalled();
  });

  it("routes a content reviewer to the complete Admin Console", async () => {
    const supabase = signedInSupabase("content_reviewer");
    mocks.createBrowserSupabase.mockReturnValue(supabase);

    render(<AdminLoginPage />);
    await fillAndSubmit();

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/admin"));
    expect(supabase.signOut).not.toHaveBeenCalled();
  });

  it("signs out a regular account and keeps it outside Admin", async () => {
    const supabase = signedInSupabase(null);
    mocks.createBrowserSupabase.mockReturnValue(supabase);

    render(<AdminLoginPage />);
    await fillAndSubmit();

    expect((await screen.findByRole("alert")).textContent).toContain("Tài khoản này không có quyền truy cập Admin.");
    expect(supabase.signOut).toHaveBeenCalledOnce();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
