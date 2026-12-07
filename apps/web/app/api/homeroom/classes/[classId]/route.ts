import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getHomeroomClass, archiveHomeroomClass, deleteHomeroomClass, updateHomeroomClassTheme } from "../../../../../lib/homeroom/classes.js";
import { HomeroomNotFoundError, HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const cls = await getHomeroomClass(supabase, classId);
    return NextResponse.json(cls);
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("GET /api/homeroom/classes/[classId] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Sửa những thuộc tính hiển thị của lớp. Hiện chỉ có tông màu chủ đạo — cố ý
 * hẹp: tên lớp, năm học và GVCN đi qua luồng tạo/sửa lớp riêng, nơi có kiểm tra
 * đầy đủ hơn.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const accent = (body as { theme_accent?: unknown } | null)?.theme_accent;
  if (typeof accent !== "string") {
    return NextResponse.json({ error: "theme_accent_required" }, { status: 400 });
  }

  try {
    await updateHomeroomClassTheme(supabase, classId, accent);
    return NextResponse.json({ ok: true, theme_accent: accent });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_theme_accent" }, { status: 400 });
    }
    if (error instanceof HomeroomNotFoundError) {
      return NextResponse.json({ error: "not_found_or_forbidden" }, { status: 404 });
    }
    console.error("PATCH /api/homeroom/classes/[classId] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Remove a class. Default is a soft archive (history preserved); pass
 * `?permanent=1` to hard-delete a class created by mistake (cascades to all
 * homeroom child rows). The caller confirms intent before sending permanent.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const permanent = new URL(request.url).searchParams.get("permanent") === "1";
  try {
    if (permanent) {
      await deleteHomeroomClass(supabase, classId);
    } else {
      await archiveHomeroomClass(supabase, classId);
    }
    return NextResponse.json({ ok: true, permanent });
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) {
      return NextResponse.json({ error: "not_found_or_forbidden" }, { status: 404 });
    }
    console.error("DELETE /api/homeroom/classes/[classId] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
