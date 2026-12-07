import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-ignore Shared safety guard is executable plain ESM.
import { assertLocalPostgresTarget, assertResolvedLocalPostgresTarget } from "../scripts/local-target-safety.mjs";

const connectionString = process.env.PRESCHOOL_TEST_DATABASE_URL
  ?? "postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres";
const enabled = process.env.PRESCHOOL_LOCAL_DB_TEST === "1";
const input = {
  topic: "Lá cây",
  ageGroup: "4-5",
  kind: "activity",
  domain: "cognitive",
  durationMinutes: 25,
  objectives: "Quan sát lá.",
  materials: "Lá lớn.",
  notes: "",
};
const completedDraft = {
  title: "Bé khám phá lá cây",
  ageGroup: "4-5",
  kind: "activity",
  scheduledDate: null,
  scheduledTime: null,
  content: {
    schemaVersion: "preschool-plan-v2",
    theme: "Lá cây",
    domain: "cognitive",
    durationMinutes: 25,
    objectives: "Trẻ quan sát lá.",
    expectedOutcomes: "Trẻ nêu được một đặc điểm của lá.",
    childContext: "Trẻ hứng thú với vật thật.",
    preparation: "Lá lớn, sạch và an toàn.",
    organization: "Nhóm nhỏ.",
    safetyAndInclusion: "Cô hỗ trợ theo khả năng từng trẻ.",
    steps: [{
      title: "Quan sát",
      description: "Trẻ quan sát lá.",
      teacherSupport: "Cô gợi mở bằng câu hỏi ngắn.",
      childExperience: "Trẻ chạm và mô tả lá.",
      observationCue: "Cách trẻ chú ý và diễn đạt.",
    }],
    observations: "Ghi nhận hứng thú.",
    familyConnection: "Cùng gia đình quan sát cây gần nhà.",
    evaluationAndAdjustment: "Điều chỉnh câu hỏi cho lần sau.",
  },
};

