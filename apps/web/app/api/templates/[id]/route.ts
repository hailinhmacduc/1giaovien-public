import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { parseTemplateInput } from "../../../../lib/templates/template-input.js";
import { deleteTemplate, getTemplate, updateTemplate } from "../../../../lib/templates/template-service.js";
import { templatePatchErrorResponse } from "../../../../lib/templates/template-route-response.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const template = await getTemplate(supabase, id);
    if (!template) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ template });
  } catch (error) {
    console.error("GET /api/templates/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
    const updated = await updateTemplate(supabase, id, parsed.value);
    if (!updated) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json(updated);
  } catch (error) {
    const knownResponse = templatePatchErrorResponse(error);
    if (knownResponse) return knownResponse;
    console.error("PATCH /api/templates/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const deleted = await deleteTemplate(supabase, id);
    if (!deleted) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("DELETE /api/templates/[id] failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
