import { beforeEach, describe, expect, it, vi } from "vitest";

const lessonId = "11111111-1111-4111-8111-111111111111";
const organizationId = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  user: { id: "33333333-3333-4333-8333-333333333333" } as { id: string } | null,
  lesson: { id: "11111111-1111-4111-8111-111111111111", organization_id: "22222222-2222-4222-8222-222222222222" } as { id: string; organization_id: string } | null,
  authError: null as Error | null,
  authThrows: null as Error | null,
  readError: null as Error | null,
  update: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  updateError: null as Error | null,
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));

import { DELETE } from "../app/api/lesson-plans/[id]/route.js";

function sessionDb() {
  return {
    auth: {
      getUser: vi.fn(async () => {
        if (mocks.authThrows) throw mocks.authThrows;
        return { data: { user: mocks.user }, error: mocks.authError };
      }),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: mocks.lesson, error: mocks.readError })),
        })),
      })),
    })),
  };
}

function serviceDb() {
  return {
    from: vi.fn(() => ({
      update: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            is: vi.fn(() => ({
              select: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: mocks.update, error: mocks.updateError })),
              })),
            })),
          })),
        })),
      })),
    })),
  };
}

function remove(id: string) {
  return DELETE(new Request(`http://localhost/api/lesson-plans/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  mocks.user = { id: "33333333-3333-4333-8333-333333333333" };
  mocks.lesson = { id: lessonId, organization_id: organizationId };
  mocks.authError = null;
  mocks.authThrows = null;
  mocks.readError = null;
  mocks.update = { id: lessonId };
  mocks.updateError = null;
  mocks.createServerSupabase.mockReset();
  mocks.createServiceSupabase.mockReset();
  mocks.createServerSupabase.mockResolvedValue(sessionDb());
  mocks.createServiceSupabase.mockReturnValue(serviceDb());
});

describe("DELETE /api/lesson-plans/[id]", () => {
  it("rejects a malformed UUID before constructing either database client", async () => {
    const response = await remove("not-a-uuid");

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_id" });
    expect(mocks.createServerSupabase).not.toHaveBeenCalled();
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("returns unauthorized without constructing the service client", async () => {
    mocks.user = null;

    const response = await remove(lessonId);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("maps a thrown auth lookup to a stable internal error before constructing the service client", async () => {
    mocks.authThrows = new Error("auth client unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await remove(lessonId);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: "internal_error" });
      expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("answers 401 when the caller has no session instead of failing", async () => {
    const missing = new Error("Auth session missing!");
    missing.name = "AuthSessionMissingError";
    mocks.authError = missing;
    mocks.user = null;
    const response = await remove(lessonId);
    expect(response.status).toBe(401);
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("maps an auth error response to a stable internal error before constructing the service client", async () => {
    mocks.authError = new Error("auth token rejected");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await remove(lessonId);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: "internal_error" });
      expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("maps an invisible or already-deleted lesson to not_found before constructing the service client", async () => {
    mocks.lesson = null;

    const response = await remove(lessonId);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not_found" });
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });

  it("returns no content after a compare-and-set soft delete", async () => {
    const response = await remove(lessonId);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(mocks.createServiceSupabase).toHaveBeenCalledTimes(1);
  });

  it("maps an unexpected database fault to a stable internal error", async () => {
    mocks.readError = new Error("database unavailable");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await remove(lessonId);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    } finally {
      consoleError.mockRestore();
    }
  });
});