describe.skipIf(!enabled)("preschool durable generation SQL", () => {
  const db = new pg.Client({ connectionString });
  const owner = randomUUID();
  const other = randomUUID();
  const organization = randomUUID();
  let subscription: string = randomUUID();
  const period = randomUUID();

  beforeAll(async () => {
    assertLocalPostgresTarget(connectionString);
    assertResolvedLocalPostgresTarget(
      (db as unknown as { connectionParameters: Record<string, unknown> }).connectionParameters,
    );
    await db.connect();
    await db.query("begin");
    await db.query("insert into auth.users(id,email) values($1,$2),($3,$4)", [
      owner,
      `preschool-generation-${owner}@example.invalid`,
      other,
      `preschool-generation-${other}@example.invalid`,
    ]);
    await db.query("insert into public.organizations(id,name) values($1,'Preschool generation test')", [organization]);
    await db.query(
      "insert into public.organization_members(organization_id,user_id,role) values($1,$2,'owner')",
      [organization, owner],
    );
    await db.query(
      "insert into public.teacher_profiles(user_id,full_name,onboarding_required) values($1,'Cô Test',false),($2,'Cô Khác',false)",
      [owner, other],
    );
    await db.query(
      "insert into public.teacher_workspace_settings(user_id,preschool_enabled,age_groups,default_workspace) values($1,true,array['4-5'],'preschool')",
      [owner],
    );
    const bootstrapped = await db.query<{ id: string }>("select id from public.subscriptions where team_id=$1", [organization]);
    subscription = bootstrapped.rows[0]!.id;
    await db.query("delete from public.subscription_periods where subscription_id=$1", [subscription]);
    await db.query(
      "update public.subscriptions set status='ACTIVE',current_period_start=now()-interval '1 day',current_period_end=now()+interval '60 days' where id=$1",
      [subscription],
    );
    await db.query(
      "insert into public.subscription_periods(id,subscription_id,period_start,period_end,status) values($1,$2,now()-interval '1 day',now()+interval '30 days','ACTIVE')",
      [period, subscription],
    );
    await db.query(
      "insert into public.quota_buckets(subscription_period_id,meter_key,limit_units,used_units,scope,user_id) values($1,'lesson_plan_ai',20,0,'USER',$2)",
      [period, owner],
    );
  });

  afterAll(async () => {
    await db.query("rollback");
    await db.end();
  });

  async function reserve(runId: string, value: unknown = input) {
    return db.query<{ value: Record<string, unknown> }>(
      "select public.preschool_generation_reserve($1,$2,$3,$4::jsonb,'fake') value",
      [runId, owner, subscription, JSON.stringify(value)],
    );
  }

  it("reserves one run/consume for duplicate canonical input and rejects a collision", async () => {
    const runId = randomUUID();
    expect((await reserve(runId)).rows[0]!.value).toMatchObject({ id: runId, status: "queued" });
    expect((await reserve(runId, { ...input })).rows[0]!.value).toMatchObject({ id: runId, status: "queued" });
    expect(Number((await db.query("select count(*) count from public.quota_events where idempotency_key=$1", [`preschool:${owner}:${runId}`])).rows[0].count)).toBe(1);
    await db.query("savepoint collision");
    await expect(reserve(runId, { ...input, topic: "Khác" })).rejects.toMatchObject({ code: "P0001" });
    await db.query("rollback to collision");
  });

  it("creates a visible plan draft atomically and writes the completed AI document into it", async () => {
    const runId = randomUUID();
    const reserved = (await reserve(runId)).rows[0]!.value;
    expect(reserved).toMatchObject({ id: runId, plan_id: runId, status: "queued" });
    expect((await db.query(
      "select id,title,generation_status,generation_source from public.preschool_plans where id=$1",
      [runId],
    )).rows[0]).toMatchObject({
      id: runId,
      title: "Lá cây",
      generation_status: "generating",
      generation_source: "fake",
    });

    await db.query(
      "select public.preschool_generation_settle($1,'completed',$2::jsonb,null)",
      [runId, JSON.stringify(completedDraft)],
    );
    expect((await db.query(
      "select title,content,generation_status,generation_error from public.preschool_plans where id=$1",
      [runId],
    )).rows[0]).toMatchObject({
      title: completedDraft.title,
      content: completedDraft.content,
      generation_status: "ready",
      generation_error: null,
    });
  });

  it("rolls back the run when quota is denied", async () => {
    const runId = randomUUID();
    await db.query("update public.quota_buckets set limit_units=used_units where subscription_period_id=$1", [period]);
    await db.query("savepoint denied");
    await expect(reserve(runId)).rejects.toMatchObject({ code: "P0001" });
    await db.query("rollback to denied");
    expect(Number((await db.query("select count(*) count from public.preschool_generation_runs where id=$1", [runId])).rows[0].count)).toBe(0);
    await db.query("update public.quota_buckets set limit_units=20 where subscription_period_id=$1", [period]);
  });

  it("refunds failure once into the original period and never refunds completion", async () => {
    const failedId = randomUUID();
    await reserve(failedId);
    const oldUsed = Number((await db.query("select used_units from public.quota_buckets where subscription_period_id=$1", [period])).rows[0].used_units);
    await db.query("update public.subscription_periods set status='CLOSED' where id=$1", [period]);
    const newPeriod = randomUUID();
    await db.query("insert into public.subscription_periods(id,subscription_id,period_start,period_end,status) values($1,$2,now()-interval '1 hour',now()+interval '30 days','ACTIVE')", [newPeriod, subscription]);
    await db.query("insert into public.quota_buckets(subscription_period_id,meter_key,limit_units,used_units,scope,user_id) values($1,'lesson_plan_ai',20,0,'USER',$2)", [newPeriod, owner]);
    await db.query("select public.preschool_generation_settle($1,'failed',null,'generation_failed')", [failedId]);
    await db.query("select public.preschool_generation_settle($1,'failed',null,'generation_failed')", [failedId]);
    expect(Number((await db.query("select used_units from public.quota_buckets where subscription_period_id=$1", [period])).rows[0].used_units)).toBe(oldUsed - 1);
    expect(Number((await db.query("select used_units from public.quota_buckets where subscription_period_id=$1", [newPeriod])).rows[0].used_units)).toBe(0);
    expect(Number((await db.query("select count(*) count from public.quota_events where idempotency_key=$1", [`refund:preschool:${owner}:${failedId}`])).rows[0].count)).toBe(1);

    const completedId = randomUUID();
    await reserve(completedId);
    const before = Number((await db.query("select used_units from public.quota_buckets where subscription_period_id=$1", [newPeriod])).rows[0].used_units);
    await db.query("select public.preschool_generation_settle($1,'completed',$2::jsonb,null)", [completedId, JSON.stringify(completedDraft)]);
    await db.query("select public.preschool_generation_settle($1,'failed',null,'late_failure')", [completedId]);
    expect(Number((await db.query("select used_units from public.quota_buckets where subscription_period_id=$1", [newPeriod])).rows[0].used_units)).toBe(before);
  });

  it("durably grants one repair claim and keeps it immutable", async () => {
    const runId = randomUUID();
    await reserve(runId);
    const first = (await db.query<{ value: Record<string, unknown> }>(
      "select public.preschool_generation_begin_repair($1) value",
      [runId],
    )).rows[0]!.value;
    const second = (await db.query<{ value: Record<string, unknown> }>(
      "select public.preschool_generation_begin_repair($1) value",
      [runId],
    )).rows[0]!.value;
    expect(first).toMatchObject({ state: "acquired" });
    expect(second).toMatchObject({ state: "in_progress" });
    const repairStartedAt = (await db.query(
      "select repair_started_at from public.preschool_generation_runs where id=$1",
      [runId],
    )).rows[0].repair_started_at;
    expect(repairStartedAt).toBeInstanceOf(Date);

    await db.query("savepoint repair_fence");
    await expect(db.query(
      "update public.preschool_generation_runs set repair_started_at=null where id=$1",
      [runId],
    )).rejects.toMatchObject({ code: "P0001" });
    await db.query("rollback to repair_fence");
    expect((await db.query(
      "select has_function_privilege('authenticated','public.preschool_generation_begin_repair(uuid)','execute') allowed",
    )).rows[0].allowed).toBe(false);
    expect((await db.query(
      "select has_function_privilege('service_role','public.preschool_generation_begin_repair(uuid)','execute') allowed",
    )).rows[0].allowed).toBe(true);
  });

  it("fences late completion after expiry and owner-filters authenticated reads", async () => {
    const runId = randomUUID();
    await reserve(runId);
    await db.query("set local session_replication_role=replica");
    await db.query("update public.preschool_generation_runs set created_at=now()-interval '30 minutes 1 second',expires_at=now()-interval '1 second' where id=$1", [runId]);
    await db.query("set local session_replication_role=origin");
    await db.query("select public.preschool_generation_settle($1,'completed',$2::jsonb,null)", [runId, JSON.stringify({ title: "Quá muộn" })]);
    expect((await db.query("select status,result,error from public.preschool_generation_runs where id=$1", [runId])).rows[0]).toMatchObject({ status: "failed", result: null, error: "generation_expired" });

    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [owner]);
    expect((await db.query("select id from public.preschool_generation_runs where id=$1", [runId])).rowCount).toBe(1);
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [other]);
    expect((await db.query("select id from public.preschool_generation_runs where id=$1", [runId])).rowCount).toBe(0);
    expect((await db.query("select has_table_privilege('authenticated','public.preschool_generation_runs','insert') allowed")).rows[0].allowed).toBe(false);
    expect((await db.query("select has_table_privilege('authenticated','public.preschool_generation_runs','update') allowed")).rows[0].allowed).toBe(false);
    expect((await db.query("select has_function_privilege('authenticated','public.preschool_generation_reserve(uuid,uuid,uuid,jsonb,text)','execute') allowed")).rows[0].allowed).toBe(false);
    await db.query("reset role");
  });
});
