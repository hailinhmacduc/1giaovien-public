import { NextResponse } from "next/server";
import { preschoolAccess } from "../../../../../lib/preschool/api.js";
import { buildPreschoolTestDigestText, loadZaloChatId } from "../../../../../lib/preschool/zalo.js";
import { todayInVietnam } from "../../../../../lib/timetable/http.js";
import { sendZaloMessage, zaloBotToken } from "../../../../../lib/timetable/zalo-send.js";

export const dynamic = "force-dynamic";
export async function POST() {
  const access = await preschoolAccess(); if (access.response) return access.response;
  try {
    const chatId = await loadZaloChatId(access.db, access.user.id);
    if (!chatId) return NextResponse.json({ sent: false, reason: "chua_ket_noi" });
    const token = zaloBotToken();
    if (!token) return NextResponse.json({ sent: false, reason: "chua_cau_hinh" });
    const text = await buildPreschoolTestDigestText(access.db, access.user.id, todayInVietnam());
    try { await sendZaloMessage(token, chatId, text); }
    catch (error) { console.error("POST /api/preschool/zalo/test-send failed", error instanceof Error ? error.message : "send_failed"); return NextResponse.json({ sent: false, reason: "gui_that_bai" }); }
    return NextResponse.json({ sent: true });
  } catch { return NextResponse.json({ error: "preschool_zalo_test_failed" }, { status: 500 }); }
}
