import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));

import { GET } from "../app/api/worksheets/exports/[id]/download/route.js";

function exportRowDb() {
  const chain: any = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.maybeSingle = async () => ({ data: { id: "export-1", status: "READY", storage_path: "org-1/ws-1/export-1/student.docx" }, error: null });
  return { from: () => chain };
}

describe("worksheet export download route", () => {
  beforeEach(() => {
    mocks.createServerSupabase.mockReset();
    mocks.createServiceSupabase.mockReset();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
      ...exportRowDb(),
    });
    mocks.createServiceSupabase.mockReturnValue({
      storage: { from: vi.fn(() => ({ createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://storage.test/export-1" }, error: null })) })) },
    });
  });

  it("signs the private worksheet object with the service client after the RLS access check", async () => {
    const response = await GET(new Request("http://localhost/api/worksheets/exports/export-1/download"), { params: Promise.resolve({ id: "export-1" }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://storage.test/export-1", expiresIn: 300 });
    expect(mocks.createServiceSupabase).toHaveBeenCalledTimes(1);
  });
});
