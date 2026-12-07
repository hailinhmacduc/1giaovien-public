import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../lib/textbooks/platform-auth.js";
import {
  enqueueAllTextbookAiPreparation,
  getAllTextbookAiPreparationReadiness,
  TextbookAiPreparationError,
} from "../../../../../lib/textbooks/ai-preparation.js";

export async function GET(request: Request) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const editionIds = parseEditionIds(request.url);
    return NextResponse.json(await getAllTextbookAiPreparationReadiness(editionIds));
  } catch (error) {
    return response(error, "GET /api/admin/textbooks/ai-preparation");
  }
}

export async function POST(request: Request) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin"]);
    const body = await request.json().catch(() => { throw new TextbookAiPreparationError("invalid_request"); });
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new TextbookAiPreparationError("invalid_request");
    const editionIds = (body as { editionIds?: unknown }).editionIds;
    return NextResponse.json(await enqueueAllTextbookAiPreparation(editionIds), { status: 202 });
  } catch (error) {
    return response(error, "POST /api/admin/textbooks/ai-preparation");
  }
}

function parseEditionIds(url: string): string[] | undefined {
  const values = new URL(url).searchParams.getAll("editionId");
  return values.length > 0 ? values : undefined;
}

function response(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookAiPreparationError
    ? error.code : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  return NextResponse.json({ error: code }, {
    status: code === "unauthorized" ? 401 : code === "forbidden" ? 403 : code === "internal_error" ? 500 : 400,
  });
}
