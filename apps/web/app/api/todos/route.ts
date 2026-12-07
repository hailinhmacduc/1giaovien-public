import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { isResponse, requireUser, todayInVietnam } from "../../../lib/timetable/http.js";
import { createTodo, listTodos, loadEntryLabels, TODO_CREATE_SCHEMA } from "../../../lib/todos/store.js";
import { todoErrorResponse } from "../../../lib/todos/http.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  try {
    const todos = await listTodos(db, auth.userId);
    const entries = await loadEntryLabels(db, auth.userId, todos);
    return NextResponse.json({ today: todayInVietnam(), todos, entries });
  } catch (error) {
    return todoErrorResponse(error, "GET /api/todos");
  }
}

export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;

  const parsed = TODO_CREATE_SCHEMA.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  try {
    const todo = await createTodo(db, auth.userId, parsed.data);
    return NextResponse.json({ todo }, { status: 201 });
  } catch (error) {
    return todoErrorResponse(error, "POST /api/todos");
  }
}
