import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { GET, POST } from "../app/api/preschool/plans/route.js";
import { GET as GET_ONE, PATCH } from "../app/api/preschool/plans/[id]/route.js";
import { templatePlan } from "../lib/preschool/plans.js";

const access = vi.hoisted(() => vi.fn());
vi.mock("../lib/preschool/api.js", async (original) => ({
  ...(await original<typeof import("../lib/preschool/api.js")>()),
  preschoolAccess: access,
}));
const id = "11e10251-71cb-4b16-a505-1eb23e9ec021";
const request = (body: unknown) =>
  new Request("http://localhost/api/preschool/plans", {
    method: "POST",
    body: JSON.stringify(body),
  });
function database(data: unknown = null) {
  const chain: Record<string, any> = {};
  for (const name of ["select", "eq", "neq", "order", "not", "ilike", "update", "gte", "lte"])
    chain[name] = vi.fn(() => chain);
  chain.range = vi.fn(async () => ({ data: [], error: null }));
  chain.maybeSingle = vi.fn(async () => ({ data, error: null }));
  return { from: vi.fn(() => chain), chain };
}
describe("preschool route boundaries", () => {
  beforeEach(() => access.mockReset());
  it.each([401, 403])("does not bypass denied access (%s)", async (status) => {
    access.mockResolvedValue({
      response: NextResponse.json({ error: "denied" }, { status }),
    });
    expect(
      (await GET(new Request("http://localhost/api/preschool/plans"))).status,
    ).toBe(status);
    expect((await POST(request({}))).status).toBe(status);
    expect(
      (await PATCH(request({}), { params: Promise.resolve({ id }) })).status,
    ).toBe(status);
  });
  it("rejects impossible calendar dates before database execution", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect(
      (
        await GET(
          new Request("http://localhost/api/preschool/plans?date=2026-02-30"),
        )
      ).status,
    ).toBe(400);
    expect(db.chain.range).not.toHaveBeenCalled();
  });
  it("rejects oversized or malformed plan writes", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect((await POST(request({ id, plan: { title: "" } }))).status).toBe(400);
    expect((await POST(request({ id, plan: "x".repeat(66000) }))).status).toBe(
      400,
    );
    expect(db.from).not.toHaveBeenCalled();
  });
  it("returns a conflict instead of silently overwriting a stale revision", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    const response = await PATCH(
      request({ revision: 2, plan: templatePlan("rabbit", "4-5") }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "revision_conflict" });
    expect(db.chain.eq.mock.calls).toContainEqual(["revision", 2]);
    expect(db.chain.eq.mock.calls).toContainEqual(["user_id", "owner"]);
    expect(db.chain.neq).toHaveBeenCalledWith("generation_status", "generating");
  });
  it("loads one saved AI plan only through its owner-scoped route", async () => {
    const row = {
      id,
      revision: 2,
      archived: false,
      updated_at: "2026-09-13T00:00:00Z",
      title: "Giáo án AI đã lưu",
      age_group: "4-5",
      kind: "activity",
      content: templatePlan("rabbit", "4-5").content,
      scheduled_date: null,
      scheduled_time: null,
      generation_status: "ready",
      generation_source: "ai",
      generation_error: null,
      user_id: "owner",
    };
    const db = database(row);
    access.mockResolvedValue({ db, user: { id: "owner" } });
    const response = await GET_ONE(request({}), { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      plan: expect.objectContaining({ id, generationStatus: "ready", generationSource: "ai" }),
    });
    expect(db.chain.eq.mock.calls).toContainEqual(["user_id", "owner"]);
  });
  it("forbids combining archival and content changes", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect(
      (
        await PATCH(
          request({
            revision: 1,
            archived: true,
            plan: templatePlan("rabbit", "4-5"),
          }),
          { params: Promise.resolve({ id }) },
        )
      ).status,
    ).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("filters the archive library by owner and requested archived state", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect(
      (await GET(new Request("http://localhost/api/preschool/plans?archived=1"))).status,
    ).toBe(200);
    expect(db.chain.eq.mock.calls).toContainEqual(["user_id", "owner"]);
    expect(db.chain.eq.mock.calls).toContainEqual(["archived", true]);
  });

  it("rejects an invalid archive filter before querying", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect(
      (await GET(new Request("http://localhost/api/preschool/plans?archived=2"))).status,
    ).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("orders the calendar by scheduled date and time", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });

    expect(
      (await GET(new Request("http://localhost/api/preschool/plans?scheduled=1"))).status,
    ).toBe(200);
    expect(db.chain.order.mock.calls.slice(0, 3)).toEqual([
      ["scheduled_date", { ascending: true }],
      ["scheduled_time", { ascending: true, nullsFirst: false }],
      ["id"],
    ]);
  });

  it("loads only the visible bounded calendar range", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    const response = await GET(new Request("http://localhost/api/preschool/plans?scheduled=1&from=2026-09-14&to=2026-09-20"));
    expect(response.status).toBe(200);
    expect(db.chain.gte).toHaveBeenCalledWith("scheduled_date", "2026-09-14");
    expect(db.chain.lte).toHaveBeenCalledWith("scheduled_date", "2026-09-20");
  });

  it("rejects an incomplete, reversed or overlong calendar range", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    for (const query of [
      "from=2026-09-14",
      "from=2026-09-20&to=2026-09-14",
      "from=2026-01-01&to=2026-03-01",
    ]) {
      expect((await GET(new Request(`http://localhost/api/preschool/plans?scheduled=1&${query}`))).status).toBe(400);
    }
    expect(db.chain.range).not.toHaveBeenCalled();
  });

  it("restores only the matching archived revision", async () => {
    const db = database({
      id,
      revision: 4,
      archived: false,
      updated_at: "2026-09-13T00:00:00Z",
      title: "Kế hoạch đã khôi phục",
      age_group: "4-5",
      kind: "activity",
      content: templatePlan("rabbit", "4-5").content,
      scheduled_date: null,
      scheduled_time: null,
      user_id: "owner",
    });
    access.mockResolvedValue({ db, user: { id: "owner" } });
    const response = await PATCH(
      request({ revision: 3, archived: false }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    expect(db.chain.eq.mock.calls).toContainEqual(["revision", 3]);
    expect(db.chain.eq.mock.calls).toContainEqual(["archived", true]);
    expect(db.chain.update).toHaveBeenCalledWith({ archived: false });
  });

  it("rejects invalid archive values and archive/content combinations", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    expect(
      (await PATCH(request({ revision: 3, archived: "false" }), { params: Promise.resolve({ id }) })).status,
    ).toBe(400);
    expect(
      (await PATCH(request({ revision: 3, archived: false, plan: templatePlan("rabbit", "4-5") }), { params: Promise.resolve({ id }) })).status,
    ).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("returns a conflict when restore state is stale or already active", async () => {
    const db = database();
    access.mockResolvedValue({ db, user: { id: "owner" } });
    const response = await PATCH(
      request({ revision: 3, archived: false }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "revision_conflict" });
  });
});
