import { NextResponse } from "next/server";
import { planPhotosOwnedBy } from "../../../../../lib/preschool/photos.js";
import { z } from "zod";
import {
  preschoolAccess,
  boundedJson,
  planDto,
} from "../../../../../lib/preschool/api.js";
import { planInputSchema } from "../../../../../lib/preschool/plans.js";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { id } = await context.params;
    if (!z.string().uuid().safeParse(id).success)
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    const { data, error } = await access.db
      .from("preschool_plans")
      .select("*")
      .eq("id", id)
      .eq("user_id", access.user.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ plan: planDto(data) }, {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "preschool_load_failed" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const { id } = await context.params;
    const parsed = z
      .object({
        revision: z.number().int().positive(),
        plan: planInputSchema.optional(),
        archived: z.boolean().optional(),
      })
      .strict()
      .refine((value) => (value.plan !== undefined) !== (value.archived !== undefined))
      .safeParse(await boundedJson(request));
    if (!z.string().uuid().safeParse(id).success || !parsed.success)
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const p = parsed.data.plan;
    if (p && !planPhotosOwnedBy(p.content, access.user.id))
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const requiredArchivedState = parsed.data.archived === false;
    const patch = p
      ? {
          title: p.title,
          age_group: p.ageGroup,
          kind: p.kind,
          content: p.content,
          scheduled_date: p.scheduledDate,
          scheduled_time: p.scheduledTime,
        }
      : { archived: parsed.data.archived };
    const { data, error } = await access.db
      .from("preschool_plans")
      .update(patch)
      .eq("id", id)
      .eq("user_id", access.user.id)
      .eq("revision", parsed.data.revision)
      .eq("archived", requiredArchivedState)
      .neq("generation_status", "generating")
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return NextResponse.json({ error: "revision_conflict" }, { status: 409 });
    return NextResponse.json({ plan: planDto(data) });
  } catch (error) {
    return NextResponse.json(
      { error: "preschool_save_failed" },
      {
        status:
          error instanceof SyntaxError ||
          (error instanceof Error &&
            ["too_large", "invalid_json"].includes(error.message))
            ? 400
            : 500,
      },
    );
  }
}
