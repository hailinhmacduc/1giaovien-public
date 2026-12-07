import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listStudents, addStudent } from "../../../../../lib/homeroom/students.js";
import { parseStudentProfileInput } from "@soanday/domain";
import { HomeroomForbiddenError, HomeroomNotFoundError, HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

export async function GET(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const studentId = new URL(request.url).searchParams.get("studentId");
    const items = studentId ? await listStudents(supabase, classId, studentId) : await listStudents(supabase, classId);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET students failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  let input;
  try {
    input = parseStudentProfileInput(body);
  } catch (error) {
    return NextResponse.json({ error: "invalid_input", issues: error }, { status: 400 });
  }
  try {
    const id = await addStudent(supabase, classId, input);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    if (error instanceof HomeroomForbiddenError) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("POST student failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
