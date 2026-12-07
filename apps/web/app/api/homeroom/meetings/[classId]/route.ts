import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createMeeting, deleteMeeting, getMeetings, updateMeeting } from "../../../../../lib/homeroom/meetings.js";
import { HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await getMeetings(supabase, classId));
  } catch (error) {
    console.error("GET meetings failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** POST tạo buổi họp mới: { meeting_date, title?, agenda? }. */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  try {
    const id = await createMeeting(supabase, classId, body as never);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    console.error("POST meeting failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** PATCH { id, ...trường cần sửa }. Chỉ ghi trường được gửi để lưu biên bản không xoá mất điểm danh. */
export async function PATCH(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const meetingId = typeof body.id === "string" ? body.id : null;
  if (!meetingId) return NextResponse.json({ error: "missing_id" }, { status: 400 });

  const { id: _ignored, ...patch } = body;
  try {
    await updateMeeting(supabase, meetingId, patch as never);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    console.error("PATCH meeting failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const meetingId = new URL(request.url).searchParams.get("id");
  if (!meetingId) return NextResponse.json({ error: "missing_id" }, { status: 400 });
  try {
    await deleteMeeting(supabase, meetingId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE meeting failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
