import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn(), auth: vi.fn(), getAccountEntitlement: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/licensing/account-entitlement.js", () => ({ getAccountEntitlement: mocks.getAccountEntitlement }));

import { GET } from "../app/api/dashboard/route.js";

let filters: Array<[string, unknown]> = [];

function query(result: { data?: unknown; count?: number | null; error?: Error | null }) {
  const value = { data: result.data ?? null, count: result.count ?? null, error: result.error ?? null };
  const pending = Promise.resolve(value);
  const chain = {
    order: vi.fn(() => chain),
    limit: vi.fn(() => pending),
    eq: vi.fn((column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    }),
    maybeSingle: vi.fn(() => pending),
    then: pending.then.bind(pending),
  };
  return { select: vi.fn(() => chain) };
}

beforeEach(() => {
  filters = [];
  mocks.auth.mockReset();
  mocks.auth.mockResolvedValue({ data: { user: { id: "teacher-1" } }, error: null });
  mocks.createServerSupabase.mockReset();
  mocks.getAccountEntitlement.mockReset();
  mocks.getAccountEntitlement.mockResolvedValue({ hasAccess: true });
  const results = [
    { data: [{ code: "primary", name_vi: "Tiểu học" }] },
    { data: [{ id: 3, education_level_code: "primary", name_vi: "Lớp 3" }] },
    { data: [{ id: "subject-1", name_vi: "Toán" }] },
    { data: [{ id: "lesson-1", title: "Bài một", status: "draft", updated_at: "2026-08-20T00:00:00.000Z" }] },
    { count: 1 },
    { data: { full_name: "Cô Minh Anh" } },
  ];
  mocks.createServerSupabase.mockResolvedValue({ auth: { getUser: mocks.auth }, from: vi.fn(() => query(results.shift() ?? {})) });
});

describe("GET /api/dashboard", () => {
  it("keeps the response narrow and derives the greeting only after session authentication", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ greetingName: "Anh", totalLessons: 1, recentLessons: [{ id: "lesson-1", title: "Bài một" }] });
    expect(filters.filter(([column, value]) => column === "source_mode" && value === "authored")).toHaveLength(2);
  });

  it("returns 401 before querying tables when the request has no user", async () => {
    mocks.auth.mockResolvedValue({ data: { user: null }, error: null });
    const response = await GET();
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
  });

  it("returns payment-required before loading dashboard data for an unlicensed account", async () => {
    mocks.getAccountEntitlement.mockResolvedValue({ hasAccess: false });
    const response = await GET();
    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toEqual({ error: "subscription_required" });
  });
});
