import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../../lib/supabase/server.js";
import { billingErrorResponse, toBillingError } from "../../../../../../lib/billing/errors.js";
import { getOrderStatus } from "../../../../../../lib/billing/service.js";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Vui lòng đăng nhập." } }, { status: 401 });
  try {
    return NextResponse.json(await getOrderStatus(supabase, user.id, (await params).id), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const resolved = toBillingError(error);
    return NextResponse.json(billingErrorResponse(resolved), { status: resolved.status });
  }
}
