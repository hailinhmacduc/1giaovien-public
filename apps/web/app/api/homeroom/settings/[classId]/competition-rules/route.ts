import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import {
  createCompetitionRule,
  updateCompetitionRule,
  deleteCompetitionRule,
} from "../../../../../../lib/homeroom/settings.js";

async function requireUser() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** Create a competition rule (org or class scoped). */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    const id = await createCompetitionRule(supabase, classId, user.id, body);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    console.error("POST competition-rule failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Update a competition rule by id (id in body). */
export async function PATCH(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await request.json();
    if (!body.id) return NextResponse.json({ error: "missing_id" }, { status: 400 });
    await updateCompetitionRule(supabase, body.id, body);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("PATCH competition-rule failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Delete a competition rule by id (?id=). */
export async function DELETE(request: Request) {
  const { supabase, user } = await requireUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing_id" }, { status: 400 });
  try {
    await deleteCompetitionRule(supabase, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE competition-rule failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
