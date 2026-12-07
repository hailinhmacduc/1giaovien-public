import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { parseProfileSetupInput, parseSettingsPatch } from "../../../lib/settings/settings-input.js";
import { resolveWorkspace } from "../../../lib/preschool/workspace.js";
import {
  getTeacherSettings,
  SettingsAuthorizationError,
  SettingsCatalogError,
  updateTeacherSettings,
} from "../../../lib/settings/settings-service.js";

async function getAuthenticatedUser() {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

export async function GET() {
  const { supabase, user } = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await getTeacherSettings(supabase, user.id));
  } catch (error) {
    if (error instanceof SettingsAuthorizationError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    console.error("GET /api/settings failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const parsed = parseSettingsPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });
  try {
    return NextResponse.json(await updateTeacherSettings(supabase, user.id, parsed.value));
  } catch (error) {
    if (error instanceof SettingsAuthorizationError) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    // The RPC raises 22023 both for a malformed patch and for a grade + subject
    // pair that is not in the catalog. Only the second is something the teacher
    // can act on, so it gets its own code instead of a generic invalid_input.
    if (error instanceof SettingsCatalogError) {
      const pairRejected = /catalog_pair|invalid_grade|invalid_subject/.test(error.message);
      return NextResponse.json({ error: pairRejected ? "invalid_catalog_pair" : "invalid_input" }, { status: 400 });
    }
    console.error("PATCH /api/settings failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

/**
 * Complete the one-time profile setup required by a new account.
 * OAuth accounts may create a password here; email signups already have one,
 * so the credential update is intentionally skipped when no password is sent.
 * The password is never persisted in the application database.
 */
export async function POST(request: Request) {
  const { supabase, user } = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const parsed = parseProfileSetupInput(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_input", issues: parsed.errors }, { status: 400 });

  if (parsed.value.password) {
    const { error: passwordError } = await supabase.auth.updateUser({ password: parsed.value.password });
    if (passwordError) {
      const normalized = passwordError.message.toLowerCase();
      if (normalized.includes("same password") || normalized.includes("same_password")) {
        return NextResponse.json({ error: "same_password" }, { status: 400 });
      }
      if (normalized.includes("weak") || passwordError.code === "weak_password") {
        // GoTrue lists why (length / characters / pwned) so the form can say which rule failed.
        const reasons = (passwordError as { reasons?: unknown }).reasons;
        return NextResponse.json({ error: "weak_password", reasons: Array.isArray(reasons) ? reasons.filter((reason) => typeof reason === "string") : [] }, { status: 400 });
      }
      console.error("POST /api/settings password update failed", passwordError);
      return NextResponse.json({ error: "password_update_failed" }, { status: 400 });
    }
  }

  const defaultWorkspace = resolveWorkspace(parsed.value.levels, parsed.value.defaultWorkspace);
  const { data, error } = await supabase.rpc("complete_teacher_workspace_profile", {
    p_username: parsed.value.username,
    p_full_name: parsed.value.teacherName,
    p_levels: parsed.value.levels,
    p_age_groups: parsed.value.ageGroups,
    p_default_workspace: defaultWorkspace,
  });
  if (error) {
    if (error.code === "23505" || error.message.toLowerCase().includes("username_taken")) {
      return NextResponse.json({ error: "username_taken" }, { status: 409 });
    }
    if (error.code === "22023") return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    if (error.code === "42501") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    console.error("POST /api/settings profile completion failed", error);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }

  const profile = data as { username?: string; full_name?: string; profile_completed_at?: string } | null;
  if (!profile) return NextResponse.json({ error: "internal_error" }, { status: 500 });
  return NextResponse.json({
    ok: true,
    profile: {
      username: profile.username ?? parsed.value.username,
      fullName: profile.full_name ?? parsed.value.teacherName,
      profileCompletedAt: profile.profile_completed_at ?? null,
      levels: parsed.value.levels,
      ageGroups: parsed.value.ageGroups,
      defaultWorkspace,
    },
  });
}
