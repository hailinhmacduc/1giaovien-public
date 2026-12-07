import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { auth: { getUser: vi.fn(), updateUser: vi.fn() }, rpc: vi.fn() },
  getTeacherSettings: vi.fn(),
  updateTeacherSettings: vi.fn(),
}));

vi.mock("../lib/supabase/server.js", () => ({ createServerSupabase: vi.fn(async () => mocks.db) }));
vi.mock("../lib/settings/settings-service.js", () => ({
  getTeacherSettings: mocks.getTeacherSettings,
  updateTeacherSettings: mocks.updateTeacherSettings,
  SettingsAuthorizationError: class SettingsAuthorizationError extends Error {},
  SettingsCatalogError: class SettingsCatalogError extends Error {},
}));

import { GET, PATCH, POST } from "../app/api/settings/route.js";

const user = { id: "11111111-1111-4111-8111-111111111111" };
const canonical = {
  profile: { fullName: "Cô Minh Anh", school: null },
  preferences: { defaultGradeId: 3, defaultSubjectId: "22222222-2222-4222-8222-222222222222", defaultDurationMinutes: 45, remindLesson: true, curriculumUpdates: true, materialSuggestions: false, theme: "light", updatedAt: "2026-08-15T10:00:00.000Z" },
  catalog: { grades: [{ id: 3, nameVi: "Lớp 3" }], subjects: [{ id: "22222222-2222-4222-8222-222222222222", nameVi: "Toán" }] },
};

beforeEach(() => {
  mocks.db.auth.getUser.mockReset();
  mocks.db.auth.updateUser.mockReset();
  mocks.db.rpc.mockReset();
  mocks.getTeacherSettings.mockReset();
  mocks.updateTeacherSettings.mockReset();
  mocks.db.auth.getUser.mockResolvedValue({ data: { user }, error: null });
  mocks.db.auth.updateUser.mockResolvedValue({ data: { user }, error: null });
  mocks.db.rpc.mockResolvedValue({ data: { username: "minhanh", full_name: "Cô Minh Anh", onboarding_required: false, profile_completed_at: "2026-08-28T00:00:00.000Z" }, error: null });
});

describe("/api/settings", () => {
  it("returns a stable unauthorized response before reading settings", async () => {
    mocks.db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });

    const response = await GET();
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    expect(mocks.getTeacherSettings).not.toHaveBeenCalled();
  });

  it("returns authenticated canonical settings and sends only validated input to the service", async () => {
    mocks.getTeacherSettings.mockResolvedValue(canonical);
    mocks.updateTeacherSettings.mockResolvedValue(canonical);

    const get = await GET();
    expect(await get.json()).toEqual(canonical);

    const patch = await PATCH(new Request("http://localhost/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preferences: { defaultDurationMinutes: 45 } }),
    }));
    expect(patch.status).toBe(200);
    await expect(patch.json()).resolves.toEqual(canonical);
    expect(mocks.updateTeacherSettings).toHaveBeenCalledWith(mocks.db, user.id, { preferences: { defaultDurationMinutes: 45 } });
  });

  it("keeps invalid input and internal faults distinguishable", async () => {
    const invalid = await PATCH(new Request("http://localhost/api/settings", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ preferences: { theme: "dark" } }),
    }));
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toMatchObject({ error: "invalid_input" });
    expect(mocks.updateTeacherSettings).not.toHaveBeenCalled();

    mocks.updateTeacherSettings.mockRejectedValue(new Error("database unavailable"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failed = await PATCH(new Request("http://localhost/api/settings", {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ preferences: { theme: "light" } }),
      }));
      expect(failed.status).toBe(500);
      await expect(failed.json()).resolves.toEqual({ error: "internal_error" });
    } finally {
      consoleError.mockRestore();
    }
  });

  it("tells the teacher a grade + subject pair is not in the catalog", async () => {
    const { SettingsCatalogError } = await import("../lib/settings/settings-service.js");
    mocks.updateTeacherSettings.mockRejectedValue(new SettingsCatalogError("settings_invalid_catalog_pair"));

    const response = await PATCH(new Request("http://localhost/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preferences: { defaultGradeId: 8, defaultSubjectId: "22222222-2222-4222-8222-222222222222" } }),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_catalog_pair" });
  });

  it("sets the password and completes the authenticated teacher profile", async () => {
    const response = await POST(new Request("http://localhost/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "  MinhAnh ", teacherName: "  Cô Minh Anh  ", password: "Passw0rd!", levels: ["primary"] }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true, profile: { username: "minhanh", fullName: "Cô Minh Anh" } });
    expect(mocks.db.auth.updateUser).toHaveBeenCalledWith({ password: "Passw0rd!" });
    expect(mocks.db.rpc).toHaveBeenCalledWith("complete_teacher_workspace_profile", { p_username: "minhanh", p_full_name: "Cô Minh Anh", p_levels: ["primary"], p_age_groups: [], p_default_workspace: "general" });
  });

  it("completes an email signup profile without trying to replace its existing password", async () => {
    const response = await POST(new Request("http://localhost/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "emailteacher", teacherName: "Cô Email", levels: ["primary"] }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true, profile: { username: "minhanh" } });
    expect(mocks.db.auth.updateUser).not.toHaveBeenCalled();
    expect(mocks.db.rpc).toHaveBeenCalledWith("complete_teacher_workspace_profile", { p_username: "emailteacher", p_full_name: "Cô Email", p_levels: ["primary"], p_age_groups: [], p_default_workspace: "general" });
  });

  it("rejects an invalid profile setup before changing the account", async () => {
    const response = await POST(new Request("http://localhost/api/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "bad name", teacherName: "Cô Minh Anh", password: "short" }),
    }));

    expect(response.status).toBe(400);
    expect(mocks.db.auth.updateUser).not.toHaveBeenCalled();
    expect(mocks.db.rpc).not.toHaveBeenCalled();
  });
});
