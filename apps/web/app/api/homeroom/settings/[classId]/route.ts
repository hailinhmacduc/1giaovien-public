import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../../lib/supabase/server.js";
import { getEffectiveSettings, saveSetting, type SettingKey } from "../../../../../lib/homeroom/settings.js";

const VALID_KEYS: SettingKey[] = ["alert_thresholds", "event_types", "comment_templates", "notification_templates"];

/** Effective (merged system→org→class) settings + competition rules for the class. */
export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const data = await getEffectiveSettings(supabase, classId);
    return NextResponse.json(data);
  } catch (error) {
    console.error("GET settings failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/** Save one setting key at org or class scope (version bumped + audited). */
export async function PUT(request: Request, { params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { key?: string; value?: unknown; scope?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!body.key || !VALID_KEYS.includes(body.key as SettingKey)) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }
  const scope = body.scope === "org" ? "org" : "class";
  try {
    await saveSetting(supabase, classId, user.id, body.key as SettingKey, body.value, scope);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("PUT settings failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
