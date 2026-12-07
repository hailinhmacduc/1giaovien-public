import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createNotificationDraft, listNotificationLogs } from "../../../../../../lib/homeroom/notifications.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const items = await listNotificationLogs(supabase, classId);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET notifications failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Records a notification draft after the teacher confirms. There is no
 * transport, so this only logs a truthful `draft`/`unsupported` row — it never
 * claims the message was sent (docs/08).
 */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { studentId?: string; guardianId?: string; notificationType?: string; channel?: string; content?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.content || !body.notificationType) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  try {
    const log = await createNotificationDraft(supabase, user.id, {
      classId,
      studentId: body.studentId ?? null,
      guardianId: body.guardianId ?? null,
      notificationType: body.notificationType,
      channel: body.channel ?? null,
      content: body.content,
    });
    return NextResponse.json({ log }, { status: 201 });
  } catch (error) {
    console.error("POST notification failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
