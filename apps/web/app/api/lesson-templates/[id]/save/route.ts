import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { LessonTemplateUseServiceError, saveLessonTemplate, unsaveLessonTemplate } from "../../../../../lib/lesson-templates/use-service.js";

function mapError(error: unknown): NextResponse {
  const code = error instanceof LessonTemplateUseServiceError ? error.code : "";
  if (code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  console.error("lesson template save failed", code || error);
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try { return NextResponse.json(await saveLessonTemplate(db, user.id, id)); }
  catch (error) { return mapError(error); }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try { return NextResponse.json(await unsaveLessonTemplate(db, user.id, id)); }
  catch (error) { return mapError(error); }
}
