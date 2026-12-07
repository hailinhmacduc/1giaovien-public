import { NextResponse } from "next/server";
import { AnnouncementServiceError, markAnnouncementsRead } from "../../../../lib/announcements/announcement-service.js";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../lib/supabase/service.js";

export const dynamic = "force-dynamic";

/**
 * Đánh dấu đã đọc. Body rỗng (hoặc không có `ids`) nghĩa là đọc hết mọi thông
 * báo đang hiển thị — đúng nút "Đánh dấu đã đọc tất cả" trên chuông.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const supabase = await createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let ids: string[] | undefined;
  try {
    const raw = await request.text();
    if (raw.trim().length > 0) {
      const body = JSON.parse(raw) as { ids?: unknown };
      if (body.ids !== undefined) {
        if (!Array.isArray(body.ids)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
        ids = body.ids as string[];
      }
    }
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    return NextResponse.json(await markAnnouncementsRead(createServiceSupabase(), user.id, ids));
  } catch (error) {
    if (error instanceof AnnouncementServiceError && error.code === "invalid_input") {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    console.error("POST /api/notifications/read failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
