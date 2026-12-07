import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";
import {
  getTextbookPublicationReadiness,
  publishTextbookEdition,
  TextbookAssetReviewError,
} from "../../../../../../../lib/textbooks/asset-review.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id } = await params;
    return NextResponse.json(await getTextbookPublicationReadiness(id));
  } catch (error) {
    return publicationErrorResponse(error, "GET /api/admin/textbooks/editions/[id]/publication");
  }
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin"]);
    const { id } = await params;
    return NextResponse.json(await publishTextbookEdition(id));
  } catch (error) {
    return publicationErrorResponse(error, "POST /api/admin/textbooks/editions/[id]/publication");
  }
}

function publicationErrorResponse(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookAssetReviewError ? error.code : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  const body = error instanceof TextbookAssetReviewError && error.checks.length > 0
    ? { error: code, checks: error.checks } : { error: code };
  return NextResponse.json(body, {
    status: code === "unauthorized" ? 401
      : code === "forbidden" ? 403
        : code === "publication_not_ready" ? 409
          : code === "internal_error" ? 500 : 400,
  });
}
