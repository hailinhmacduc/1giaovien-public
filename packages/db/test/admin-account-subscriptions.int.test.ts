import { config } from "dotenv";
import { existsSync } from "node:fs";

const localEnvPath = [
  new URL("../../../.env", import.meta.url).pathname,
  new URL("../../../../../.env", import.meta.url).pathname,
].find(existsSync);
if (localEnvPath) config({ path: localEnvPath });

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
const { admin, makeTeacher } = await import("./helpers.js");

const databaseUrl = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = new pg.Pool({ connectionString: databaseUrl });
const organizationIds: string[] = [];
const userIds: string[] = [];

async function createTeacher(label: string) {
  const teacher = await makeTeacher(`account_subscription_${label}_${Date.now()}_${crypto.randomUUID()}@t.test`);
  organizationIds.push(teacher.orgId);
  userIds.push(teacher.userId);
  return teacher;
}

afterAll(async () => {
  if (organizationIds.length > 0) {
    const { error } = await admin.from("organizations").delete().in("id", organizationIds);
    if (error) throw error;
  }
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
  await sql.end();
});

describe("admin account subscriptions", () => {
  it("creates the constrained, RLS-protected service-role entitlement relation", async () => {
    const relation = await sql.query<{ relation: string | null }>(
      "select to_regclass('public.account_subscriptions')::text as relation",
    );
    expect(relation.rows).toEqual([{ relation: "account_subscriptions" }]);

    const constraints = await sql.query<{ name: string; kind: string; definition: string }>(
      `select conname as name, contype as kind, pg_get_constraintdef(oid) as definition
         from pg_constraint
        where conrelid = 'public.account_subscriptions'::regclass
        order by conname`,
    );
    expect(constraints.rows).toEqual(expect.arrayContaining([
      { name: "account_subscriptions_pkey", kind: "p", definition: "PRIMARY KEY (user_id)" },
      {
        name: "account_subscriptions_user_id_fkey",
        kind: "f",
        definition: "FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE",
      },
      {
        name: "account_subscriptions_updated_by_fkey",
        kind: "f",
        definition: "FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL",
      },
      {
        name: "account_subscriptions_plan_check",
        kind: "c",
        definition: expect.stringContaining("'free'::text"),
      },
      {
        name: "account_subscriptions_status_check",
        kind: "c",
        definition: expect.stringContaining("'active'::text"),
      },
    ]));
    const constraintByName = new Map(constraints.rows.map((constraint) => [constraint.name, constraint.definition]));
    expect(constraintByName.get("account_subscriptions_plan_check")).toContain("ARRAY['free'::text, 'lite'::text, 'medium'::text, 'pro'::text, 'max'::text]");
    expect(constraintByName.get("account_subscriptions_status_check")).toContain("ARRAY['active'::text, 'paused'::text, 'expired'::text]");

    const tableSecurity = await sql.query<{
      rlsEnabled: boolean;
      insertServiceRole: boolean;
      insertAuthenticated: boolean;
      updateAuthenticated: boolean;
      insertAnon: boolean;
      updateAnon: boolean;
      triggerName: string | null;
    }>(
      `select table_meta.relrowsecurity as "rlsEnabled",
              has_table_privilege('service_role', 'public.account_subscriptions', 'INSERT') as "insertServiceRole",
              has_table_privilege('authenticated', 'public.account_subscriptions', 'INSERT') as "insertAuthenticated",
              has_table_privilege('authenticated', 'public.account_subscriptions', 'UPDATE') as "updateAuthenticated",
              has_table_privilege('anon', 'public.account_subscriptions', 'INSERT') as "insertAnon",
              has_table_privilege('anon', 'public.account_subscriptions', 'UPDATE') as "updateAnon",
              trigger_meta.tgname as "triggerName"
         from pg_class table_meta
         join pg_namespace table_namespace on table_namespace.oid = table_meta.relnamespace
         left join pg_trigger trigger_meta
           on trigger_meta.tgrelid = table_meta.oid
          and not trigger_meta.tgisinternal
        where table_namespace.nspname = 'public'
          and table_meta.relname = 'account_subscriptions'`,
    );
    expect(tableSecurity.rows).toEqual([{
      rlsEnabled: true,
      insertServiceRole: true,
      insertAuthenticated: false,
      updateAuthenticated: false,
      insertAnon: false,
      updateAnon: false,
      triggerName: "t_account_subscriptions_updated",
    }]);
  });

  it("rejects invalid plans and statuses while maintaining the update timestamp", async () => {
    const teacher = await createTeacher("constraints");
    const invalidPlan = await admin.from("account_subscriptions").insert({
      user_id: teacher.userId,
      plan: "enterprise",
      status: "active",
      updated_by: teacher.userId,
    });
    expect(invalidPlan.error).toMatchObject({ code: "23514" });

    const invalidStatus = await admin.from("account_subscriptions").insert({
      user_id: teacher.userId,
      plan: "free",
      status: "trial",
      updated_by: teacher.userId,
    });
    expect(invalidStatus.error).toMatchObject({ code: "23514" });

    const inserted = await admin.from("account_subscriptions").insert({
      user_id: teacher.userId,
      plan: "free",
      status: "active",
      updated_by: teacher.userId,
    }).select("user_id, plan, status, updated_at").single();
    expect(inserted.error).toBeNull();
    expect(inserted.data).toMatchObject({ user_id: teacher.userId, plan: "free", status: "active" });

    await sql.query("select pg_sleep(0.01)");
    const updated = await admin.from("account_subscriptions")
      .update({ plan: "lite", updated_by: teacher.userId })
      .eq("user_id", teacher.userId)
      .select("plan, updated_at")
      .single();
    expect(updated.error).toBeNull();
    expect(updated.data?.plan).toBe("lite");
    expect(Date.parse(updated.data!.updated_at)).toBeGreaterThan(Date.parse(inserted.data!.updated_at));
  });

  it("prevents an authenticated user from inserting or updating their own entitlement", async () => {
    const teacher = await createTeacher("direct-write");
    const directInsert = await teacher.client.from("account_subscriptions").insert({
      user_id: teacher.userId,
      plan: "pro",
      status: "active",
      updated_by: teacher.userId,
    });
    expect(directInsert.error).not.toBeNull();

    const seeded = await admin.from("account_subscriptions").insert({
      user_id: teacher.userId,
      plan: "free",
      status: "active",
      updated_by: teacher.userId,
    });
    expect(seeded.error).toBeNull();

    const directUpdate = await teacher.client
      .from("account_subscriptions")
      .update({ plan: "pro" })
      .eq("user_id", teacher.userId)
      .select("plan");
    expect(directUpdate.error).not.toBeNull();

    const persisted = await admin.from("account_subscriptions").select("plan").eq("user_id", teacher.userId).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data?.plan).toBe("free");
  });
});
