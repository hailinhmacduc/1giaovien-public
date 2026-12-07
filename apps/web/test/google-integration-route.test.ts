import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ panel: vi.fn(), management: vi.fn(), view: vi.fn(), update: vi.fn(), service: vi.fn() }));
vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.service }));
vi.mock("../lib/admin/admin-access.js", () => ({ getAdminPanelApiAccess: mocks.panel, getAdminManagementApiAccess: mocks.management }));
vi.mock("../lib/admin/google-integration-service.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/admin/google-integration-service.js")>("../lib/admin/google-integration-service.js");
  return { ...actual, getGoogleIntegrationView: mocks.view, updateGoogleIntegration: mocks.update };
});

import { GET, PATCH } from "../app/api/admin/google-integration/route.js";
import { GoogleIntegrationError } from "../lib/admin/google-integration-service.js";

const VIEW = { measurementId: "G-ABC12345", siteVerification: null, gtmContainerId: null, facebookPixelId: null, customCodeTop: null, customCodeBottom: null, source: "database", updatedAt: null };
const BODY = { measurementId: "G-ABC12345", siteVerification: "", gtmContainerId: "", facebookPixelId: "", customCodeTop: "", customCodeBottom: "" };

function patchRequest(body: unknown) {
  return new Request("https://app.test/api/admin/google-integration", { method: "PATCH", body: JSON.stringify(body) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.panel.mockResolvedValue({ access: { userId: "actor-1", role: "content_admin" } });
  mocks.management.mockResolvedValue({ access: { userId: "actor-1", role: "content_admin" } });
  mocks.view.mockResolvedValue(VIEW);
  mocks.update.mockResolvedValue(VIEW);
  mocks.service.mockReturnValue({});
});

it("GET cần quyền admin", async () => {
  mocks.panel.mockResolvedValue({ error: "unauthorized" });
  expect((await GET()).status).toBe(401);
  mocks.panel.mockResolvedValue({ error: "forbidden" });
  expect((await GET()).status).toBe(403);
  expect(mocks.view).not.toHaveBeenCalled();
});

it("PATCH cần quyền primary admin, không phải chỉ admin", async () => {
  mocks.management.mockResolvedValue({ error: "forbidden" });
  const response = await PATCH(patchRequest(BODY));
  expect(response.status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});

it("GET trả view và không có trường khoá nào", async () => {
  const response = await GET();
  expect(response.status).toBe(200);
  const body = await response.json() as Record<string, unknown>;
  expect(body.settings).toEqual(VIEW);
  expect(JSON.stringify(body)).not.toContain("private_key");
  expect(JSON.stringify(body)).not.toContain("service_account_key_encrypted");
});

it("PATCH đọc gtmContainerId từ thân request và truyền xuống dịch vụ", async () => {
  const response = await PATCH(patchRequest({ ...BODY, gtmContainerId: "GTM-ABC1234" }));
  expect(response.status).toBe(200);
  const [, , input] = mocks.update.mock.calls[0] as unknown as [unknown, unknown, { gtmContainerId: string }];
  expect(input.gtmContainerId).toBe("GTM-ABC1234");
});

it("PATCH chuyển mã lỗi của dịch vụ thành status tương ứng", async () => {
  mocks.update.mockRejectedValue(new GoogleIntegrationError("measurement_id_invalid", 400));
  const response = await PATCH(patchRequest(BODY));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "measurement_id_invalid" });
});

it("PATCH thiếu khoá mã hoá trả 503 kèm mã rõ ràng", async () => {
  mocks.update.mockRejectedValue(new GoogleIntegrationError("secret_key_missing", 503));
  const response = await PATCH(patchRequest(BODY));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "secret_key_missing" });
});

it("PATCH thân request không phải JSON trả 400", async () => {
  const response = await PATCH(new Request("https://app.test/api/admin/google-integration", { method: "PATCH", body: "{" }));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_input" });

  for (const body of ["[]", "5", "null", '"chuỗi"']) {
    const objectCheckResponse = await PATCH(new Request("https://app.test/api/admin/google-integration", { method: "PATCH", body }));
    expect(objectCheckResponse.status).toBe(400);
    expect(await objectCheckResponse.json()).toEqual({ error: "invalid_input" });
  }
});

it("thân request quá lớn bị chặn trước khi parse", async () => {
  const huge = JSON.stringify({ customCodeTop: "x".repeat(200_000) });
  const response = await PATCH(new Request("https://app.test/api/admin/google-integration", { method: "PATCH", body: huge }));
  expect(response.status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();

  // "𝌆" là một ký tự 4-byte UTF-8 (2 đơn vị mã UTF-16): 60 nghìn ký tự này chỉ
  // dài 120 nghìn đơn vị UTF-16 — DƯỚI giới hạn nếu đếm bằng .length — nhưng
  // 240 nghìn byte, tức vượt. Chứng minh việc đếm bằng byteLength thật sự có
  // hiệu lực, chứ không chỉ là đổi cách viết biểu thức.
  const hugeMultiByte = JSON.stringify({ customCodeTop: "𝌆".repeat(60_000) });
  const multiByteResponse = await PATCH(new Request("https://app.test/api/admin/google-integration", { method: "PATCH", body: hugeMultiByte }));
  expect(multiByteResponse.status).toBe(400);
  expect(mocks.update).not.toHaveBeenCalled();
});

it("PATCH lỗi lạ không làm lộ chi tiết ra ngoài", async () => {
  mocks.update.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:5432"));
  const response = await PATCH(patchRequest(BODY));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
});
