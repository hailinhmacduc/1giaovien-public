import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { createFundItem, deleteFundItem, getFundView, recordFundPayment } from "../../../../../lib/homeroom/fund.js";
import { HomeroomValidationError } from "../../../../../lib/homeroom/errors.js";

export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await getFundView(supabase, classId));
  } catch (error) {
    console.error("GET fund failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** POST {action:'item', name, amount, due_date?, note?} | {action:'pay', item_id, student_id, paid_amount, note?}. */
export async function POST(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    if (body.action === "pay") {
      if (typeof body.item_id !== "string" || typeof body.student_id !== "string") {
        return NextResponse.json({ error: "invalid_input" }, { status: 400 });
      }
      await recordFundPayment(supabase, body.item_id, body.student_id, Number(body.paid_amount), body.note as string | null);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "item") {
      const id = await createFundItem(supabase, classId, {
        name: String(body.name ?? ""),
        amount: Number(body.amount),
        due_date: (body.due_date as string | null) ?? null,
        note: (body.note as string | null) ?? null,
      });
      return NextResponse.json({ id }, { status: 201 });
    }
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  } catch (error) {
    if (error instanceof HomeroomValidationError) {
      return NextResponse.json({ error: "invalid_input", issues: error.issues }, { status: 400 });
    }
    console.error("POST fund failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const itemId = new URL(request.url).searchParams.get("id");
  if (!itemId) return NextResponse.json({ error: "missing_id" }, { status: 400 });
  try {
    await deleteFundItem(supabase, itemId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE fund item failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
