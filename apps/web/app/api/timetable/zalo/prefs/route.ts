import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { errorResponse, isResponse, requireUser } from "../../../../../lib/timetable/http.js";
import { updateNotificationPrefs } from "../../../../../lib/timetable/zalo-link.js";

export const dynamic = "force-dynamic";

/**
 * "HH:MM" 24 giờ, giờ Việt Nam. Kiểm cả GIÁ TRỊ chứ không chỉ hình dạng: cột
 * đích là `time`, nên "25:00" hay "6:0" lọt qua đây sẽ thành lỗi 500 của
 * Postgres thay vì một câu 400 nói rõ máy khách gửi sai.
 */
const HH_MM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "invalid_time");

const prefsSchema = z.object({
  digestEnabled: z.boolean().optional(),
  digestSendAt: HH_MM.optional(),
}).refine(
  (value) => value.digestEnabled !== undefined || value.digestSendAt !== undefined,
  { message: "empty_patch" },
);

/** Bật/tắt bản tin hằng ngày và đặt giờ nhận. */
export async function PATCH(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const parsed = prefsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    return NextResponse.json(await updateNotificationPrefs(db, auth.userId, parsed.data));
  } catch (error) {
    return errorResponse(error, "PATCH /api/timetable/zalo/prefs");
  }
}
