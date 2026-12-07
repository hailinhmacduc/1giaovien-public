import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);
const admin = enabled
  ? createClient(url!, serviceKey!, { auth: { autoRefreshToken: false, persistSession: false } })
  : null;
const subjectId = "11111111-1111-1111-1111-111111111111";

describe.skipIf(!enabled)("lesson template direct-share database contract", () => {
  it("publishes atomically, caps a teacher at ten shares, and replays without a second event", async () => {
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const email = `direct_share_${suffix}@t.test`;
    const createdTemplateIds: string[] = [];
    let userId: string | undefined;
    let organizationId: string | undefined;
    try {
      const user = await admin!.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
      if (user.error || !user.data.user) throw user.error ?? new Error("user_missing");
      userId = user.data.user.id;
      const organization = await admin!.from("organizations").insert({ name: `Direct share ${suffix}` }).select("id").single();
      if (organization.error || !organization.data) throw organization.error ?? new Error("organization_missing");
      organizationId = organization.data.id;
      const membership = await admin!.from("organization_members").insert({ organization_id: organizationId, user_id: userId, role: "owner" });
      if (membership.error) throw membership.error;

      for (let index = 0; index < 11; index += 1) {
        const templateId = crypto.randomUUID();
        const revisionId = crypto.randomUUID();
        createdTemplateIds.push(templateId);
        const template = await admin!.from("lesson_templates").insert({
          id: templateId,
          organization_id: organizationId,
          owner_user_id: userId,
          name: `Mẫu ${index + 1}`,
          title: `Mẫu ${index + 1}`,
          description: "Mẫu kiểm thử chia sẻ trực tiếp",
          summary: "Mẫu kiểm thử chia sẻ trực tiếp",
          topic: "Phép cộng",
          grade_id: 3,
          subject_id: subjectId,
          education_level: "PRIMARY",
          education_level_code: "primary",
          duration_minutes: 40,
          source_type: "COMMUNITY",
          status: "DRAFT",
          visibility: "PRIVATE",
          input_config: { sourceType: "LESSON_PLAN" },
          content: { schemaVersion: "lesson-plan-v1" },
        }).select("id").single();
        if (template.error) throw template.error;
        const revision = await admin!.from("lesson_template_revisions").insert({
          id: revisionId,
          template_id: templateId,
          revision_no: 1,
          structured_content: { schemaVersion: "lesson-plan-v1" },
          source_snapshot: { sourceType: "LESSON_PLAN" },
          status: "DRAFT",
          created_by: userId,
        }).select("id").single();
        if (revision.error) throw revision.error;

        const shared = await admin!.rpc("share_lesson_template", {
          p_owner_user_id: userId,
          p_template_id: templateId,
          p_revision_id: revisionId,
        });
        if (index < 10) {
          expect(shared.error).toBeNull();
          expect(shared.data?.[0]).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC", quota_limit: 10, quota_used: index + 1, replayed: false });
        } else {
          expect(shared.data).toBeNull();
          expect(shared.error?.message).toContain("lesson_template_share_quota_exceeded");
        }
      }

      const firstRevision = await admin!.from("lesson_template_revisions").select("id").eq("template_id", createdTemplateIds[0]).single();
      const replay = await admin!.rpc("share_lesson_template", {
        p_owner_user_id: userId,
        p_template_id: createdTemplateIds[0],
        p_revision_id: firstRevision.data!.id,
      });
      expect(replay.error).toBeNull();
      expect(replay.data?.[0]).toMatchObject({ quota_used: 10, quota_limit: 10, replayed: true });

      const events = await admin!.from("lesson_template_share_events").select("id").eq("owner_user_id", userId);
      expect(events.error).toBeNull();
      expect(events.data).toHaveLength(10);
      const published = await admin!.from("lesson_templates").select("status, visibility, current_published_revision_id").eq("id", createdTemplateIds[0]).single();
      expect(published.data).toMatchObject({ status: "PUBLISHED", visibility: "PUBLIC" });
    } finally {
      if (organizationId) await admin!.from("organizations").delete().eq("id", organizationId);
      if (userId) await admin!.auth.admin.deleteUser(userId);
    }
  });
});
