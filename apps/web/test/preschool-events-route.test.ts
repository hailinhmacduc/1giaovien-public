import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { GET, POST } from "../app/api/preschool/events/route.js";
import { DELETE, PATCH } from "../app/api/preschool/events/[id]/route.js";
import { emptyCalendarEvent } from "../lib/preschool/events.js";

const access = vi.hoisted(() => vi.fn());
vi.mock("../lib/preschool/api.js", async (original) => ({ ...(await original<typeof import("../lib/preschool/api.js")>()), preschoolAccess: access }));
const id = "11e10251-71cb-4b16-a505-1eb23e9ec021";
const write = (body: unknown, method = "POST") => new Request("http://localhost/api/preschool/events", { method, body: JSON.stringify(body) });
function database(data: unknown = null) {
  const chain: Record<string, any> = {};
  for (const name of ["select", "eq", "order", "update", "delete", "gte", "lte", "upsert"]) chain[name] = vi.fn(() => chain);
  chain.range = vi.fn(async () => ({ data: [], error: null }));
  chain.single = vi.fn(async () => ({ data, error: null }));
  chain.maybeSingle = vi.fn(async () => ({ data, error: null }));
  return { from: vi.fn(() => chain), chain };
}

describe("preschool calendar event routes", () => {
  beforeEach(() => access.mockReset());
  it.each([401, 403])("preserves denied access (%s)", async (status) => {
    access.mockResolvedValue({ response: NextResponse.json({ error: "denied" }, { status }) });
    expect((await GET(new Request("http://localhost/api/preschool/events?from=2026-09-14&to=2026-09-20"))).status).toBe(status);
    expect((await POST(write({}))).status).toBe(status);
    expect((await PATCH(write({}, "PATCH"), { params: Promise.resolve({ id }) })).status).toBe(status);
    expect((await DELETE(write({}, "DELETE"), { params: Promise.resolve({ id }) })).status).toBe(status);
  });
  it("requires a valid bounded calendar range", async () => {
    const db = database(); access.mockResolvedValue({ db, user: { id: "owner" } });
    for (const query of ["", "from=2026-09-14", "from=2026-09-20&to=2026-09-14", "from=2026-01-01&to=2026-03-01"]) expect((await GET(new Request(`http://localhost/api/preschool/events?${query}`))).status).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
  });
  it("filters events by owner, age and visible dates", async () => {
    const db = database(); access.mockResolvedValue({ db, user: { id: "owner" } });
    expect((await GET(new Request("http://localhost/api/preschool/events?from=2026-09-14&to=2026-09-20&age=4-5"))).status).toBe(200);
    expect(db.chain.eq.mock.calls).toContainEqual(["user_id", "owner"]);
    expect(db.chain.eq.mock.calls).toContainEqual(["age_group", "4-5"]);
    expect(db.chain.gte).toHaveBeenCalledWith("event_date", "2026-09-14");
    expect(db.chain.lte).toHaveBeenCalledWith("event_date", "2026-09-20");
  });
  it("rejects invalid event time ranges before database execution", async () => {
    const db = database(); access.mockResolvedValue({ db, user: { id: "owner" } });
    const event = { ...emptyCalendarEvent("4-5", "2026-09-14", "10:00"), title: "Hoạt động sân trường", endTime: "09:00" };
    expect((await POST(write({ id, event }))).status).toBe(400);
    expect(db.from).not.toHaveBeenCalled();
  });
  it("uses optimistic revision checks for editing and deleting", async () => {
    const db = database(); access.mockResolvedValue({ db, user: { id: "owner" } });
    const event = { ...emptyCalendarEvent("4-5", "2026-09-14"), title: "Họp phụ huynh" };
    expect((await PATCH(write({ revision: 3, event }, "PATCH"), { params: Promise.resolve({ id }) })).status).toBe(409);
    expect((await DELETE(write({ revision: 4 }, "DELETE"), { params: Promise.resolve({ id }) })).status).toBe(409);
    expect(db.chain.eq.mock.calls).toContainEqual(["revision", 3]);
    expect(db.chain.eq.mock.calls).toContainEqual(["revision", 4]);
    expect(db.chain.eq.mock.calls).toContainEqual(["user_id", "owner"]);
  });
});
