import { NextResponse } from "next/server";

import { getSlideIntake } from "../../../../../lib/slides/slide-intake-service.js";
import { slideIntakeErrorResponse } from "../../../../../lib/slides/slide-intake-route-response.js";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";

export const runtime = "nodejs";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

async function authenticatedUserId(): Promise<string | null> {
  const sessionDb = await createServerSupabase();
  const { data: { user } } = await sessionDb.auth.getUser();
  return user?.id ?? null;
}

async function intakeId(context: { params: Promise<{ id: string }> }): Promise<string | null> {
  const { id } = await context.params;
  return UUID.test(id) ? id.toLowerCase() : null;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = await intakeId(context);
  if (!id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    return NextResponse.json({ intake: await getSlideIntake(userId, id) }, {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return slideIntakeErrorResponse(error);
  }
}
