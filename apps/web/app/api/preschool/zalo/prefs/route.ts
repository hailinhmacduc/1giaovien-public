import { NextResponse } from "next/server";
import { z } from "zod";
import { preschoolAccess } from "../../../../../lib/preschool/api.js";
import { updatePreschoolZaloPrefs } from "../../../../../lib/preschool/zalo.js";

export const dynamic = "force-dynamic";
const schema = z.object({ digestEnabled: z.boolean().optional(), digestSendAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional() }).strict().refine((value) => value.digestEnabled !== undefined || value.digestSendAt !== undefined);
export async function PATCH(request: Request) {
  const access = await preschoolAccess(); if (access.response) return access.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  try { return NextResponse.json(await updatePreschoolZaloPrefs(access.db, access.user.id, parsed.data)); }
  catch { return NextResponse.json({ error: "preschool_zalo_prefs_failed" }, { status: 500 }); }
}
