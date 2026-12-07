import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), listGuardiansForClass: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from }) }));
vi.mock("../lib/homeroom/guardians.js", () => ({ listGuardiansForClass: mocks.listGuardiansForClass, upsertGuardian: vi.fn(), verifyGuardian: vi.fn() }));
import { GET } from "../app/api/homeroom/parents/[classId]/guardians/route.js";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: "teacher" } } });
});

it("guardian revalidation authenticates before reading the class", async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  const result = await GET(new Request("http://localhost/api/guardians"), { params: Promise.resolve({ classId: "c1" }) });
  expect(result.status).toBe(401);
  expect(mocks.listGuardiansForClass).not.toHaveBeenCalled();
});

it("guardian revalidation uses the authenticated client and exact class", async () => {
  mocks.listGuardiansForClass.mockResolvedValue([{ id: "g1" }]);
  const result = await GET(new Request("http://localhost/api/guardians"), { params: Promise.resolve({ classId: "c1" }) });
  expect(result.status).toBe(200);
  expect(mocks.listGuardiansForClass).toHaveBeenCalledWith(expect.objectContaining({ auth: { getUser: mocks.getUser } }), "c1");
  expect(await result.json()).toEqual({ items: [{ id: "g1" }] });
});
