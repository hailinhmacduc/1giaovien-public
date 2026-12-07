import { NextResponse } from "next/server";
import { boundedJson, preschoolAccess } from "../../../../lib/preschool/api.js";
import {
  createPreschoolClass,
  listPreschoolClasses,
  PreschoolClassValidationError,
} from "../../../../lib/preschool/classes.js";

export async function GET() {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    return NextResponse.json({ items: await listPreschoolClasses(access.db) });
  } catch (error) {
    console.error("GET preschool classes failed", error);
    return NextResponse.json({ error: "preschool_classes_load_failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const body = await boundedJson(request);
    const id = await createPreschoolClass(access.db, access.user.id, body);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof PreschoolClassValidationError || error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    console.error("POST preschool class failed", error);
    return NextResponse.json({ error: "preschool_class_save_failed" }, { status: 500 });
  }
}
