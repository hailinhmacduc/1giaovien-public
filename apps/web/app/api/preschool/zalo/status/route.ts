import { NextResponse } from "next/server";
import { preschoolAccess } from "../../../../../lib/preschool/api.js";
import { loadPreschoolZaloStatus } from "../../../../../lib/preschool/zalo.js";
import { ZALO_BOT_CHAT_URL, ZALO_BOT_NAME } from "../../../../../lib/timetable/zalo-send.js";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const access = await preschoolAccess(); if (access.response) return access.response;
    return NextResponse.json(await loadPreschoolZaloStatus(access.db, access.user.id, ZALO_BOT_NAME, ZALO_BOT_CHAT_URL));
  } catch { return NextResponse.json({ error: "preschool_zalo_status_failed" }, { status: 500 }); }
}
