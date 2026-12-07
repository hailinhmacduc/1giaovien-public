// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  requirePlatformRole: vi.fn(),
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  listAdminAccounts: vi.fn(),
  getAdminLiveAnalytics: vi.fn(),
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

vi.mock("../lib/textbooks/platform-auth.js", () => ({
  PlatformAccessError: mocks.PlatformAccessError,
  requirePlatformRole: mocks.requirePlatformRole,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-account-service.js", () => ({ listAdminAccounts: mocks.listAdminAccounts }));
vi.mock("../lib/admin/admin-summary-service.js", () => ({ getCachedAdminSummary: mocks.getAdminLiveAnalytics }));

import { getAdminActivationCodeIssuerApiAccess, getAdminManagementApiAccess, getAdminPanelApiAccess, getStoreManagementApiAccess, requireAdminPanelAccess } from "../lib/admin/admin-access.js";
import { PlatformAccessError } from "../lib/textbooks/platform-auth.js";
import AdminPage from "../app/admin/page.js";

afterEach(cleanup);

describe("requireAdminPanelAccess", () => {
  beforeEach(() => {
    mocks.requirePlatformRole.mockReset();
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.listAdminAccounts.mockReset();
    mocks.getAdminLiveAnalytics.mockReset();
    mocks.redirect.mockReset();
    mocks.notFound.mockReset();
    mocks.createServiceSupabase.mockReturnValue({});
    mocks.listAdminAccounts.mockResolvedValue([]);
    mocks.getAdminLiveAnalytics.mockResolvedValue(undefined);
  });

  it("allows the primary content admin to read and manage the panel", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: "admin-1", role: "content_admin" });
    const db = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };

    await expect(requireAdminPanelAccess(db as never)).resolves.toEqual({ userId: "admin-1", role: "content_admin", canManagePlatform: true, canManageStore: true, canIssueActivationCodes: true });
    await expect(getAdminManagementApiAccess(db as never)).resolves.toEqual({ access: { userId: "admin-1", role: "content_admin", canManagePlatform: true, canManageStore: true, canIssueActivationCodes: true } });

    expect(mocks.requirePlatformRole).toHaveBeenCalledWith(db, ["content_admin", "content_reviewer"]);
    expect(db.rpc).toHaveBeenCalledWith("is_primary_admin");
  });

  it("allows a reviewer to read the panel and Store CMS but denies platform management and code issuing", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: "reviewer-1", role: "content_reviewer" });
    const db = { rpc: vi.fn() };

    await expect(getAdminPanelApiAccess(db as never)).resolves.toEqual({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false, canManageStore: true, canIssueActivationCodes: false } });
    await expect(getAdminActivationCodeIssuerApiAccess(db as never)).resolves.toEqual({ error: "forbidden" });
    await expect(getAdminManagementApiAccess(db as never)).resolves.toEqual({ error: "forbidden" });
    await expect(getStoreManagementApiAccess(db as never)).resolves.toEqual({ access: { userId: "reviewer-1", role: "content_reviewer", canManagePlatform: false, canManageStore: true, canIssueActivationCodes: false } });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("lets a non-primary content admin manage Store without granting platform management", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: "store-admin-1", role: "content_admin" });
    const db = { rpc: vi.fn().mockResolvedValue({ data: false, error: null }) };

    await expect(getStoreManagementApiAccess(db as never)).resolves.toMatchObject({
      access: { userId: "store-admin-1", role: "content_admin", canManagePlatform: false, canManageStore: true },
    });
    await expect(getAdminManagementApiAccess(db as never)).resolves.toEqual({ error: "forbidden" });
  });

  it("does not grant management to a non-primary content admin row", async () => {
    mocks.requirePlatformRole.mockResolvedValue({ userId: "stale-admin", role: "content_admin" });
    const db = { rpc: vi.fn().mockResolvedValue({ data: false, error: null }) };

    await expect(getAdminManagementApiAccess(db as never)).resolves.toEqual({ error: "forbidden" });
    await expect(getAdminActivationCodeIssuerApiAccess(db as never)).resolves.toEqual({ error: "forbidden" });
  });

  it("redirects unauthenticated access before the page can render", async () => {
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("unauthorized"));

    await requireAdminPanelAccess({} as never);

    expect(mocks.redirect).toHaveBeenCalledWith("/admin/login?next=/admin");
  });

  it("uses a non-enumerating forbidden boundary for non-admin users", async () => {
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("forbidden"));

    await requireAdminPanelAccess({} as never);

    expect(mocks.notFound).toHaveBeenCalledOnce();
  });

  it("rethrows unexpected authorization failures", async () => {
    const failure = new Error("database unavailable");
    mocks.requirePlatformRole.mockRejectedValue(failure);

    await expect(requireAdminPanelAccess({} as never)).rejects.toBe(failure);
  });

  it("guards the route before rendering the admin panel", async () => {
    const supabase = { auth: {}, rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    mocks.createServerSupabase.mockResolvedValue(supabase);
    mocks.requirePlatformRole.mockResolvedValue({ userId: "admin-1", role: "content_admin" });

    render(await AdminPage());

    expect(mocks.createServerSupabase).toHaveBeenCalledOnce();
    expect(mocks.requirePlatformRole).toHaveBeenCalledWith(supabase, ["content_admin", "content_reviewer"]);
    expect(mocks.createServerSupabase.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requirePlatformRole.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(screen.getByRole("heading", { name: "Tổng quan quản trị" })).toBeTruthy();
  });

  it("does not render the admin panel when the route guard denies a teacher", async () => {
    const supabase = { auth: {} };
    mocks.createServerSupabase.mockResolvedValue(supabase);
    mocks.requirePlatformRole.mockRejectedValue(new PlatformAccessError("forbidden"));
    mocks.notFound.mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });

    await expect(AdminPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(screen.queryByRole("heading", { name: "Tổng quan quản trị" })).toBeNull();
    expect(mocks.requirePlatformRole).toHaveBeenCalledWith(supabase, ["content_admin", "content_reviewer"]);
  });
});
