import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  loadEntry: vi.fn(),
  loadOverrideForOccurrence: vi.fn(),
  applyEntryWritePlan: vi.fn(),
  createEntry: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/timetable/queries.js", () => ({
  loadEntry: mocks.loadEntry, loadOverrideForOccurrence: mocks.loadOverrideForOccurrence,
}));
vi.mock("../lib/timetable/mutations.js", () => ({
  applyEntryWritePlan: mocks.applyEntryWritePlan, createEntry: mocks.createEntry,
}));

import { PATCH, DELETE } from "../app/api/timetable/entries/[id]/route.js";
import { POST } from "../app/api/timetable/entries/route.js";
import { readScopeAndDate } from "../lib/timetable/entry-scope.js";

describe("readScopeAndDate", () => {
  it("returns null when scope is missing entirely", () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?date=2026-10-05");
    expect(readScopeAndDate(request)).toBeNull();
  });

  it("returns null for a garbage scope", () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=nonsense&date=2026-10-05");
    expect(readScopeAndDate(request)).toBeNull();
  });

  it("returns null when date is missing", () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=one");
    expect(readScopeAndDate(request)).toBeNull();
  });

  it("returns null for a syntactically shaped but calendar-invalid date", () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=one&date=2026-13-45");
    expect(readScopeAndDate(request)).toBeNull();
  });

  it.each(["one", "future", "all"] as const)("accepts scope=%s with a valid date", (scope) => {
    const request = new Request(`http://localhost/api/timetable/entries/e1?scope=${scope}&date=2026-10-05`);
    expect(readScopeAndDate(request)).toEqual({ scope, date: "2026-10-05" });
  });
});

describe("DELETE /api/timetable/entries/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } } }) },
    });
  });

  it("rejects a request with no ?scope= as 400 and never reaches the write layer", async () => {
    // Đây là bài kiểm thử hồi quy cho lỗi Critical: thiếu ?scope= từng bị coi
    // là scope=all, xoá sạch cả mẫu lặp thay vì trả 400.
    const request = new Request("http://localhost/api/timetable/entries/e1?date=2026-10-05", { method: "DELETE" });
    const response = await DELETE(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(400);
    expect(mocks.loadEntry).not.toHaveBeenCalled();
    expect(mocks.applyEntryWritePlan).not.toHaveBeenCalled();
  });
});

const ENTRY = {
  id: "e1", termId: "t1", dayOfWeek: 2, periodId: "p1",
  kind: "lesson", title: "Toán", subjectId: null, subjectLabel: "Toán",
  classLabel: "6A1", room: "101", note: null,
  effectiveFrom: "2026-09-01", effectiveTo: "2027-01-15",
};

describe("PATCH /api/timetable/entries/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } } }) },
    });
    mocks.loadEntry.mockResolvedValue(ENTRY);
    mocks.loadOverrideForOccurrence.mockResolvedValue(null);
    mocks.applyEntryWritePlan.mockResolvedValue(undefined);
  });

  it("F2: rejects periodId at scope=one as 400 and never reaches the write layer", async () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=one&date=2026-10-05", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ periodId: "22222222-2222-2222-2222-222222222222" }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(400);
    expect(mocks.loadEntry).not.toHaveBeenCalled();
    expect(mocks.applyEntryWritePlan).not.toHaveBeenCalled();
  });

  it("F2: rejects dayOfWeek at scope=one as 400 and never reaches the write layer", async () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=one&date=2026-10-05", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ dayOfWeek: 4 }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(400);
    expect(mocks.loadEntry).not.toHaveBeenCalled();
    expect(mocks.applyEntryWritePlan).not.toHaveBeenCalled();
  });

  it("F2: periodId at scope=all still reaches the write layer (entry-only fields are fine there)", async () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=all&date=2026-10-05", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ periodId: "22222222-2222-2222-2222-222222222222" }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(200);
    expect(mocks.applyEntryWritePlan).toHaveBeenCalled();
  });

  it("F1: scope=one loads the existing override for that occurrence and carries a preserved move forward", async () => {
    mocks.loadOverrideForOccurrence.mockResolvedValue({
      action: "moved", movedToDate: "2026-10-07", movedToPeriodId: "p2",
    });
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=one&date=2026-10-05", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ room: "777" }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(200);
    expect(mocks.loadOverrideForOccurrence).toHaveBeenCalledWith(expect.anything(), "u1", "e1", "2026-10-05");
    const [, , , ops] = mocks.applyEntryWritePlan.mock.calls[0] as [unknown, unknown, unknown, unknown[]];
    expect(ops).toEqual([{
      op: "upsert-override", entryId: "e1", occursOn: "2026-10-05", action: "moved",
      patch: { room: "777", movedToDate: "2026-10-07", movedToPeriodId: "p2" },
    }]);
  });

  it("never loads an existing override for scope != one", async () => {
    const request = new Request("http://localhost/api/timetable/entries/e1?scope=all&date=2026-10-05", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ room: "777" }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: "e1" }) });
    expect(response.status).toBe(200);
    expect(mocks.loadOverrideForOccurrence).not.toHaveBeenCalled();
  });
});

describe("POST /api/timetable/entries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerSupabase.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u1" } } }) },
    });
  });

  it("rejects a calendar-invalid effectiveFrom with 400 and never reaches createEntry", async () => {
    // "2026-13-45" đúng hình dạng YYYY-MM-DD nhưng tháng 13 không tồn tại;
    // phải chặn ở boundary, không để lọt xuống tầng ghi rồi mới bị Postgres từ chối.
    const body = {
      termId: "11111111-1111-1111-1111-111111111111",
      dayOfWeek: 2,
      periodId: "22222222-2222-2222-2222-222222222222",
      kind: "lesson",
      title: "Toán",
      effectiveFrom: "2026-13-45",
      effectiveTo: "2027-01-15",
    };
    const request = new Request("http://localhost/api/timetable/entries", {
      method: "POST", body: JSON.stringify(body),
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });
});
