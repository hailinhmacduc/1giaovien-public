import { describe, expect, it } from "vitest";
import { admin, makeTeacher } from "./helpers.js";

type CatalogFixture = {
  seriesIds: string[];
  roleUserIds: string[];
  teachers: Array<{ orgId: string; userId: string }>;
};

function createFixture(): CatalogFixture {
  return { seriesIds: [], roleUserIds: [], teachers: [] };
}

async function cleanup(fixture: CatalogFixture) {
  for (const seriesId of fixture.seriesIds) {
    await admin.from("textbook_series").delete().eq("id", seriesId);
  }
  for (const userId of fixture.roleUserIds) {
    await admin.from("platform_user_roles").delete().eq("user_id", userId);
  }
  for (const teacher of fixture.teachers) {
    await admin.from("organization_members").delete().eq("organization_id", teacher.orgId);
    await admin.from("organizations").delete().eq("id", teacher.orgId);
    await admin.auth.admin.deleteUser(teacher.userId);
  }
}

describe("textbook catalog RLS", () => {
  it("allows only content admins to create textbook metadata", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const outsider = await makeTeacher(`textbook_outsider_${suffix}@t.test`);
      fixture.teachers.push(outsider);

      const denied = await outsider.client.from("textbook_series").insert({
        slug: `ket-noi-${suffix}`,
        name_vi: "Kết nối tri thức",
        publisher_name: "NXB Giáo dục Việt Nam",
      });
      expect(denied.error).not.toBeNull();

      const contentAdmin = await makeTeacher(`textbook_admin_${suffix}@t.test`);
      fixture.teachers.push(contentAdmin);
      fixture.roleUserIds.push(contentAdmin.userId);
      const role = await admin
        .from("platform_user_roles")
        .insert({ user_id: contentAdmin.userId, role: "content_admin" });
      expect(role.error).toBeNull();

      const allowed = await contentAdmin.client
        .from("textbook_series")
        .insert({
          slug: `chan-troi-${suffix}`,
          name_vi: "Chân trời sáng tạo",
          publisher_name: "NXB Giáo dục Việt Nam",
        })
        .select("id")
        .single();
      expect(allowed.error).toBeNull();
      expect(allowed.data?.id).toEqual(expect.any(String));
      if (allowed.data?.id) fixture.seriesIds.push(allowed.data.id);
    } finally {
      await cleanup(fixture);
    }
  });

  it("shows a platform role only to its assigned user", async () => {
    const fixture = createFixture();
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    try {
      const reviewer = await makeTeacher(`textbook_reviewer_${suffix}@t.test`);
      const outsider = await makeTeacher(`textbook_role_outsider_${suffix}@t.test`);
      fixture.teachers.push(reviewer, outsider);
      fixture.roleUserIds.push(reviewer.userId);
      const role = await admin
        .from("platform_user_roles")
        .insert({ user_id: reviewer.userId, role: "content_reviewer" });
      expect(role.error).toBeNull();

      const ownRoles = await reviewer.client.from("platform_user_roles").select("user_id, role");
      const outsiderRoles = await outsider.client.from("platform_user_roles").select("user_id, role");

      expect(ownRoles.error).toBeNull();
      expect(ownRoles.data).toEqual([{ user_id: reviewer.userId, role: "content_reviewer" }]);
      expect(outsiderRoles.error).toBeNull();
      expect(outsiderRoles.data).toEqual([]);
    } finally {
      await cleanup(fixture);
    }
  });
});
