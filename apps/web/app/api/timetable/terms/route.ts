import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createTerm, updateTerm, deleteTerm } from "../../../../lib/timetable/mutations.js";
import { toTerm } from "../../../../lib/timetable/serialize.js";
import {
  errorResponse, isResponse, requireUser, mergeTermDates, ISO_DATE_SCHEMA,
} from "../../../../lib/timetable/http.js";

export const dynamic = "force-dynamic";

const termSchemaBase = z.object({
  name: z.string().trim().min(1).max(120),
  schoolYear: z.string().trim().max(40).nullish(),
  startDate: ISO_DATE_SCHEMA,
  endDate: ISO_DATE_SCHEMA,
  isCurrent: z.boolean().optional(),
});

const termSchema = termSchemaBase.refine((value) => value.endDate >= value.startDate, { message: "invalid_range" });

export async function GET() {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const result = await db.from("timetable_terms").select("*")
    .eq("owner_user_id", auth.userId).order("start_date", { ascending: false });
  if (result.error) return errorResponse(result.error, "GET terms");
  return NextResponse.json({ items: (result.data ?? []).map(toTerm) });
}

export async function POST(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const parsed = termSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    return NextResponse.json({ id: await createTerm(db, auth.userId, parsed.data) }, { status: 201 });
  } catch (error) {
    return errorResponse(error, "POST terms");
  }
}

export async function PATCH(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const body = await request.json().catch(() => null);
  const patchSchema = z.object({ id: z.string().uuid() })
    .and(termSchemaBase.partial());
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { id, ...input } = parsed.data;

  try {
    // Load the existing term to merge the patch and validate the result.
    const existing = await db.from("timetable_terms").select("*")
      .eq("id", id).eq("owner_user_id", auth.userId).single();
    if (existing.error || !existing.data) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const term = toTerm(existing.data);

    // If either date is being patched, validate the merged result.
    if (input.startDate || input.endDate) {
      const merged = mergeTermDates(term, input);
      if (!merged) {
        return NextResponse.json({ error: "invalid_range" }, { status: 400 });
      }
    }

    await updateTerm(db, auth.userId, id, input);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "PATCH terms");
  }
}

export async function DELETE(request: Request) {
  const db = await createServerSupabase();
  const auth = await requireUser(db);
  if (isResponse(auth)) return auth;
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try {
    await deleteTerm(db, auth.userId, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "DELETE terms");
  }
}
