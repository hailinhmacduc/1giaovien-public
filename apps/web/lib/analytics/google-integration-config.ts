import "server-only";
import { createServiceSupabase } from "../supabase/service.js";
import { normalizeCustomCode, normalizeFacebookPixelId, normalizeGtmContainerId, normalizeMeasurementId, normalizeSiteVerification } from "./google-config-rules.js";

export type GoogleConfigSource = "database" | "environment" | "none";

export type GoogleIntegrationConfig = {
  measurementId: string | null;
  siteVerification: string | null;
  gtmContainerId: string | null;
  facebookPixelId: string | null;
  customCodeTop: string | null;
  customCodeBottom: string | null;
  source: GoogleConfigSource;
};

export const GOOGLE_INTEGRATION_TABLE = "google_integration_settings";
const TTL_MS = 60_000;
const COLUMNS = "measurement_id, site_verification, gtm_container_id, facebook_pixel_id, custom_code_top, custom_code_bottom";

type Entry = { promise: Promise<GoogleIntegrationConfig>; expiresAt: number };
let entry: Entry | null = null;

type Row = {
  measurement_id?: string | null; site_verification?: string | null;
  gtm_container_id?: string | null; facebook_pixel_id?: string | null;
  custom_code_top?: string | null; custom_code_bottom?: string | null;
};

/**
 * Biến môi trường chỉ còn là đường dự phòng cho các mã có thể đã đặt sẵn trên
 * Coolify từ trước. Hai ô mã tuỳ ý cố ý KHÔNG có đường env: đó là mã tuỳ ý chạy
 * trên mọi trang, chỉ nên đến từ một nơi có kiểm soát quyền và có vết kiểm toán.
 */
function fromEnvironment(): GoogleIntegrationConfig {
  const measurementId = normalizeMeasurementId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID);
  const siteVerification = normalizeSiteVerification(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION);
  const gtmContainerId = normalizeGtmContainerId(process.env.NEXT_PUBLIC_GTM_CONTAINER_ID);
  const facebookPixelId = normalizeFacebookPixelId(process.env.NEXT_PUBLIC_FACEBOOK_PIXEL_ID);
  const configured = Boolean(measurementId || siteVerification || gtmContainerId || facebookPixelId);
  return {
    measurementId, siteVerification, gtmContainerId, facebookPixelId,
    customCodeTop: null, customCodeBottom: null,
    source: configured ? "environment" : "none",
  };
}

function fromRow(row: Row): GoogleIntegrationConfig | null {
  const measurementId = normalizeMeasurementId(row.measurement_id);
  const siteVerification = normalizeSiteVerification(row.site_verification);
  const gtmContainerId = normalizeGtmContainerId(row.gtm_container_id);
  const facebookPixelId = normalizeFacebookPixelId(row.facebook_pixel_id);
  const customCodeTop = normalizeCustomCode(row.custom_code_top);
  const customCodeBottom = normalizeCustomCode(row.custom_code_bottom);
  if (!measurementId && !siteVerification && !gtmContainerId && !facebookPixelId && !customCodeTop && !customCodeBottom) return null;
  return { measurementId, siteVerification, gtmContainerId, facebookPixelId, customCodeTop, customCodeBottom, source: "database" };
}

/**
 * Hàm này chạy trong root layout, tức là trên MỌI trang kể cả /login. Một lỗi
 * database ở đây mà ném ra ngoài sẽ làm sập toàn bộ website chứ không chỉ trang
 * admin. Vì vậy mọi đường đều bắt lỗi và rơi về biến môi trường — đường đọc env
 * không thể hỏng.
 */
async function read(): Promise<GoogleIntegrationConfig> {
  try {
    const result = await createServiceSupabase()
      .from(GOOGLE_INTEGRATION_TABLE)
      .select(COLUMNS)
      .maybeSingle();
    if (result.error || !result.data) {
      // Không log nội dung lỗi truy vấn: nó có thể lặp lại đoạn câu lệnh SQL.
      // Mã riêng cho nhánh này để phân biệt với lỗi ném ngoài try (bên dưới) —
      // đây là dấu vết duy nhất khi migration chưa chạy trên production.
      if (result.error) console.error("google_integration_config_query_failed");
      return fromEnvironment();
    }
    return fromRow(result.data as Row) ?? fromEnvironment();
  } catch {
    console.error("google_integration_config_read_failed");
    return fromEnvironment();
  }
}

export function getGoogleIntegrationConfig(): Promise<GoogleIntegrationConfig> {
  const now = Date.now();
  if (entry && entry.expiresAt > now) return entry.promise;
  const created: Entry = { expiresAt: now + TTL_MS, promise: Promise.resolve().then(read) };
  entry = created;
  // read() cannot reject today — it catches everything itself. This stays as a
  // second layer because getGoogleIntegrationConfig runs in the root layout of
  // every page: if a future edit ever lets read() reject, this is what keeps a
  // database blip from taking the whole site down instead of just the numbers.
  created.promise = created.promise.catch(() => {
    if (entry === created) entry = null;
    return fromEnvironment();
  });
  return created.promise;
}

export function invalidateGoogleIntegrationConfig(): void {
  entry = null;
}
