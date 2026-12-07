// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  createBrowserSupabase: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  searchParams: new URLSearchParams(),
  requirePlatformRole: vi.fn(),
  redirect: vi.fn(),
  notFound: vi.fn(),
  PlatformAccessError: class PlatformAccessError extends Error {
    code: "unauthorized" | "forbidden";

    constructor(code: "unauthorized" | "forbidden") {
      super(code);
      this.code = code;
    }
  },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
  useSearchParams: () => mocks.searchParams,
  redirect: mocks.redirect,
  notFound: mocks.notFound,
}));
vi.mock("next/image", () => ({
  default: ({ priority: _priority, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => <img {...props} />,
}));
vi.mock("../lib/supabase/client.js", () => ({ createBrowserSupabase: mocks.createBrowserSupabase }));
vi.mock("../lib/textbooks/platform-auth.js", () => ({
  PlatformAccessError: mocks.PlatformAccessError,
  requirePlatformRole: mocks.requirePlatformRole,
}));

import LoginPage from "../app/(auth)/login/page.js";
import { requireAdminPanelAccess } from "../lib/admin/admin-access.js";
import { PlatformAccessError } from "../lib/textbooks/platform-auth.js";

function signedInSupabase(role: "content_admin" | "content_reviewer" | null, roleError: { message: string } | null = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data: role ? { role } : null, error: roleError });
  const roleFilter = vi.fn(() => ({ limit: vi.fn(() => ({ maybeSingle })) }));
  const userFilter = vi.fn(() => ({ in: roleFilter }));
  const select = vi.fn(() => ({ eq: userFilter }));
  const from = vi.fn(() => ({ select }));
  const signInWithPassword = vi.fn().mockResolvedValue({ error: null, data: { user: { id: "user-1" } } });

  return { auth: { signInWithPassword }, from, userFilter, roleFilter };
}

async function signIn() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "admin@example.com" } });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Passw0rd!" } });
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledOnce());
}

describe("admin login destination", () => {
  beforeEach(() => {
    vi.stubGlobal("React", React);
    mocks.createBrowserSupabase.mockReset();
    mocks.push.mockReset();
    mocks.refresh.mockReset();
    mocks.requirePlatformRole.mockReset();
    mocks.redirect.mockReset();
    mocks.notFound.mockReset();
    mocks.searchParams = new URLSearchParams("next=/admin");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("routes a content admin to the standalone admin console after sign-in", async () => {
    const supabase = signedInSupabase("content_admin");
    mocks.createBrowserSupabase.mockReturnValue(supabase);

    render(<LoginPage />);
    await signIn();

    expect(mocks.push).toHaveBeenCalledWith("/admin");
    expect(supabase.userFilter).toHaveBeenCalledWith("user_id", "user-1");
    expect(supabase.roleFilter).toHaveBeenCalledWith("role", ["content_admin", "content_reviewer"]);
  });

  it("routes a content reviewer to the standalone admin console after sign-in", async () => {
    const supabase = signedInSupabase("content_reviewer");
    mocks.createBrowserSupabase.mockReturnValue(supabase);

    render(<LoginPage />);
    await signIn();

    expect(mocks.push).toHaveBeenCalledWith("/admin");
  });

  it("routes a user without the content admin role to the dashboard after sign-in", async () => {
    mocks.createBrowserSupabase.mockReturnValue(signedInSupabase(null));

    render(<LoginPage />);
    await signIn();

    expect(mocks.push).toHaveBeenCalledWith("/dashboard");
  });

  it("shows an error and does not navigate when the role lookup fails", async () => {
    mocks.createBrowserSupabase.mockReturnValue(signedInSupabase(null, { message: "database unavailable" }));

    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "admin@example.com" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Passw0rd!" } });
    fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));

    expect(await screen.findByText("Không thể kiểm tra quyền truy cập. Vui lòng thử lại.")).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("keeps /admin as the only login destination for anonymous admin requests", async () => {
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("unauthorized"));

    await requireAdminPanelAccess({} as never);

    expect(mocks.redirect).toHaveBeenCalledWith("/admin/login?next=/admin");
  });
});
