import { NextResponse } from "next/server";
import { errorResponse } from "../timetable/http.js";
import { TodoInputError } from "./store.js";

const NOT_FOUND_CODES = new Set(["not_found", "entry_not_found"]);

/** Lỗi nghiệp vụ → 400/404 có mã; mọi lỗi khác đi qua errorResponse chung (không lộ Postgres). */
export function todoErrorResponse(error: unknown, context: string): NextResponse {
  if (error instanceof TodoInputError) {
    return NextResponse.json({ error: error.code }, { status: NOT_FOUND_CODES.has(error.code) ? 404 : 400 });
  }
  return errorResponse(error, context);
}
