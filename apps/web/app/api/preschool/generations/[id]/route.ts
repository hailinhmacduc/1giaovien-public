import { z } from "zod";
import { NextResponse } from "next/server";
import { preschoolAccess } from "../../../../../lib/preschool/api.js";
import { getPreschoolGeneration } from "../../../../../lib/preschool/generation.js";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await preschoolAccess();
  if ("response" in access && access.response) return access.response;
  if (!("db" in access) || !access.db) {
    return NextResponse.json({ error: "generation_temporarily_unavailable" }, { status: 503 });
  }
  const parsed = z.string().uuid().safeParse((await context.params).id);
  if (!parsed.success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const run = await getPreschoolGeneration(access.db, parsed.data);
    if (!run) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ run }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "generation_temporarily_unavailable" }, { status: 503 });
  }
}
