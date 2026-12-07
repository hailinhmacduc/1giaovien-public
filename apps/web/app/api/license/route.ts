import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { getAccountEntitlement } from "../../../lib/licensing/account-entitlement.js";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    return NextResponse.json(await getAccountEntitlement(user.id));
  } catch (error) {
    console.error("GET /api/license failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
