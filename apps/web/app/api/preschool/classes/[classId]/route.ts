import { NextResponse } from "next/server";
import { boundedJson, preschoolAccess } from "../../../../../lib/preschool/api.js";
import {
  archivePreschoolClass,
  getPreschoolClass,
  PreschoolClassNotFoundError,
  PreschoolClassValidationError,
  updatePreschoolClass,
} from "../../../../../lib/preschool/classes.js";

type Context = { params: Promise<{ classId: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    return NextResponse.json(await getPreschoolClass(access.db, classId));
  } catch (error) {
    if (error instanceof PreschoolClassNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("GET preschool class failed", error);
    return NextResponse.json({ error: "preschool_class_load_failed" }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    await updatePreschoolClass(access.db, classId, await boundedJson(request));
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PreschoolClassValidationError || error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    if (error instanceof PreschoolClassNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("PATCH preschool class failed", error);
    return NextResponse.json({ error: "preschool_class_save_failed" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    await archivePreschoolClass(access.db, classId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PreschoolClassNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("DELETE preschool class failed", error);
    return NextResponse.json({ error: "preschool_class_archive_failed" }, { status: 500 });
  }
}
