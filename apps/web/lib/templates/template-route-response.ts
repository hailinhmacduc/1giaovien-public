import { NextResponse } from "next/server";
import { TemplateAuthorizationError, TemplateContentMismatchError } from "./template-service.js";

/** Maps expected template PATCH failures without leaking tenant row existence. */
export function templatePatchErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof TemplateAuthorizationError || (error instanceof Error && error.name === "TemplateAuthorizationError")) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (error instanceof TemplateContentMismatchError) {
    return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
  }
  return null;
}
