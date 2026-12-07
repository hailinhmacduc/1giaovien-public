import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import {
  getWeeklyClassSummary,
  getOrCreateMeeting,
  saveMeetingDraft,
  setMeetingStatus,
  weekStartOf,
} from "../../../../../lib/homeroom/weekly-meeting.js";
import { HomeroomNotFoundError } from "../../../../../lib/homeroom/errors.js";

/** GET ?week=YYYY-MM-DD → { summary, meeting } for that week (defaults to current). */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const week = url.searchParams.get("week") || weekStartOf();

  try {
    const [summary, meeting] = await Promise.all([
      getWeeklyClassSummary(supabase, classId, week),
      getOrCreateMeeting(supabase, classId, week),
    ]);
    return NextResponse.json({ week, summary, meeting });
  } catch (error) {
    console.error("GET weekly-meeting failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** POST { action: "save"|"status", ... } to persist a draft or advance publish state. */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { action?: string; week?: string; agenda_content?: unknown; checklist?: unknown; summary_data?: unknown; generated_by_ai?: boolean; status?: "draft" | "approved" | "published" };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const meeting = await getOrCreateMeeting(supabase, classId, body.week || weekStartOf());
    if (body.action === "status" && body.status) {
      await setMeetingStatus(supabase, meeting.id, body.status);
    } else {
      await saveMeetingDraft(supabase, meeting.id, {
        agenda_content: body.agenda_content,
        checklist: body.checklist,
        summary_data: body.summary_data,
        generated_by_ai: body.generated_by_ai,
      });
    }
    return NextResponse.json({ ok: true, id: meeting.id });
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("POST weekly-meeting failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
