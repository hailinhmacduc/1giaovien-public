import { NextResponse } from "next/server";
import { getAdminManagementApiAccess, getAdminPanelApiAccess } from "../../../../lib/admin/admin-access.js";
import { GoogleIntegrationError, getGoogleIntegrationView, updateGoogleIntegration, type GoogleIntegrationInput } from "../../../../lib/admin/google-integration-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

/**
 * Rộng hơn nhiều lần tổng hai ô mã tuỳ ý (mỗi ô tối đa 20 000 ký tự, mà một ký
 * tự có thể tốn tới 4 byte) để giới hạn thật sự nằm ở tầng dịch vụ — nơi báo
 * được đúng ô nào quá dài. Con số ở đây chỉ để chặn thân request khổng lồ
 * trước khi phải phân tích nó.
 */
const MAX_BODY_BYTES = 196_608;

function denied(error: "unauthorized" | "forbidden"): NextResponse {
  return NextResponse.json({ error }, { status: error === "unauthorized" ? 401 : 403 });
}

/** Lỗi lạ chỉ ra ngoài dưới một mã cố định: chi tiết có thể lộ hạ tầng. */
function failure(error: unknown): NextResponse {
  if (error instanceof GoogleIntegrationError) return NextResponse.json({ error: error.code }, { status: error.status });
  return NextResponse.json({ error: "settings_unavailable" }, { status: 503 });
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === "string" ? value : "";
}

export async function GET(): Promise<NextResponse> {
  const authorization = await getAdminPanelApiAccess(await createServerSupabase());
  if ("error" in authorization) return denied(authorization.error);
  try {
    return NextResponse.json({ settings: await getGoogleIntegrationView(createServiceSupabase()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  // Ghi ở đây là ghi mã sẽ chạy trong trình duyệt của MỌI khách trên MỌI trang.
  // Đó là quyền mạnh nhất trong admin console, nên cổng ghi chặt hơn cổng đọc:
  // chỉ quản trị viên cấp cao, và mọi lần ghi đều để lại updated_by.
  const authorization = await getAdminManagementApiAccess(await createServerSupabase());
  if ("error" in authorization) return denied(authorization.error);

  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const source = parsed as Record<string, unknown>;
  const input: GoogleIntegrationInput = {
    measurementId: readString(source, "measurementId"),
    siteVerification: readString(source, "siteVerification"),
    gtmContainerId: readString(source, "gtmContainerId"),
    facebookPixelId: readString(source, "facebookPixelId"),
    customCodeTop: readString(source, "customCodeTop"),
    customCodeBottom: readString(source, "customCodeBottom"),
  };

  try {
    const settings = await updateGoogleIntegration(createServiceSupabase(), authorization.access.userId, input);
    return NextResponse.json({ settings }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return failure(error);
  }
}
