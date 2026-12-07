import { NextResponse } from "next/server";
import { getApplicationHealth } from "../../../../lib/ops-health/service.js";
import {
  MONITOR_SIGNATURE_HEADER,
  MONITOR_TIMESTAMP_HEADER,
  verifyMonitorRequest,
} from "../../../../lib/ops-health/signature.js";

const PATHNAME = "/api/ops/health";

function json(data: unknown, status: number): NextResponse {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env.APP_MONITOR_SHARED_SECRET;
  const authorized = Boolean(secret) && verifyMonitorRequest(
    {
      timestamp: request.headers.get(MONITOR_TIMESTAMP_HEADER),
      signature: request.headers.get(MONITOR_SIGNATURE_HEADER),
    },
    request.method,
    new URL(request.url).pathname,
    secret ?? "",
  );
  if (!authorized || new URL(request.url).pathname !== PATHNAME) return json({ error: "unauthorized" }, 401);

  try {
    return json(await getApplicationHealth(), 200);
  } catch {
    return json({ error: "health_unavailable" }, 503);
  }
}
