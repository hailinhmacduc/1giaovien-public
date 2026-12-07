import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { getTeacherSettings, SettingsCatalogError, updateTeacherSettings } from "../lib/settings/settings-service.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
const userIds: string[] = [];

async function makeTeacher(label: string, createProfile = true) {
  const email = `settings_${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user!.id;
  userIds.push(userId);
  if (createProfile) {
    const profile = await admin.from("teacher_profiles").insert({ user_id: userId, full_name: `${label} giáo viên` });
    if (profile.error) throw profile.error;
  }
  const client = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signedIn.error) throw signedIn.error;
  return { client, userId };
}

afterAll(async () => {
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

describe("teacher settings persistence", () => {
  it("creates one self-owned preference row, validates catalog ids, and never exposes it to another user", async () => {
    const owner = await makeTeacher("owner");
    const other = await makeTeacher("other");
    const subjectId = "11111111-1111-1111-1111-111111111111";

    const initial = await updateTeacherSettings(owner.client, owner.userId, {
      profile: { displayName: "Cô Chủ nhiệm" },
      preferences: { defaultGradeId: 3, defaultSubjectId: subjectId, defaultDurationMinutes: 45, theme: "system" },
    });
    expect(initial).toMatchObject({
      profile: { fullName: "Cô Chủ nhiệm" },
      preferences: { defaultGradeId: 3, defaultSubjectId: subjectId, defaultDurationMinutes: 45, theme: "system" },
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const changed = await updateTeacherSettings(owner.client, owner.userId, { preferences: { theme: "light" } });
    expect(new Date(changed.preferences.updatedAt ?? 0).valueOf()).toBeGreaterThan(new Date(initial.preferences.updatedAt ?? 0).valueOf());
    const cleared = await updateTeacherSettings(owner.client, owner.userId, {
      preferences: { defaultGradeId: null, defaultSubjectId: null },
    });
    expect(cleared.preferences).toMatchObject({ defaultGradeId: null, defaultSubjectId: null });

    await expect(getTeacherSettings(owner.client, owner.userId)).resolves.toMatchObject({
      profile: { fullName: "Cô Chủ nhiệm" },
      preferences: { defaultGradeId: null, defaultSubjectId: null },
    });
    const directOwnerWrite = await owner.client.from("teacher_preferences").update({ theme: "system" }).eq("user_id", owner.userId);
    expect(directOwnerWrite.error).not.toBeNull();
    const crossUserRead = await other.client.from("teacher_preferences").select("user_id").eq("user_id", owner.userId);
    expect(crossUserRead.error).toBeNull();
    expect(crossUserRead.data).toEqual([]);
    const crossUserWrite = await other.client.from("teacher_preferences").update({ theme: "system" }).eq("user_id", owner.userId);
    expect(crossUserWrite.error).not.toBeNull();
    const persisted = await admin.from("teacher_preferences").select("theme").eq("user_id", owner.userId).single();
    expect(persisted.data).toEqual({ theme: "light" });

    const rawInvalidRpc = await owner.client.rpc("save_teacher_settings", { p_patch: { profile: { displayName: "   " } } });
    expect(rawInvalidRpc.error).not.toBeNull();
    for (const p_patch of [
      { preferences: { defaultDurationMinutes: 0 } },
      { preferences: { remindLesson: "true" } },
      { preferences: { theme: "dark" } },
      { preferences: { defaultGradeId: 12, defaultSubjectId: subjectId } },
      { preferences: { unexpected: true } },
    ]) {
      const directInvalidRpc = await owner.client.rpc("save_teacher_settings", { p_patch });
      expect(directInvalidRpc.error).not.toBeNull();
    }

    await updateTeacherSettings(owner.client, owner.userId, {
      preferences: { defaultGradeId: 3, defaultSubjectId: subjectId, remindLesson: true, materialSuggestions: false },
    });
    await Promise.all([
      updateTeacherSettings(owner.client, owner.userId, { preferences: { remindLesson: false } }),
      updateTeacherSettings(owner.client, owner.userId, { preferences: { materialSuggestions: true } }),
    ]);
    await expect(getTeacherSettings(owner.client, owner.userId)).resolves.toMatchObject({
      preferences: { remindLesson: false, materialSuggestions: true },
    });

    await expect(updateTeacherSettings(owner.client, owner.userId, {
      preferences: { defaultGradeId: 12, defaultSubjectId: subjectId },
    })).rejects.toBeInstanceOf(SettingsCatalogError);

    const directProfileUpdate = await owner.client
      .from("teacher_profiles")
      .update({
        full_name: "Ghi trực tiếp",
        school: "Trường không qua RPC",
        levels: ["primary"],
        subjects: ["Toán"],
      })
      .eq("user_id", owner.userId);
    expect(directProfileUpdate.error).not.toBeNull();

    const directProfileDelete = await owner.client.from("teacher_profiles").delete().eq("user_id", owner.userId);
    expect(directProfileDelete.error).not.toBeNull();

    const fresh = await makeTeacher("profile_direct_insert", false);
    const directProfileInsert = await fresh.client
      .from("teacher_profiles")
      .insert({ user_id: fresh.userId, full_name: "Hồ sơ ghi trực tiếp", school: "Trường không qua RPC" });
    expect(directProfileInsert.error).not.toBeNull();
  });
});
