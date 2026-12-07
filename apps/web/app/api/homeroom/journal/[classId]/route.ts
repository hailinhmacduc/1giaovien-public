import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { deleteJournalEntry, getJournalDay, getJournalSummary, saveJournalEntry } from "../../../../../lib/homeroom/journal.js";
import { HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

/** GET ?date=YYYY-MM-DD → các tiết trong ngày; ?from=&to= → tổng hợp xếp loại tiết. */
export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  try {
    if (from && to) return NextResponse.json(await getJournalSummary(supabase, classId, from, to));
    const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
    return NextResponse.json(await getJournalDay(supabase, classId, date));
  } catch (error) {
    console.error("GET journal failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** POST một tiết: { entry_date, period_no, subject_id?, teacher_name?, lesson_title?, attendance_summary?, discipline_rating?, note? }. */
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
    const entry = await saveJournalEntry(supabase, classId, body as never);
    return NextResponse.json({ ok: true, entry }, { status: 201 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    console.error("POST journal failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const entryId = new URL(request.url).searchParams.get("id");
  if (!entryId) return NextResponse.json({ error: "missing_id" }, { status: 400 });
  try {
    await deleteJournalEntry(supabase, entryId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE journal failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
