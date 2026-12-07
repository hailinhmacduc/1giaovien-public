import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";
import {
  getTextbookStructure,
  parseReviewedTextbookStructurePayload,
  replaceReviewedTextbookUnits,
  TextbookStructureError,
} from "../../../../../../../lib/textbooks/structure-review.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id } = await params;
    return NextResponse.json(await getTextbookStructure(id));
  } catch (error) {
    return structureErrorResponse(error, "GET /api/admin/textbooks/editions/[id]/structure");
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const payload = await parseRequestPayload(request);
    const parsed = parseReviewedTextbookStructurePayload(payload);
    const { id } = await params;
    return NextResponse.json(await replaceReviewedTextbookUnits(
      id,
      actor.userId,
      parsed.expectedIngestionRunId,
      parsed.expectedRevision,
      parsed.units,
      parsed.pageReviewDecisions,
    ));
  } catch (error) {
    return structureErrorResponse(error, "PUT /api/admin/textbooks/editions/[id]/structure");
  }
}

async function parseRequestPayload(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new TextbookStructureError("invalid_request");
  }
}

function structureErrorResponse(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookStructureError ? error.code : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  return NextResponse.json({ error: code }, {
    status: code === "unauthorized"
      ? 401
      : code === "forbidden"
        ? 403
        : ["review_gate_failed", "structure_conflict", "structure_locked"].includes(code)
          ? 409
          : code === "internal_error"
            ? 500
            : 400,
  });
}
