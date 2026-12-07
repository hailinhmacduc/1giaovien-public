import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { listGuardiansForClass, upsertGuardian, verifyGuardian } from "../../../../../../lib/homeroom/guardians.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ items: await listGuardiansForClass(supabase, classId) });
  } catch (error) {
    console.error("GET guardians failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Create/update a guardian, or verify one. Body: { studentId, patch, guardianId?, verify? }. */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { studentId?: string; patch?: Record<string, unknown>; guardianId?: string; verify?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    if (body.verify && body.guardianId) {
      await verifyGuardian(supabase, body.guardianId);
      return NextResponse.json({ ok: true });
    }
    if (!body.studentId && !body.guardianId) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    const guardian = await upsertGuardian(supabase, user.id, body.studentId ?? "", (body.patch ?? {}) as never, body.guardianId);
    return NextResponse.json({ guardian }, { status: body.guardianId ? 200 : 201 });
  } catch (error) {
    console.error("POST guardians failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
