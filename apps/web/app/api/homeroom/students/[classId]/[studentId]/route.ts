import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../../lib/supabase/service.js";
import { getStudentProfile, saveStudentProfile, archiveStudentMembership } from "../../../../../../lib/homeroom/students.js";
import { isOwnedStudentPhotoPath, signStudentPhoto } from "../../../../../../lib/homeroom/student-photos.js";
import { parseStudentProfileInput } from "@soanday/domain";
import { HomeroomForbiddenError, HomeroomNotFoundError, HomeroomValidationError } from "../../../../../../lib/homeroom/errors.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const profile = await getStudentProfile(supabase, classId, studentId);
    const { photo_path, ...student } = profile.student;
    let photo_url: string | null = null;
    if (photo_path) {
      const { data: classRecord, error: classError } = await supabase
        .from("homeroom_classes")
        .select("organization_id")
        .eq("id", classId)
        .maybeSingle();
      if (classError) throw classError;
      const organizationId = (classRecord as { organization_id?: unknown } | null)?.organization_id;
      if (typeof organizationId === "string" && isOwnedStudentPhotoPath(photo_path, organizationId, studentId)) {
        photo_url = await signStudentPhoto(createServiceSupabase(), photo_path, organizationId, studentId);
      }
    }
    return NextResponse.json({ ...profile, student: { ...student, photo_url } });
  } catch (error) {
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("GET student profile failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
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
    await saveStudentProfile(supabase, classId, studentId, input);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof HomeroomValidationError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    if (error instanceof HomeroomForbiddenError) return NextResponse.json({ error: "forbidden" }, { status: 403 });
    if (error instanceof HomeroomNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("PATCH student failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ classId: string; studentId: string }> }) {
  const { classId, studentId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await archiveStudentMembership(supabase, classId, studentId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE student membership failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
