import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  db: { auth: { getUser: vi.fn() }, from: vi.fn() },
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  assertEntitlement: vi.fn(),
  resolveOrganizationId: vi.fn(),
  listEvents: vi.fn(),
  enqueueHomeroomDraft: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/billing/service.js", () => ({ assertEntitlement: mocks.assertEntitlement }));
vi.mock("../lib/homeroom/context.js", () => ({ resolveOrganizationId: mocks.resolveOrganizationId }));
vi.mock("../lib/homeroom/events.js", () => ({ listEvents: mocks.listEvents }));
vi.mock("../lib/homeroom/ai.js", () => ({ enqueueHomeroomDraft: mocks.enqueueHomeroomDraft }));

import { POST } from "../app/api/homeroom/development/[classId]/ai-comment/route.js";

const classId = "11111111-1111-4111-8111-111111111111";
const studentId = "22222222-2222-4222-8222-222222222222";
const context = { params: Promise.resolve({ classId }) };

/** Đếm bản ghi: `.select(cột, { count, head }).eq(...)` trả `{ count }`. */
function countTable(count: number) {
  return { select: () => ({ eq: () => Promise.resolve({ count, error: null }) }) };
}

function studentTable() {
  return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { full_name: "Bùi Quang Duy" } }) }) }) };
}

function request() {
  return new Request("http://localhost/api/homeroom/development/x/ai-comment", {
    method: "POST",
    body: JSON.stringify({ studentId }),
  });
}

beforeEach(() => {
  mocks.createServerSupabase.mockReset();
  mocks.createServiceSupabase.mockReset();
  mocks.assertEntitlement.mockReset();
  mocks.resolveOrganizationId.mockReset();
  mocks.listEvents.mockReset();
  mocks.enqueueHomeroomDraft.mockReset();
  mocks.db.auth.getUser.mockReset();
  mocks.db.from.mockReset();

  mocks.createServerSupabase.mockResolvedValue(mocks.db);
  mocks.createServiceSupabase.mockReturnValue({});
  mocks.assertEntitlement.mockResolvedValue({});
  mocks.resolveOrganizationId.mockResolvedValue("org-1");
  mocks.db.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } }, error: null });
  mocks.enqueueHomeroomDraft.mockResolvedValue({ jobId: "job-1" });
});

describe("POST /api/homeroom/development/[classId]/ai-comment", () => {
  it("từ chối viết nhận xét khi học sinh chưa có dữ liệu nào", async () => {
    mocks.listEvents.mockResolvedValue([]);
    mocks.db.from.mockImplementation((table: string) => (table === "homeroom_students" ? studentTable() : countTable(0)));

    const response = await POST(request(), context);

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ error: "insufficient_data" });
    expect(mocks.enqueueHomeroomDraft).not.toHaveBeenCalled();
  });

  it("vẫn xếp hàng khi học sinh đã có ít nhất một bản ghi điểm danh", async () => {
    mocks.listEvents.mockResolvedValue([]);
    mocks.db.from.mockImplementation((table: string) =>
      table === "homeroom_students" ? studentTable() : countTable(table === "homeroom_attendance_records" ? 12 : 0),
    );

    const response = await POST(request(), context);

    expect(response.status).toBe(202);
    expect(mocks.enqueueHomeroomDraft).toHaveBeenCalledOnce();
  });
});
