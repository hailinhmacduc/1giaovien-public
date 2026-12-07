import { NextResponse } from "next/server";
import { archiveContribution, ContributionServiceError } from "../../../../../lib/lesson-templates/contribution-service.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createServiceSupabase } from "../../../../../lib/supabase/service.js";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await createServerSupabase();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await archiveContribution(createServiceSupabase(), user.id, id));
  } catch (error) {
    if (error instanceof ContributionServiceError && error.code === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (error instanceof ContributionServiceError && error.code === "invalid_state") return NextResponse.json({ error: "invalid_state" }, { status: 409 });
    console.error("POST lesson template contribution archive failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
