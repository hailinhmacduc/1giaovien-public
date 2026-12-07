import { beforeEach, expect, it, vi } from "vitest";

// Spy này chứng minh lưu xong xoá cache cấu hình. Dùng vi.mock chứ không spyOn
// vì service import hàm đó trực tiếp ở tầng module.
const spies = vi.hoisted(() => ({ config: vi.fn() }));
vi.mock("../lib/analytics/google-integration-config.js", async () => {
  const actual = await vi.importActual<typeof import("../lib/analytics/google-integration-config.js")>("../lib/analytics/google-integration-config.js");
  return {
    ...actual,
    invalidateGoogleIntegrationConfig: spies.config,
    getGoogleIntegrationConfig: vi.fn(async () => ({
      measurementId: null, siteVerification: null, gtmContainerId: null, facebookPixelId: null,
      customCodeTop: null, customCodeBottom: null, source: "database" as const,
    })),
  };
});

import { CUSTOM_CODE_MAX_LENGTH } from "../lib/analytics/google-config-rules.js";
import { getGoogleIntegrationView, updateGoogleIntegration } from "../lib/admin/google-integration-service.js";

const configSpy = spies.config;

const EMPTY_INPUT = {
  measurementId: "", siteVerification: "", gtmContainerId: "", facebookPixelId: "",
  customCodeTop: "", customCodeBottom: "",
};

function fakeService(row: Record<string, unknown> | null) {
  // Khai rõ tham số: nếu không, vi.fn() suy ra chữ ký không tham số, khiến
  // `.mock.calls[0]![0]` không qua được typecheck (tuple rỗng `[]`).
  const upsert = vi.fn(async (_patch: Record<string, unknown>, _options?: { onConflict?: string }) => ({ error: null }));
  const maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  return { upsert, client: { from: vi.fn(() => ({ select: vi.fn(() => ({ maybeSingle })), upsert })) } };
}

beforeEach(() => { vi.clearAllMocks(); });

it("view trả về đúng các mã đã lưu", async () => {
  const { client } = fakeService({
    measurement_id: "G-ABC12345", site_verification: "verify-1",
    gtm_container_id: "GTM-ABC1234", facebook_pixel_id: "123456789012345",
    custom_code_top: "<script>a</script>", custom_code_bottom: "<script>b</script>",
    updated_at: "2026-01-01T00:00:00.000Z",
  });
  const view = await getGoogleIntegrationView(client as never);
  expect(view.measurementId).toBe("G-ABC12345");
  expect(view.gtmContainerId).toBe("GTM-ABC1234");
  expect(view.facebookPixelId).toBe("123456789012345");
  expect(view.customCodeTop).toBe("<script>a</script>");
  expect(view.customCodeBottom).toBe("<script>b</script>");
  expect(view.updatedAt).toBe("2026-01-01T00:00:00.000Z");
});

it("từng mã sai định dạng ném đúng mã lỗi của riêng nó", async () => {
  const { client } = fakeService(null);
  await expect(updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, measurementId: "UA-123" }))
    .rejects.toMatchObject({ code: "measurement_id_invalid", status: 400 });
  await expect(updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, gtmContainerId: "GA-123" }))
    .rejects.toMatchObject({ code: "gtm_container_id_invalid", status: 400 });
  // Lỗi hay gặp nhất: dán cả đoạn mã nhúng thay vì dán riêng mã Pixel.
  await expect(updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, facebookPixelId: "fbq('init','123')" }))
    .rejects.toMatchObject({ code: "facebook_pixel_id_invalid", status: 400 });
});

it("gtm container id sống sót qua vòng DB → view → lưu", async () => {
  // fakeService(null) mô phỏng select() luôn trả về hàng ban đầu (null), nên
  // view trả về ngay sau lưu (đọc lại qua CÙNG client giả) không phản ánh bản
  // ghi vừa upsert. Vì vậy nửa đầu chỉ kiểm `written`, nửa sau dùng một client
  // giả mới mô phỏng hàng đã có trong DB.
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, gtmContainerId: "gtm-abc1234" });
  const written = upsert.mock.calls[0]![0] as { gtm_container_id: string };
  expect(written.gtm_container_id).toBe("GTM-ABC1234");

  const { client: readClient } = fakeService({ gtm_container_id: "GTM-ABC1234" });
  const readBack = await getGoogleIntegrationView(readClient as never);
  expect(readBack.gtmContainerId).toBe("GTM-ABC1234");
});

