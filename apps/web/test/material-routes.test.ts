import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createServerSupabase: vi.fn(), createServiceSupabase: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));

import { DELETE, PATCH } from "../app/api/materials/[id]/route.js";
import { GET as DOWNLOAD } from "../app/api/materials/[id]/download/route.js";
import { GET as PREVIEW } from "../app/api/materials/[id]/preview/route.js";

describe("material id routes", () => {
  it.each([
    ["PATCH", (id: string) => PATCH(new Request("http://localhost/api/materials/bad", { method: "PATCH" }), { params: Promise.resolve({ id }) })],
    ["DELETE", (id: string) => DELETE(new Request("http://localhost/api/materials/bad", { method: "DELETE" }), { params: Promise.resolve({ id }) })],
    ["DOWNLOAD", (id: string) => DOWNLOAD(new Request("http://localhost/api/materials/bad/download"), { params: Promise.resolve({ id }) })],
    ["PREVIEW", (id: string) => PREVIEW(new Request("http://localhost/api/materials/bad/preview"), { params: Promise.resolve({ id }) })],
  ])("returns stable 400 for a malformed UUID on %s before auth or database access", async (_name, invoke) => {
    const response = await invoke("not-a-uuid");
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_id" });
    expect(mocks.createServerSupabase).not.toHaveBeenCalled();
    expect(mocks.createServiceSupabase).not.toHaveBeenCalled();
  });
});
