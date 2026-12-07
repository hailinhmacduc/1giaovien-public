import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { getAccountEntitlement } from "../../../lib/licensing/account-entitlement.js";
import {
  copyRubric,
  listRubrics,
  RUBRIC_LIMIT_PER_TEACHER,
  RubricServiceError,
} from "../../../lib/lesson-quality/rubric-service.js";

export const runtime = "nodejs";

/** Bộ tiêu chuẩn chấm giáo án: ba bộ mẫu của hệ thống cộng bộ riêng của giáo viên. */
export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ items: await listRubrics(supabase, user.id) });
  } catch (error) {
    console.error("GET /api/lesson-rubrics failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** "Tạo bản riêng": sao một bộ mẫu thành bộ của giáo viên để sửa. */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("POST /api/lesson-rubrics failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let body: { sourceId?: unknown; name?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (typeof body.sourceId !== "string" || !body.sourceId) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  try {
    const rubric = await copyRubric({
      db: supabase,
      service: createServiceSupabase(),
      userId: user.id,
      sourceId: body.sourceId,
      name: typeof body.name === "string" ? body.name : undefined,
    });
    return NextResponse.json(rubric, { status: 201 });
  } catch (error) {
    if (error instanceof RubricServiceError) {
      return NextResponse.json(
        { error: error.code, ...(error.code === "too_many" ? { limit: RUBRIC_LIMIT_PER_TEACHER } : {}) },
        { status: error.status },
      );
    }
    console.error("POST /api/lesson-rubrics failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
