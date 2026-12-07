import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";
import { FormMediaError, listFormImageTokens } from "../../../../../lib/lesson-forms/form-media.js";

export const runtime = "nodejs";

const idSchema = z.string().uuid();

/** Dấu hình theo thứ tự trong file gốc; trình soạn dùng để hiện ảnh cho giáo án tạo trước khi có dấu tên tệp. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const tokens = await listFormImageTokens({ db: supabase, service: createServiceSupabase(), userId: user.id, formId: id });
    return NextResponse.json({ tokens });
  } catch (error) {
    if (error instanceof FormMediaError) return NextResponse.json({ error: error.code }, { status: error.status });
    console.error("GET /api/lesson-forms/[id]/media failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
