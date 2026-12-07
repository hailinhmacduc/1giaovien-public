import { NextResponse } from "next/server";
import { listTeacherAnnouncements } from "../../../lib/announcements/announcement-service.js";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

/** Danh sách thông báo cho chuông trên header của giáo viên đang đăng nhập. */
export async function GET(): Promise<NextResponse> {
  const supabase = await createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const feed = await listTeacherAnnouncements(createServiceSupabase(), user.id);
    return NextResponse.json(feed, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("GET /api/notifications failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
