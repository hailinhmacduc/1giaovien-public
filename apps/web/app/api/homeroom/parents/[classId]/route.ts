import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { listGuardiansForClass } from "../../../../../lib/homeroom/guardians.js";

/** Lists guardians for the class's active students. */
export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const items = await listGuardiansForClass(supabase, classId);
    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET parents failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
