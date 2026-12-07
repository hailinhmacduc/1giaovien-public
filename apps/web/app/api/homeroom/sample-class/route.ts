import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { createSampleClass } from "../../../../lib/homeroom/sample-class.js";

/** Creates a fully-populated demo class in the caller's workspace (real, editable data). */
export async function POST() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const id = await createSampleClass(supabase);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    console.error("POST /api/homeroom/sample-class failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