it("facebook pixel id sống sót qua vòng DB → view → lưu", async () => {
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, facebookPixelId: " 123456789012345 " });
  const written = upsert.mock.calls[0]![0] as { facebook_pixel_id: string };
  expect(written.facebook_pixel_id).toBe("123456789012345");

  const { client: readClient } = fakeService({ facebook_pixel_id: "123456789012345" });
  const readBack = await getGoogleIntegrationView(readClient as never);
  expect(readBack.facebookPixelId).toBe("123456789012345");
});

/**
 * Đoạn mã phải xuống database y nguyên. Nếu một bước nào đó escape hay lọc bớt,
 * đoạn nhúng sẽ hỏng lặng lẽ và người vận hành không hiểu vì sao công cụ của họ
 * không chạy — nên khẳng định bằng đoạn có đủ dấu nháy, dấu bé và dấu và.
 */
it("mã tuỳ ý xuống DB nguyên vẹn, không bị escape hay lọc", async () => {
  const top = "<script>if(1<2){window.x='a&b';}</script>";
  const bottom = "<noscript><img src=\"https://e.test/t?id=1&ev=PageView\"/></noscript>";
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, customCodeTop: top, customCodeBottom: bottom });
  const written = upsert.mock.calls[0]![0] as { custom_code_top: string; custom_code_bottom: string };
  expect(written.custom_code_top).toBe(top);
  expect(written.custom_code_bottom).toBe(bottom);
});

it("ô mã để trống ghi xuống null, không phải chuỗi rỗng", async () => {
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, customCodeTop: "   " });
  const written = upsert.mock.calls[0]![0] as { custom_code_top: unknown; custom_code_bottom: unknown };
  expect(written.custom_code_top).toBeNull();
  expect(written.custom_code_bottom).toBeNull();
});

it("mã tuỳ ý quá dài bị từ chối, và báo đúng ô nào", async () => {
  const tooLong = "a".repeat(CUSTOM_CODE_MAX_LENGTH + 1);
  const { client } = fakeService(null);
  await expect(updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, customCodeTop: tooLong }))
    .rejects.toMatchObject({ code: "custom_code_top_too_long", status: 400 });
  await expect(updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, customCodeBottom: tooLong }))
    .rejects.toMatchObject({ code: "custom_code_bottom_too_long", status: 400 });
});

it("đúng bằng giới hạn thì vẫn lưu được — biên là hợp lệ", async () => {
  const exact = "a".repeat(CUSTOM_CODE_MAX_LENGTH);
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, customCodeTop: exact });
  const written = upsert.mock.calls[0]![0] as { custom_code_top: string };
  expect(written.custom_code_top).toHaveLength(CUSTOM_CODE_MAX_LENGTH);
});

it("lưu xong xoá cache cấu hình để mã mới áp dụng ngay", async () => {
  const { client } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-1", { ...EMPTY_INPUT, measurementId: "G-ABC12345" });
  expect(configSpy).toHaveBeenCalledTimes(1);
});

it("mỗi lần ghi đều để lại vết ai sửa và sửa lúc nào", async () => {
  const { client, upsert } = fakeService(null);
  await updateGoogleIntegration(client as never, "actor-9", { ...EMPTY_INPUT, measurementId: "G-ABC12345" });
  const written = upsert.mock.calls[0]![0] as { updated_by: string; updated_at: string };
  expect(written.updated_by).toBe("actor-9");
  expect(Number.isNaN(Date.parse(written.updated_at))).toBe(false);
});

it("ghi hỏng thì ném lỗi có mã riêng, không ném lỗi thô của database", async () => {
  const upsert = vi.fn(async (_patch: Record<string, unknown>) => ({ error: { message: "duplicate key ..." } }));
  const maybeSingle = vi.fn(async () => ({ data: null, error: null }));
  const client = { from: vi.fn(() => ({ select: vi.fn(() => ({ maybeSingle })), upsert })) };
  await expect(updateGoogleIntegration(client as never, "actor-1", EMPTY_INPUT))
    .rejects.toMatchObject({ code: "settings_write_failed", status: 503 });
});
