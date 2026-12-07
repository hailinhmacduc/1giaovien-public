import { NextResponse } from "next/server";

import { SlideIntakeServiceError } from "./slide-intake-upload.js";

export function slideIntakeErrorResponse(error: unknown): Response {
  if (error instanceof SlideIntakeServiceError) {
    const status = error.code === "idempotency_conflict" || error.code === "revision_conflict" ? 409
      : error.code === "too_many_active_intakes" ? 429
        : error.code === "not_found" ? 404
          : error.code === "entitlement_denied" || error.code === "workspace_not_found" ? 403
            : error.code === "invalid_catalog_pair" || error.code === "invalid_brief" ? 400
              : error.code === "confirmation_required" || error.code === "intake_not_ready" || error.code === "intake_expired" ? 409
                : error.code === "internal_error" ? 500 : 503;
    return NextResponse.json({ error: error.code }, { status });
  }
  console.error("slide intake route failed", {
    name: error instanceof Error ? error.name : "unknown",
  });
  return NextResponse.json({ error: "internal_error" }, { status: 500 });
}
