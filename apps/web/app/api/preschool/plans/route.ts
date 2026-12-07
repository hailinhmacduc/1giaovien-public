import { NextResponse } from "next/server";
import { planPhotosOwnedBy } from "../../../../lib/preschool/photos.js";
import { z } from "zod";
import {
  preschoolAccess,
  boundedJson,
  planDto,
} from "../../../../lib/preschool/api.js";
import {
  dateSchema,
  planInputSchema,
} from "../../../../lib/preschool/plans.js";
import { ageGroupSchema } from "../../../../lib/preschool/workspace.js";

export async function GET(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const params = new URL(request.url).searchParams;
    const page = z.coerce
      .number()
      .int()
      .min(0)
      .max(1000)
      .safeParse(params.get("page") ?? 0);
    if (!page.success)
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const archived = z
      .enum(["0", "1"])
      .safeParse(params.get("archived") ?? "0");
    if (!archived.success)
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    let query = access.db
      .from("preschool_plans")
      .select("*")
      .eq("user_id", access.user.id)
      .eq("archived", archived.data === "1");
    if (params.get("age")) {
      const age = ageGroupSchema.safeParse(params.get("age"));
      if (!age.success)
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      query = query.eq("age_group", age.data);
    }
    const search = (params.get("q") ?? "").trim();
    if (search.length > 100)
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (search)
      query = query.ilike("title", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
    if (params.get("scheduled") === "1")
      query = query.not("scheduled_date", "is", null);
    const from = params.get("from");
    const to = params.get("to");
    if (Boolean(from) !== Boolean(to))
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (from && to) {
      if (!dateSchema.safeParse(from).success || !dateSchema.safeParse(to).success) {
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      }
      const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
      if (span < 0 || span > 41)
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      query = query.gte("scheduled_date", from).lte("scheduled_date", to);
    }
    if (params.get("date")) {
      const date = params.get("date")!;
      if (!dateSchema.safeParse(date).success)
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      query = query.eq("scheduled_date", date);
    }
    const orderedQuery = params.get("scheduled") === "1"
      ? query
          .order("scheduled_date", { ascending: true })
          .order("scheduled_time", { ascending: true, nullsFirst: false })
          .order("id")
      : query.order("updated_at", { ascending: false }).order("id");
    const pageSize = from && to ? 200 : 30;
    const { data, error } = await orderedQuery.range(
      page.data * pageSize,
      page.data * pageSize + pageSize,
    );
    if (error) throw error;
    return NextResponse.json({
      plans: (data ?? []).slice(0, pageSize).map(planDto),
      hasMore: (data?.length ?? 0) > pageSize,
    });
  } catch {
    return NextResponse.json(
      { error: "preschool_load_failed" },
      { status: 500 },
    );
  }
}
export async function POST(request: Request) {
  try {
    const access = await preschoolAccess();
    if (access.response) return access.response;
    const parsed = z
      .object({ id: z.string().uuid(), plan: planInputSchema })
      .strict()
      .safeParse(await boundedJson(request));
    if (!parsed.success)
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const { plan, id } = parsed.data;
    if (!planPhotosOwnedBy(plan.content, access.user.id))
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    const { error } = await access.db
      .from("preschool_plans")
      .upsert(
        {
          id,
          user_id: access.user.id,
          title: plan.title,
          age_group: plan.ageGroup,
          kind: plan.kind,
          content: plan.content,
          scheduled_date: plan.scheduledDate,
          scheduled_time: plan.scheduledTime,
        },
        { onConflict: "id", ignoreDuplicates: true },
      );
    if (error) throw error;
    const { data, error: readError } = await access.db
      .from("preschool_plans")
      .select("*")
      .eq("id", id)
      .eq("user_id", access.user.id)
      .single();
    if (readError) throw readError;
    return NextResponse.json({ plan: planDto(data) }, { status: 201 });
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
