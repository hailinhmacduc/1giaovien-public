import { NextResponse } from "next/server";
import { boundedJson, preschoolAccess } from "../../../../../../lib/preschool/api.js";
import {
  createPreschoolChild,
  listPreschoolChildren,
  PreschoolClassNotFoundError,
  PreschoolClassValidationError,
  updatePreschoolChild,
} from "../../../../../../lib/preschool/classes.js";

type Context = { params: Promise<{ classId: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    return NextResponse.json({ items: await listPreschoolChildren(access.db, classId) });
  } catch (error) {
    console.error("GET preschool children failed", error);
    return NextResponse.json({ error: "preschool_children_load_failed" }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    const id = await createPreschoolChild(access.db, access.user.id, classId, await boundedJson(request));
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof PreschoolClassValidationError || error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    console.error("POST preschool child failed", error);
    return NextResponse.json({ error: "preschool_child_save_failed" }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { classId } = await context.params;
    const body = await boundedJson(request) as { childId?: unknown; child?: unknown };
    if (typeof body.childId !== "string" || body.child === undefined) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    await updatePreschoolChild(access.db, classId, body.childId, body.child);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PreschoolClassValidationError || error instanceof SyntaxError || (error instanceof Error && ["too_large", "invalid_json"].includes(error.message))) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }
    if (error instanceof PreschoolClassNotFoundError) return NextResponse.json({ error: "not_found" }, { status: 404 });
    console.error("PATCH preschool child failed", error);
    return NextResponse.json({ error: "preschool_child_save_failed" }, { status: 500 });
  }
}
