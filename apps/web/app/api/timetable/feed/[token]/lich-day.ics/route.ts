import { NextResponse } from "next/server";
import { buildTimetableIcs } from "@soanday/domain";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { todayInVietnam } from "../../../../../../lib/timetable/http.js";
import { loadTimetableFeedData } from "../../../../../../lib/timetable/queries.js";

export const dynamic = "force-dynamic";

/**
 * Public ICS subscription feed. No cookies, no session — a calendar app
 * polls this URL on its own schedule. Authentication is the token itself:
 * unguessable (32 random bytes, base64url), revocable, and never leaks
 * WHICH way a lookup failed. "No such token" and "revoked token" both come
 * back as a bare 404 — telling them apart would hand an attacker probing for
 * live tokens a working oracle, so this route deliberately does not.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = createServiceSupabase();

  const tokenRow = await db
    .from("timetable_feed_tokens").select("owner_user_id")
    .eq("token", token).is("revoked_at", null).maybeSingle();
  if (tokenRow.error || !tokenRow.data) return new NextResponse(null, { status: 404 });

  const ownerUserId = String((tokenRow.data as { owner_user_id: unknown }).owner_user_id);

  let ics: string;
  try {
    const { term, periods, entries, overrides } = await loadTimetableFeedData(db, ownerUserId, todayInVietnam());
    ics = buildTimetableIcs({
      periods, entries, overrides, term,
      calendarName: `Thời khoá biểu — ${term.name}`,
    });
  } catch (error) {
    console.error("GET /api/timetable/feed/[token] failed", error);
    return new NextResponse(null, { status: 500 });
  }

  // Best-effort — a failure here is "the teacher doesn't see a fresher last-sync
  // time in the UI", not a reason to fail the calendar app's actual request.
  void db
    .from("timetable_feed_tokens").update({ last_fetched_at: new Date().toISOString() })
    .eq("token", token).is("revoked_at", null)
    .then(({ error }) => { if (error) console.error("update timetable_feed_tokens.last_fetched_at failed", error); });

  return new NextResponse(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="lich-day.ics"',
      // 5 phút, không phải 1 tiếng. Giữa lúc giáo viên sửa thời khoá biểu và
      // lúc lịch của họ hiện cái mới có hai độ trễ; đây là độ trễ DUY NHẤT ta
      // điều khiển được (độ trễ kia là chu kỳ tự đi lấy của Google/Apple, họ
      // tự quyết và thường tính bằng giờ). Đặt 1 tiếng là tự tay vô hiệu hoá
      // lựa chọn "làm mới mỗi 15 phút" mà người dùng iPhone đặt được. Sinh lại
      // file này rất rẻ nên không có lý do giữ bản cũ lâu đến vậy.
      "Cache-Control": "private, max-age=300",
    },
  });
}
