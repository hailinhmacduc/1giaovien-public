import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { listHomeroomClasses, createHomeroomClass } from "../../../../lib/homeroom/classes.js";
import { HomeroomValidationError, HomeroomNoOrganizationError } from "../../../../lib/homeroom/errors.js";

/** Lists the caller's homeroom classes (RLS-scoped). */
export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const items = await listHomeroomClasses(supabase);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/homeroom/classes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Creates a class via the transactional wizard RPC. */
export async function POST(request: Request) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const id = await createHomeroomClass(supabase, body as never);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    if (error instanceof HomeroomNoOrganizationError) {
      return NextResponse.json({ error: "no_organization" }, { status: 403 });
    }
    console.error("POST /api/homeroom/classes failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
