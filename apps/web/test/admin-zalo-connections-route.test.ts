import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createServerSupabase: vi.fn(),
  createServiceSupabase: vi.fn(),
  getAdminPanelApiAccess: vi.fn(),
  // Ngắt kết nối dùng cổng chặn CHẶT HƠN: gỡ kênh nhận thông báo của một giáo
  // viên là thao tác quản trị nền tảng, không phải việc của kiểm duyệt nội dung.
  getAdminManagementApiAccess: vi.fn(),
  listZaloConnections: vi.fn(),
  unlinkZaloConnection: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: mocks.createServerSupabase }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.createServiceSupabase }));
vi.mock("../lib/admin/admin-access.js", () => ({
  getAdminPanelApiAccess: mocks.getAdminPanelApiAccess,
  getAdminManagementApiAccess: mocks.getAdminManagementApiAccess,
}));
vi.mock("../lib/admin/zalo-connections-service.js", () => ({
  listZaloConnections: mocks.listZaloConnections,
  unlinkZaloConnection: mocks.unlinkZaloConnection,
}));

import { GET } from "../app/api/admin/zalo-connections/route.js";
import { DELETE } from "../app/api/admin/zalo-connections/[userId]/route.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const connection = {
  ownerUserId: USER_ID,
  email: "teacher@example.test",
  chatIdMasked: "12345678…",
  linkedAt: "2026-09-09T02:00:00.000Z",
  digestEnabled: true,
  digestSendAt: "06:00",
  lastDigestSentOn: null,
};

function deleteRequest(userId: string) {
  return DELETE(
    new Request(`http://localhost/api/admin/zalo-connections/${userId}`, { method: "DELETE" }),
    { params: Promise.resolve({ userId }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createServerSupabase.mockResolvedValue({});
  mocks.createServiceSupabase.mockReturnValue({});
  const adminAccess = { access: { userId: "admin-1", role: "content_admin", canManagePlatform: true } };
  mocks.getAdminPanelApiAccess.mockResolvedValue(adminAccess);
  mocks.getAdminManagementApiAccess.mockResolvedValue(adminAccess);
  mocks.listZaloConnections.mockResolvedValue([connection]);
  mocks.unlinkZaloConnection.mockResolvedValue(true);
});

describe("GET /api/admin/zalo-connections", () => {
  it("trả danh sách kết nối đã che chat_id cho quản trị viên", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ connections: [connection] });
  });

  it("chưa đăng nhập → 401, đăng nhập nhưng không phải admin → 403", async () => {
    mocks.getAdminPanelApiAccess.mockResolvedValue({ error: "unauthorized" });
    expect((await GET()).status).toBe(401);

    mocks.getAdminPanelApiAccess.mockResolvedValue({ error: "forbidden" });
    expect((await GET()).status).toBe(403);

    expect(mocks.listZaloConnections).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/zalo-connections/[userId]", () => {
  it("ngắt kết nối và xác nhận bằng { ok: true }", async () => {
    const response = await deleteRequest(USER_ID);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(mocks.unlinkZaloConnection).toHaveBeenCalledWith(expect.anything(), USER_ID);
  });

  it("chưa đăng nhập → 401, không đủ quyền quản trị nền tảng → 403", async () => {
    // DELETE đi qua `getAdminManagementApiAccess`, chặt hơn cổng chung của
    // Admin Console: kiểm duyệt viên nội dung xem được danh sách nhưng KHÔNG
    // được gỡ kênh nhận thông báo của giáo viên.
    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "unauthorized" });
    expect((await deleteRequest(USER_ID)).status).toBe(401);

    mocks.getAdminManagementApiAccess.mockResolvedValue({ error: "forbidden" });
    expect((await deleteRequest(USER_ID)).status).toBe(403);

    expect(mocks.unlinkZaloConnection).not.toHaveBeenCalled();
  });

  it("userId không phải uuid → 400, và RPC không hề được gọi", async () => {
    const response = await deleteRequest("khong-phai-uuid");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_input" });
    expect(mocks.unlinkZaloConnection).not.toHaveBeenCalled();
  });

  it("id không tồn tại (không hàng nào bị xoá) → 404", async () => {
    mocks.unlinkZaloConnection.mockResolvedValue(false);

    const response = await deleteRequest("22222222-2222-4222-8222-222222222222");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
