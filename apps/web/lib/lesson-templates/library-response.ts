import { NextResponse } from "next/server";
import { LessonTemplateQueryError } from "@soanday/domain";

function serviceErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error) || error.name !== "LessonTemplateLibraryServiceError") return undefined;
  return "code" in error && typeof error.code === "string" ? error.code : undefined;
}

/** Stable response mapping shared by browse and preview handlers. */
export function lessonTemplateLibraryErrorResponse(error: unknown): NextResponse | null {
  const code = serviceErrorCode(error);
  if (error instanceof LessonTemplateQueryError || code === "invalid_cursor") {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }
  if (code === "database_error") {
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
  return null;
}
