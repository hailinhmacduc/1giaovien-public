import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getActiveSeatingLayout, rebuildSeatingLayout } from "../../../../../lib/homeroom/seating.js";

export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const term = new URL(request.url).searchParams.get("term");
  try {
    const layout = await getActiveSeatingLayout(supabase, classId, term);
    return NextResponse.json(layout);
  } catch (error) {
    console.error("GET seating failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Dựng lại sơ đồ: body `{ cols, rows?, mode }` với `mode` là "group" (xếp theo
 * tổ), "name" (theo danh sách) hoặc "empty" (lưới trống).
 *
 * Trả về **luôn sơ đồ đầy đủ** thay vì chỉ id, để giao diện không phải gọi
 * thêm một lượt GET nữa mới vẽ được.
 */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { rows?: number; cols?: number; name?: string; term?: string | null; mode?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const mode = body.mode === "name" || body.mode === "empty" ? body.mode : "group";
  try {
    const layout = await rebuildSeatingLayout(supabase, classId, {
      cols: Number(body.cols) || 4,
      rows: body.rows == null ? undefined : Number(body.rows),
      mode,
      name: body.name,
      term: body.term ?? null,
    });
    return NextResponse.json(layout, { status: 201 });
  } catch (error) {
    console.error("POST seating failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
