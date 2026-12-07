import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import {
  deleteRubric,
  getRubric,
  RubricServiceError,
  updateRubric,
} from "../../../../lib/lesson-quality/rubric-service.js";

export const runtime = "nodejs";

function fail(error: unknown, where: string) {
  if (error instanceof RubricServiceError) {
    return NextResponse.json({ error: error.code, ...(error.details ?? {}) }, { status: error.status });
  }
  console.error(`${where} failed`, error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await getRubric(supabase, user.id, id));
  } catch (error) {
    return fail(error, `GET /api/lesson-rubrics/${id}`);
  }
}

/** Đổi tên, gắn form, hoặc thay cả bộ tiêu chí. Bộ mẫu của hệ thống không sửa được. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { name?: unknown; definition?: unknown; formId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const rubric = await updateRubric({
      db: supabase,
      userId: user.id,
      id,
      name: typeof body.name === "string" ? body.name : undefined,
      definition: "definition" in body ? body.definition : undefined,
      formId: body.formId === null || typeof body.formId === "string" ? (body.formId as string | null) : undefined,
    });
    return NextResponse.json(rubric);
  } catch (error) {
    return fail(error, `PATCH /api/lesson-rubrics/${id}`);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    await deleteRubric(supabase, user.id, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return fail(error, `DELETE /api/lesson-rubrics/${id}`);
  }
}
