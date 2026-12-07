import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CUSTOM_CODE_MAX_LENGTH, normalizeCustomCode, normalizeFacebookPixelId, normalizeGtmContainerId, normalizeMeasurementId, normalizeSiteVerification, normalizeText } from "../analytics/google-config-rules.js";
import { GOOGLE_INTEGRATION_TABLE, getGoogleIntegrationConfig, invalidateGoogleIntegrationConfig, type GoogleConfigSource } from "../analytics/google-integration-config.js";

export type GoogleIntegrationView = {
  measurementId: string | null;
  siteVerification: string | null;
  gtmContainerId: string | null;
  facebookPixelId: string | null;
  customCodeTop: string | null;
  customCodeBottom: string | null;
  source: GoogleConfigSource;
  updatedAt: string | null;
};

export type GoogleIntegrationInput = {
  measurementId: string;
  siteVerification: string;
  gtmContainerId: string;
  facebookPixelId: string;
  customCodeTop: string;
  customCodeBottom: string;
};

export class GoogleIntegrationError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) {
    // Thông điệp chỉ là mã cố định: đầu vào có thể dài và mang mã tuỳ ý.
    super(code);
    this.name = "GoogleIntegrationError";
    this.code = code;
    this.status = status;
  }
}

type Row = {
  measurement_id?: string | null; site_verification?: string | null;
  gtm_container_id?: string | null; facebook_pixel_id?: string | null;
  custom_code_top?: string | null; custom_code_bottom?: string | null;
  updated_at?: string | null;
};

const COLUMNS = "measurement_id, site_verification, gtm_container_id, facebook_pixel_id, custom_code_top, custom_code_bottom, updated_at";

async function readRow(service: SupabaseClient): Promise<Row | null> {
  const result = await service.from(GOOGLE_INTEGRATION_TABLE).select(COLUMNS).maybeSingle();
  if (result.error) throw new GoogleIntegrationError("settings_unavailable", 503);
  return (result.data as Row | null) ?? null;
}

export async function getGoogleIntegrationView(service: SupabaseClient): Promise<GoogleIntegrationView> {
  const row = await readRow(service);
  const config = await getGoogleIntegrationConfig();
  return {
    measurementId: normalizeMeasurementId(row?.measurement_id),
    siteVerification: normalizeSiteVerification(row?.site_verification),
    gtmContainerId: normalizeGtmContainerId(row?.gtm_container_id),
    facebookPixelId: normalizeFacebookPixelId(row?.facebook_pixel_id),
    customCodeTop: normalizeCustomCode(row?.custom_code_top),
    customCodeBottom: normalizeCustomCode(row?.custom_code_bottom),
    source: config.source,
    updatedAt: row?.updated_at ?? null,
  };
}

/** Trả giá trị đã chuẩn hoá, hoặc ném lỗi có mã riêng cho từng trường. */
function normalizeOrThrow(raw: string, normalize: (value: unknown) => string | null, code: string): string | null {
  if (!raw.trim()) return null;
  const value = normalize(raw);
  if (!value) throw new GoogleIntegrationError(code, 400);
  return value;
}

/**
 * Mã tuỳ ý không có định dạng để kiểm, chỉ có giới hạn độ dài. Đếm bằng độ dài
 * chuỗi sau khi cắt khoảng trắng — cùng thước đo mà màn hình hiện cho người
 * dùng, để con số họ thấy khớp với con số máy chủ từ chối.
 */
function customCodeOrThrow(raw: string, code: string): string | null {
  const value = normalizeCustomCode(raw);
  if (!value) return null;
  if (value.length > CUSTOM_CODE_MAX_LENGTH) throw new GoogleIntegrationError(code, 400);
  return value;
}

export async function updateGoogleIntegration(service: SupabaseClient, actorId: string, input: GoogleIntegrationInput): Promise<GoogleIntegrationView> {
  const patch: Record<string, unknown> = {
    id: 1,
    measurement_id: normalizeOrThrow(input.measurementId, normalizeMeasurementId, "measurement_id_invalid"),
    // normalizeSiteVerification là bí danh của normalizeText: không có định
    // dạng riêng để kiểm, nên gọi thẳng thay vì bọc normalizeOrThrow — bọc lại
    // hứa hẹn một lỗi "site_verification_invalid" không bao giờ ném được.
    site_verification: normalizeText(input.siteVerification),
    gtm_container_id: normalizeOrThrow(input.gtmContainerId, normalizeGtmContainerId, "gtm_container_id_invalid"),
    facebook_pixel_id: normalizeOrThrow(input.facebookPixelId, normalizeFacebookPixelId, "facebook_pixel_id_invalid"),
    custom_code_top: customCodeOrThrow(input.customCodeTop, "custom_code_top_too_long"),
    custom_code_bottom: customCodeOrThrow(input.customCodeBottom, "custom_code_bottom_too_long"),
    updated_at: new Date().toISOString(),
    updated_by: actorId,
  };

  const result = await service.from(GOOGLE_INTEGRATION_TABLE).upsert(patch, { onConflict: "id" });
  if (result.error) throw new GoogleIntegrationError("settings_write_failed", 503);

  // Áp dụng ngay: xoá cache cấu hình để lượt dựng trang kế tiếp thấy giá trị
  // mới thay vì chờ hết 60 giây. Trang tĩnh còn thêm một nhịp ISR nữa mới đổi.
  invalidateGoogleIntegrationConfig();
  return getGoogleIntegrationView(service);
}
