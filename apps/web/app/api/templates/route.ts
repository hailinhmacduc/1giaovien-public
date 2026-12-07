import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { parseTemplateInput } from "../../../lib/templates/template-input.js";
import { createTemplate, listTemplates, NoTemplateOrganizationError, TemplateContentMismatchError } from "../../../lib/templates/template-service.js";

export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    return NextResponse.json({ items: await listTemplates(supabase) });
  } catch (error) {
    console.error("GET /api/templates failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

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

  const parsed = parseTemplateInput(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });

  try {
    const { id } = await createTemplate(supabase, user.id, parsed.value);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof NoTemplateOrganizationError) return NextResponse.json({ error: "no_organization" }, { status: 403 });
    if (error instanceof TemplateContentMismatchError) return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    console.error("POST /api/templates failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
