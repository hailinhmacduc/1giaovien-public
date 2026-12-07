import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { isResponse, requireUser } from "../../../../lib/timetable/http.js";
import { deleteTodo, TODO_PATCH_SCHEMA, updateTodo } from "../../../../lib/todos/store.js";
import { todoErrorResponse } from "../../../../lib/todos/http.js";

export const dynamic = "force-dynamic";

const ID_SCHEMA = z.string().uuid();

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  // Id không phải uuid thì Postgres ném 22P02 → 500; chặn ở biên thành 404.
  if (!ID_SCHEMA.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = TODO_PATCH_SCHEMA.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const todo = await updateTodo(db, auth.userId, id, parsed.data);
    return NextResponse.json({ todo });
  } catch (error) {
    return todoErrorResponse(error, "PATCH /api/todos/[id]");
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  // Id không phải uuid thì Postgres ném 22P02 → 500; chặn ở biên thành 404.
  if (!ID_SCHEMA.safeParse(id).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  try {
    await deleteTodo(db, auth.userId, id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return todoErrorResponse(error, "DELETE /api/todos/[id]");
  }
}
