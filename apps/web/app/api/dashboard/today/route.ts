import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getAccountEntitlement } from "../../../../lib/licensing/account-entitlement.js";
import { loadDashboardToday } from "../../../../lib/dashboard/today.js";

export const dynamic = "force-dynamic";

/** Phần giữa dashboard: lịch dạy, việc cần làm, lớp chủ nhiệm. `?class=` chọn lớp chủ nhiệm. */
export async function GET(request: Request) {
  const db = await createServerSupabase();
  const { data: { user }, error: authError } = await db.auth.getUser();
  // Không có phiên đăng nhập, Supabase trả về một authError ("Auth session missing")
  // chứ không chỉ user null — đó là 401, không phải lỗi máy chủ.
  if (!user && (!authError || authError.name === "AuthSessionMissingError" || authError.status === 400 || authError.status === 401)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (authError) {
    console.error("GET /api/dashboard/today failed to authenticate", authError);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("GET /api/dashboard/today failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const classId = new URL(request.url).searchParams.get("class");
  try {
    const data = await loadDashboardToday(db, user.id, { homeroomClassId: classId });
    return NextResponse.json(data);
  } catch (error) {
    console.error("GET /api/dashboard/today failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
