import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
vi.mock("../lib/licensing/account-entitlement.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/licensing/account-entitlement.js")>()),
  getAccountEntitlement: vi.fn(async () => ({ plan: "LITE", status: "active", hasAccess: true, startsAt: null, expiresAt: null })),
}));
vi.mock("../lib/billing/service.js", () => ({ getBillingMe: vi.fn(async () => null) }));

import { getTeacherSettings, updateTeacherSettings } from "../lib/settings/settings-service.js";

const userId = "11111111-1111-4111-8111-111111111111";

/** Minimal Supabase double: every select() is awaitable and chainable. */
function readOnlyDb(rows: Record<string, unknown>) {
  const result = (table: string) => Promise.resolve({ data: rows[table] ?? null, error: null });
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId, email: "co.lan@example.test", app_metadata: { provider: "email" } } }, error: null }) },
    from: vi.fn((table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => result(table),
        maybeSingle: () => result(table),
        then: (...args: Parameters<Promise<unknown>["then"]>) => result(table).then(...args),
      };
      return chain;
    }),
    storage: { from: vi.fn(() => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://db.example.com/storage/v1/object/public/avatars/${path}` } }) })) },
  } as unknown as SupabaseClient;
}

describe("getTeacherSettings", () => {
  it("exposes the stored avatar as a public URL the settings page can render", async () => {
    const avatarPath = `teachers/${userId}/33333333-3333-4333-8333-333333333333.webp`;
    const db = readOnlyDb({ teacher_profiles: { full_name: "Cô Lan", avatar_path: avatarPath } });

    const settings = await getTeacherSettings(db, userId);

    expect(settings.profile.avatarUrl).toBe(`https://db.example.com/storage/v1/object/public/avatars/${avatarPath}`);
  });

  it("reports no avatar when the teacher has not uploaded one", async () => {
    const db = readOnlyDb({ teacher_profiles: { full_name: "Cô Lan", avatar_path: null } });

    const settings = await getTeacherSettings(db, userId);

    expect(settings.profile.avatarUrl).toBeNull();
  });
});

describe("updateTeacherSettings", () => {
  it("removes preschool when an explicit levels update selects only general education", async () => {
    const rows: Record<string, unknown> = {
      teacher_profiles: {full_name:"Cô Lan",levels:["primary"]},
      teacher_workspace_settings: {preschool_enabled:true,age_groups:["4-5"],default_workspace:"preschool"},
    };
    const db = readOnlyDb(rows);
    db.rpc = vi.fn(async (name: string) => {
      if (name === "save_teacher_settings_v2") rows.teacher_workspace_settings = {preschool_enabled:false,age_groups:["4-5"],default_workspace:"general"};
      const data = {full_name:"Cô Lan",levels:["primary"]};
      return {data:name === "save_teacher_settings_v2" ? data : [data],error:null};
    }) as unknown as SupabaseClient["rpc"];
    const settings = await updateTeacherSettings(db,userId,{profile:{displayName:"Cô Lan",levels:["primary"]}});
    expect(settings.profile.levels).toEqual(["primary"]);
    expect(settings.profile.defaultWorkspace).toBe("general");
  });
  it("loads the catalog before the mutation so a catalog failure cannot follow a committed RPC", async () => {
    const catalogFailure = new Error("catalog unavailable");
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    const db = {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } }, error: null }) },
      rpc,
      from: vi.fn(() => ({
        // Every catalog read fails: ordered lists and the filtered
        // grade_subject_catalog lookup alike.
        select: vi.fn().mockReturnValue({
          order: vi.fn().mockResolvedValue({ data: null, error: catalogFailure }),
          eq: vi.fn().mockResolvedValue({ data: null, error: catalogFailure }),
        }),
      })),
    } as unknown as SupabaseClient;

    await expect(updateTeacherSettings(db, "11111111-1111-4111-8111-111111111111", { preferences: { theme: "light" } })).rejects.toBe(catalogFailure);
    expect(rpc).not.toHaveBeenCalled();
  });
});
