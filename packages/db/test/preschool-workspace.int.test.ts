import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Opt-in, literal loopback only. Every fixture is rolled back; never reset DB.
describe.skipIf(process.env.PRESCHOOL_LOCAL_DB_TEST !== "1")(
  "preschool database boundary",
  () => {
    const owner = randomUUID(),
      other = randomUUID(),
      planId = randomUUID(),
      eventId = randomUUID();
    const db = new pg.Client({
      connectionString:
        "postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres",
    });
    beforeAll(async () => {
      await db.connect();
      await db.query("begin");
      await db.query("insert into auth.users(id,email) values($1,$2),($3,$4)", [
        owner,
        `preschool-${owner}@example.invalid`,
        other,
        `preschool-${other}@example.invalid`,
      ]);
      await db.query(
        "insert into public.teacher_profiles(user_id,full_name,onboarding_required) values($1,'Cô Kiểm thử',true),($2,'Cô Khác',false)",
        [owner, other],
      );
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        owner,
      ]);
    });
    afterAll(async () => {
      await db.query("rollback");
      await db.end();
    });
    it("atomically completes preschool onboarding and preserves the general enum", async () => {
      await db.query(
        "select public.complete_teacher_workspace_profile($1,'Cô Kiểm thử','[\"preschool\",\"primary\"]','[\"4-5\"]','preschool')",
        [`t${owner.replaceAll("-", "").slice(0, 20)}`],
      );
      const result = await db.query(
        "select p.onboarding_required,p.levels::text[],w.* from public.teacher_profiles p join public.teacher_workspace_settings w using(user_id) where p.user_id=$1",
        [owner],
      );
      expect(result.rows[0]).toMatchObject({
        onboarding_required: false,
        levels: ["primary"],
        preschool_enabled: true,
        age_groups: ["4-5"],
        default_workspace: "preschool",
      });
    });
    it("rolls back the name and onboarding when age validation fails", async () => {
      await db.query("savepoint invalid_age");
      await expect(
        db.query(
          "select public.complete_teacher_workspace_profile($1,'Changed','[\"preschool\"]','[]','preschool')",
          [`t${owner.replaceAll("-", "").slice(0, 20)}`],
        ),
      ).rejects.toMatchObject({ code: "22023" });
      await db.query("rollback to invalid_age");
      expect(
        (
          await db.query(
            "select full_name from public.teacher_profiles where user_id=$1",
            [owner],
          )
        ).rows[0].full_name,
      ).toBe("Cô Kiểm thử");
    });
    it("persists a mixed-account switch and blocks direct workspace mutation", async () => {
      await db.query(
        'select public.save_teacher_settings_v2(\'{"profile":{"displayName":"Cô Kiểm thử","defaultWorkspace":"general"}}\')',
      );
      expect(
        (
          await db.query(
            "select default_workspace from public.teacher_workspace_settings where user_id=$1",
            [owner],
          )
        ).rows[0].default_workspace,
      ).toBe("general");
      await db.query("savepoint direct_write");
      await expect(
        db.query(
          "update public.teacher_workspace_settings set preschool_enabled=false",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to direct_write");
    });
    it("owns plans, fences stale revisions and prevents cross-user reads/writes", async () => {
      await db.query(
        "insert into public.preschool_plans(id,user_id,title,age_group,kind,content) values($1,$2,'Kế hoạch test','4-5','activity','{\"schemaVersion\":\"preschool-plan-v1\"}')",
        [planId, owner],
      );
      const update = await db.query(
        "update public.preschool_plans set title='Đã sửa' where id=$1 and revision=1 returning revision",
        [planId],
      );
      expect(update.rows[0].revision).toBe(2);
      expect(
        (
          await db.query(
            "update public.preschool_plans set title='Stale' where id=$1 and revision=1 returning id",
            [planId],
          )
        ).rowCount,
      ).toBe(0);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        other,
      ]);
      expect(
        (
          await db.query("select id from public.preschool_plans where id=$1", [
            planId,
          ])
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await db.query(
            "update public.preschool_plans set title='Other' where id=$1",
            [planId],
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await db.query(
            "select user_id from public.teacher_workspace_settings where user_id=$1",
            [owner],
          )
        ).rowCount,
      ).toBe(0);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
        owner,
      ]);
    });
    it("accepts visual v3 plan content and still rejects unknown schema versions", async () => {
      const v3Id = randomUUID();
      await db.query(
        "insert into public.preschool_plans(id,user_id,title,age_group,kind,content) values($1,$2,'Giáo án v3','4-5','activity','{\"schemaVersion\":\"preschool-plan-v3\"}')",
        [v3Id, owner],
      );
      expect((await db.query("select content->>'schemaVersion' as v from public.preschool_plans where id=$1", [v3Id])).rows[0].v).toBe("preschool-plan-v3");
      await db.query("savepoint unknown_version");
      await expect(
        db.query(
          "insert into public.preschool_plans(id,user_id,title,age_group,kind,content) values($1,$2,'Sai','4-5','activity','{\"schemaVersion\":\"preschool-plan-v9\"}')",
          [randomUUID(), owner],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await db.query("rollback to unknown_version");
    });
    it("provides a public JPEG-only bucket for plan stock photos", async () => {
      await db.query("reset role");
      const bucket = await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id='preschool-photos'");
      await db.query("set local role authenticated");
      expect(bucket.rows[0]).toEqual({ public: true, file_size_limit: "2097152", allowed_mime_types: ["image/jpeg"] });
    });
    it("owns calendar events, increments revisions and isolates other teachers", async () => {
      await db.query(
        "insert into public.preschool_calendar_events(id,user_id,title,age_group,event_type,event_date,start_time,color) values($1,$2,'Sinh nhật bé','4-5','birthday','2026-09-16','15:00','rose')",
        [eventId, owner],
      );
      const update = await db.query(
        "update public.preschool_calendar_events set location='Tại lớp' where id=$1 and revision=1 returning revision",
        [eventId],
      );
      expect(update.rows[0].revision).toBe(2);
      expect((await db.query("update public.preschool_calendar_events set title='Stale' where id=$1 and revision=1 returning id", [eventId])).rowCount).toBe(0);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [other]);
      expect((await db.query("select id from public.preschool_calendar_events where id=$1", [eventId])).rowCount).toBe(0);
      expect((await db.query("delete from public.preschool_calendar_events where id=$1", [eventId])).rowCount).toBe(0);
      await db.query("select set_config('request.jwt.claim.sub',$1,true)", [owner]);
    });
    it("stores an independent preschool Zalo digest schedule", async () => {
      await db.query("insert into public.timetable_notification_prefs(owner_user_id,zalo_digest_enabled,digest_send_at,preschool_zalo_digest_enabled,preschool_digest_send_at) values($1,false,'07:15',true,'06:30')", [owner]);
      const row = (await db.query("select zalo_digest_enabled,digest_send_at::text,preschool_zalo_digest_enabled,preschool_digest_send_at::text,last_preschool_digest_sent_on from public.timetable_notification_prefs where owner_user_id=$1", [owner])).rows[0];
      expect(row).toMatchObject({ zalo_digest_enabled: false, digest_send_at: "07:15:00", preschool_zalo_digest_enabled: true, preschool_digest_send_at: "06:30:00", last_preschool_digest_sent_on: null });
    });
    it("rejects anonymous access and preserves plans after switching workspaces", async () => {
      expect(
        (
          await db.query(
            "select title from public.preschool_plans where id=$1",
            [planId],
          )
        ).rows[0].title,
      ).toBe("Đã sửa");
      await db.query("savepoint anonymous");
      await db.query("set local role anon");
      await expect(
        db.query("select * from public.preschool_plans"),
      ).rejects.toMatchObject({ code: "42501" });
      await db.query("rollback to anonymous");
      expect(
        (
          await db.query(
            "select has_function_privilege('anon','public.complete_teacher_workspace_profile(text,text,jsonb,jsonb,text)','execute') allowed",
          )
        ).rows[0].allowed,
      ).toBe(false);
    });
  },
);
