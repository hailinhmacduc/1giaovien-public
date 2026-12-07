import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ service: vi.fn() }));
vi.mock("../lib/supabase/service.js", () => ({ createServiceSupabase: mocks.service }));

import { getGoogleIntegrationConfig, invalidateGoogleIntegrationConfig } from "../lib/analytics/google-integration-config.js";

/** Supabase client giả: chỉ cần chuỗi from().select().maybeSingle(). */
function supabaseReturning(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn(async () => result);
  return { from: vi.fn(() => ({ select: vi.fn(() => ({ maybeSingle })) })) };
}

beforeEach(() => {
  vi.clearAllMocks(); vi.unstubAllEnvs();
  invalidateGoogleIntegrationConfig();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("DB có giá trị thì thắng env", async () => {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-FROMENV");
  mocks.service.mockReturnValue(supabaseReturning({
    data: { measurement_id: "G-FROMDB", site_verification: "verify-db", gtm_container_id: "GTM-FROMDB", facebook_pixel_id: "123456789012345" },
    error: null,
  }));
  const config = await getGoogleIntegrationConfig();
  expect(config.source).toBe("database");
  expect(config.measurementId).toBe("G-FROMDB");
  expect(config.siteVerification).toBe("verify-db");
  expect(config.gtmContainerId).toBe("GTM-FROMDB");
  expect(config.facebookPixelId).toBe("123456789012345");
});

it("DB trống thì rơi về env", async () => {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-FROMENV");
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: null }));
  const config = await getGoogleIntegrationConfig();
  expect(config.source).toBe("environment");
  expect(config.measurementId).toBe("G-FROMENV");
});

it("không cấu hình ở đâu cả thì source là none", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: null }));
  const config = await getGoogleIntegrationConfig();
  expect(config).toEqual({
    measurementId: null, siteVerification: null, gtmContainerId: null, facebookPixelId: null,
    customCodeTop: null, customCodeBottom: null, source: "none",
  });
});

it("gtm container id: DB thắng env, và env một mình cũng đủ để nguồn là environment", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: { gtm_container_id: "GTM-FROMDB" }, error: null }));
  const fromDb = await getGoogleIntegrationConfig();
  expect(fromDb.source).toBe("database");
  expect(fromDb.gtmContainerId).toBe("GTM-FROMDB");

  invalidateGoogleIntegrationConfig();
  vi.stubEnv("NEXT_PUBLIC_GTM_CONTAINER_ID", "GTM-FROMENV");
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: null }));
  const fromEnv = await getGoogleIntegrationConfig();
  expect(fromEnv.source).toBe("environment");
  expect(fromEnv.gtmContainerId).toBe("GTM-FROMENV");
});

it("facebook pixel: DB thắng env, và env một mình cũng đủ để nguồn là environment", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: { facebook_pixel_id: "123456789012345" }, error: null }));
  const fromDb = await getGoogleIntegrationConfig();
  expect(fromDb.source).toBe("database");
  expect(fromDb.facebookPixelId).toBe("123456789012345");

  invalidateGoogleIntegrationConfig();
  vi.stubEnv("NEXT_PUBLIC_FACEBOOK_PIXEL_ID", "987654321098765");
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: null }));
  const fromEnv = await getGoogleIntegrationConfig();
  expect(fromEnv.source).toBe("environment");
  expect(fromEnv.facebookPixelId).toBe("987654321098765");
});

it("mã tuỳ ý đi nguyên vẹn từ DB ra, và một mình nó cũng đủ để nguồn là database", async () => {
  const top = "<script>window.top1=1;</script>";
  const bottom = "<noscript><img src=\"https://e.test/t\"/></noscript>";
  mocks.service.mockReturnValue(supabaseReturning({ data: { custom_code_top: top, custom_code_bottom: bottom }, error: null }));
  const config = await getGoogleIntegrationConfig();
  expect(config.source).toBe("database");
  expect(config.customCodeTop).toBe(top);
  expect(config.customCodeBottom).toBe(bottom);
});

/**
 * Mã tuỳ ý là mã chạy trong trình duyệt của mọi khách. Nó chỉ được đến từ một
 * nơi có kiểm soát quyền và có vết kiểm toán, nên KHÔNG có đường biến môi
 * trường — đặt biến trên máy chủ không được phép biến thành đường tắt.
 */
it("mã tuỳ ý không có đường biến môi trường", async () => {
  vi.stubEnv("NEXT_PUBLIC_CUSTOM_CODE_TOP", "<script>evil</script>");
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: null }));
  const config = await getGoogleIntegrationConfig();
  expect(config.customCodeTop).toBeNull();
  expect(config.customCodeBottom).toBeNull();
});

it("DATABASE HỎNG KHÔNG BAO GIỜ NÉM LỖI — rơi về env", async () => {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-FROMENV");
  mocks.service.mockReturnValue(supabaseReturning({ data: null, error: { message: "select \"secret\" from ..." } }));
  const config = await getGoogleIntegrationConfig();
  expect(config.source).toBe("environment");
  expect(config.measurementId).toBe("G-FROMENV");
});

it("client Supabase ném ngay lúc dựng cũng không làm sập trang", async () => {
  vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-FROMENV");
  mocks.service.mockImplementation(() => { throw new Error("supabaseUrl is required"); });
  const config = await getGoogleIntegrationConfig();
  expect(config.source).toBe("environment");
});

it("cache 60 giây: đọc hai lần chỉ truy vấn một lần", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: { measurement_id: "G-CACHED" }, error: null }));
  await getGoogleIntegrationConfig();
  await getGoogleIntegrationConfig();
  expect(mocks.service).toHaveBeenCalledTimes(1);
});

it("invalidate xong thì truy vấn lại ngay", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: { measurement_id: "G-CACHED" }, error: null }));
  await getGoogleIntegrationConfig();
  invalidateGoogleIntegrationConfig();
  await getGoogleIntegrationConfig();
  expect(mocks.service).toHaveBeenCalledTimes(2);
});

it("giá trị DB sai định dạng bị loại như env, không lọt xuống trang", async () => {
  mocks.service.mockReturnValue(supabaseReturning({ data: { measurement_id: "UA-123", gtm_container_id: "GA-1", facebook_pixel_id: "abc" }, error: null }));
  const config = await getGoogleIntegrationConfig();
  expect(config.measurementId).toBeNull();
  expect(config.gtmContainerId).toBeNull();
  expect(config.facebookPixelId).toBeNull();
});
