import { NextResponse } from "next/server";
import { boundedJson, preschoolAccess } from "../../../../../../lib/preschool/api.js";
import {
  getPreschoolAttendance,
  PreschoolClassValidationError,
  savePreschoolAttendance,
} from "../../../../../../lib/preschool/classes.js";
import { dateSchema, vietnamToday } from "../../../../../../lib/preschool/plans.js";

type Context = { params: Promise<{ classId: string }> };

function requestedDate(request: Request): string | null {
  const value = new URL(request.url).searchParams.get("date") ?? vietnamToday();
  return dateSchema.safeParse(value).success ? value : null;
}

export async function GET(request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const date = requestedDate(request);
    if (!date) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const { classId } = await context.params;
    return NextResponse.json(await getPreschoolAttendance(access.db, classId, date));
  } catch (error) {
    console.error("GET preschool attendance failed", error);
    return NextResponse.json({ error: "preschool_attendance_load_failed" }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const body = await boundedJson(request) as { date?: unknown; records?: unknown };
    const date = typeof body.date === "string" && dateSchema.safeParse(body.date).success ? body.date : null;
    if (!date || !Array.isArray(body.records)) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const { classId } = await context.params;
    await savePreschoolAttendance(access.db, access.user.id, classId, date, body.records);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PreschoolClassValidationError || error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    console.error("POST preschool attendance failed", error);
    return NextResponse.json({ error: "preschool_attendance_save_failed" }, { status: 500 });
  }
}
