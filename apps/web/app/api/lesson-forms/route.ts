import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../lib/supabase/service.js";
import { getAccountEntitlement } from "../../../lib/licensing/account-entitlement.js";
import {
  checkSampleFormUpload,
  createLessonFormFromUpload,
  LESSON_FORM_DAILY_LIMIT,
  LESSON_FORM_MAX_BYTES,
  LessonFormServiceError,
  listLessonForms,
} from "../../../lib/lesson-forms/lesson-form-service.js";

export const runtime = "nodejs";

/** "Form của tôi": the caller's saved sample-form skeletons, newest first. */
export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ items: await listLessonForms(supabase, user.id) });
  } catch (error) {
    console.error("GET /api/lesson-forms failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Uploads a sample giáo án (.docx / PDF có chữ) and queues its structure analysis. */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    if (!(await getAccountEntitlement(user.id)).hasAccess) {
      return NextResponse.json({ error: "subscription_required" }, { status: 402 });
    }
  } catch (error) {
    console.error("POST /api/lesson-forms failed to resolve entitlement", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "invalid_form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "missing_file" }, { status: 400 });
  if (file.size > LESSON_FORM_MAX_BYTES) {
    return NextResponse.json({ error: "file_too_large", maxBytes: LESSON_FORM_MAX_BYTES }, { status: 400 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const upload = checkSampleFormUpload({ name: file.name, size: bytes.byteLength }, bytes.subarray(0, 8));
  if (!upload.ok) return NextResponse.json({ error: upload.error, maxBytes: LESSON_FORM_MAX_BYTES }, { status: 400 });

  try {
    const item = await createLessonFormFromUpload({
      db: supabase,
      service: createServiceSupabase(),
      userId: user.id,
      upload,
      bytes,
    });
    return NextResponse.json({ item }, { status: 202 });
  } catch (error) {
    if (error instanceof LessonFormServiceError) {
      return NextResponse.json(
        { error: error.code, ...(error.code === "daily_limit_reached" ? { limit: LESSON_FORM_DAILY_LIMIT } : {}) },
        { status: error.status },
      );
    }
    console.error("POST /api/lesson-forms failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
