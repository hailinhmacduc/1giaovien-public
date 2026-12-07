import { NextResponse } from "next/server";

import { createServerSupabase } from "../../../../../../../lib/supabase/server.js";
import { PlatformAccessError, requirePlatformRole } from "../../../../../../../lib/textbooks/platform-auth.js";
import {
  getTextbookAssetReviewWorklist,
  submitTextbookPageAssetReviews,
  TextbookAssetReviewError,
} from "../../../../../../../lib/textbooks/asset-review.js";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const { id } = await params;
    return NextResponse.json(await getTextbookAssetReviewWorklist(id));
  } catch (error) {
    return assetReviewErrorResponse(error, "GET /api/admin/textbooks/editions/[id]/asset-reviews");
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const db = await createServerSupabase();
    const actor = await requirePlatformRole(db, ["content_admin", "content_reviewer"]);
    const payload = await request.json().catch(() => { throw new TextbookAssetReviewError("invalid_request"); });
    if (!payload || typeof payload !== "object" || !Array.isArray((payload as { submissions?: unknown }).submissions)) {
      throw new TextbookAssetReviewError("invalid_request");
    }
    const { id } = await params;
    return NextResponse.json(await submitTextbookPageAssetReviews(id, actor.userId, (payload as { submissions: unknown[] }).submissions));
  } catch (error) {
    return assetReviewErrorResponse(error, "PUT /api/admin/textbooks/editions/[id]/asset-reviews");
  }
}

function assetReviewErrorResponse(error: unknown, operation: string) {
  const code = error instanceof PlatformAccessError || error instanceof TextbookAssetReviewError ? error.code : "internal_error";
  if (code === "internal_error") console.error(`${operation} failed`, error);
  return NextResponse.json({ error: code }, {
    status: code === "unauthorized" ? 401
      : code === "forbidden" ? 403
        : ["asset_review_locked", "stale_page_content"].includes(code) ? 409
          : code === "internal_error" ? 500 : 400,
  });
}
