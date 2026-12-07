import { NextResponse } from "next/server";
import { publicCatalog } from "../../../../lib/billing/service.js";

export const dynamic = "force-static";

export async function GET() {
  return NextResponse.json(publicCatalog(), { headers: { "cache-control": "public, max-age=300, stale-while-revalidate=3600" } });
}
