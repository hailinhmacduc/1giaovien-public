import { describe, expect, it } from "vitest";
import { admin, makeTeacher } from "./helpers.js";

describe("Phiếu học tập persistence and RLS", () => {
  it("pins the lesson version, isolates organizations, and protects revisions", async () => {
    const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const owner = await makeTeacher(`worksheet_owner_${suffix}@t.test`);
    const member = await makeTeacher(`worksheet_member_${suffix}@t.test`);
    const outsider = await makeTeacher(`worksheet_outsider_${suffix}@t.test`);
    const cleanupUserIds = [owner.userId, member.userId, outsider.userId];

    try {
      await admin.from("organization_members").insert({
        organization_id: owner.orgId,
        user_id: member.userId,
        role: "teacher",
      });

      const lesson = await admin.from("lesson_plans").insert({
        organization_id: owner.orgId,
        owner_user_id: owner.userId,
        title: "Bài nguồn phiếu học tập",
        grade_id: 3,
        subject_id: "11111111-1111-1111-1111-111111111111",
        education_level_code: "primary",
        duration_minutes: 45,
      }).select("id").single();
      expect(lesson.error).toBeNull();
      const version = await admin.from("lesson_plan_versions").insert({
        lesson_plan_id: lesson.data!.id,
        version_number: 1,
        content: { schemaVersion: "lesson-plan-v1", title: "Bài nguồn", objectives: ["LO-1"] },
      }).select("id").single();
      expect(version.error).toBeNull();

      const worksheet = await admin.from("worksheets").insert({
        organization_id: owner.orgId,
        created_by_user_id: owner.userId,
        lesson_plan_version_id: version.data!.id,
        title: "Phiếu học tập: Bài nguồn",
        source_type: "LESSON_PLAN",
        worksheet_type: "PRACTICE",
        status: "BLUEPRINT_READY",
        settings: { targetMinutes: 15 },
      }).select("*").single();
      expect(worksheet.error).toBeNull();

      const ownerRead = await owner.client.from("worksheets").select("id, title").eq("id", worksheet.data!.id).single();
      const memberRead = await member.client.from("worksheets").select("id").eq("id", worksheet.data!.id);
      const outsiderRead = await outsider.client.from("worksheets").select("id").eq("id", worksheet.data!.id);
      expect(ownerRead.data?.id).toBe(worksheet.data!.id);
      expect(memberRead.data).toHaveLength(1);
      expect(outsiderRead.data).toEqual([]);

      const ownerUpdate = await owner.client.from("worksheets").update({ title: "Phiếu học tập đã sửa" }).eq("id", worksheet.data!.id).select("title").single();
      expect(ownerUpdate.error).toBeNull();
      const memberUpdate = await member.client.from("worksheets").update({ title: "Không được sửa" }).eq("id", worksheet.data!.id).select("id");
      expect(memberUpdate.error).toBeNull();
      expect(memberUpdate.data).toEqual([]);

      const immutableSource = await owner.client.from("worksheets").update({ lesson_plan_version_id: crypto.randomUUID() }).eq("id", worksheet.data!.id).select("id");
      expect(immutableSource.error).not.toBeNull();

      const invalidRevision = await owner.client.from("worksheet_revisions").insert({
        worksheet_id: worksheet.data!.id,
        revision_no: 1,
        origin: "AI",
        created_by_user_id: owner.userId,
        blueprint: { schemaVersion: "worksheet-blueprint-v1" },
        document: { version: "1.0" },
      });
      expect(invalidRevision.error).not.toBeNull();
    } finally {
      await admin.from("organizations").delete().eq("id", owner.orgId);
      await admin.from("organizations").delete().eq("id", member.orgId);
      await admin.from("organizations").delete().eq("id", outsider.orgId);
      for (const userId of cleanupUserIds) await admin.auth.admin.deleteUser(userId);
    }
  }, 30_000);
});
