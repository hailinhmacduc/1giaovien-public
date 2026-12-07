import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import pg from "pg";
import { afterEach, describe, expect, it } from "vitest";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const testUrl = process.env.TEXTBOOK_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!testUrl) throw new Error("TEXTBOOK_TEST_DATABASE_URL or DATABASE_URL is required for Admin role tests");

const createdUserIds: string[] = [];

async function withClient<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: testUrl });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function primaryAdminId(): Promise<string> {
  const result = await withClient((client) => client.query<{ user_id: string }>(
    "select user_id from private.platform_root_admin where singleton",
  ));
  const id = result.rows[0]?.user_id;
  if (!id) throw new Error("primary_admin_fixture_missing");
  return id;
}

async function createUsers(count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  await withClient(async (client) => {
    for (const id of ids) await client.query("insert into auth.users (id) values ($1)", [id]);
  });
  createdUserIds.push(...ids);
  return ids;
}

afterEach(async () => {
  const ids = createdUserIds.splice(0);
  if (ids.length === 0) return;
  await withClient(async (client) => {
    await client.query("delete from public.platform_user_roles where user_id = any($1::uuid[])", [ids]);
    await client.query("delete from auth.users where id = any($1::uuid[])", [ids]);
  });
});

describe("primary Admin account role boundary", () => {
  it("lets only the primary administrator assign reviewer or teacher", async () => {
    const rootId = await primaryAdminId();
    const [targetId, reviewerId] = await createUsers(2);
    await withClient(async (client) => {
      await client.query(
        "insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer')",
        [reviewerId],
      );

      await expect(client.query(
        "select public.admin_set_account_role($1, $2, 'content_reviewer')",
        [rootId, targetId],
      )).resolves.toBeTruthy();
      await expect(client.query(
        "select public.admin_set_account_role($1, $2, 'teacher')",
        [rootId, targetId],
      )).resolves.toBeTruthy();
      await expect(client.query(
        "select public.admin_set_account_role($1, $2, 'content_reviewer')",
        [reviewerId, targetId],
      )).rejects.toThrow(/admin_role_actor_forbidden/u);

      const roles = await client.query("select role from public.platform_user_roles where user_id = $1", [targetId]);
      expect(roles.rows).toEqual([]);
    });
  });

  it("rejects every attempt to create another administrator or alter the primary role", async () => {
    const rootId = await primaryAdminId();
    const [targetId] = await createUsers(1);
    await withClient(async (client) => {
      await expect(client.query(
        "insert into public.platform_user_roles (user_id, role) values ($1, 'content_admin')",
        [targetId],
      )).rejects.toThrow(/non_primary_admin_role_forbidden/u);
      await expect(client.query(
        "select public.admin_set_account_role($1, $1, 'teacher')",
        [rootId],
      )).rejects.toThrow(/admin_primary_admin_protected/u);
      await expect(client.query(
        "delete from public.platform_user_roles where user_id = $1 and role = 'content_admin'",
        [rootId],
      )).rejects.toThrow(/primary_admin_role_protected/u);
      await expect(client.query(
        "select public.admin_set_account_role($1, $2, 'content_admin')",
        [rootId, targetId],
      )).rejects.toThrow(/admin_role_invalid_input/u);
    });
  });

  it("allows mutation leases only for the primary administrator and protects its Auth identity", async () => {
    const rootId = await primaryAdminId();
    const [targetId, reviewerId] = await createUsers(2);
    await withClient(async (client) => {
      await client.query(
        "insert into public.platform_user_roles (user_id, role) values ($1, 'content_reviewer')",
        [reviewerId],
      );
      await expect(client.query(
        "select public.admin_begin_account_mutation($1)",
        [reviewerId],
      )).rejects.toThrow(/admin_role_actor_forbidden/u);
      await expect(client.query(
        "select public.admin_begin_account_deletion($1, $1)",
        [rootId],
      )).rejects.toThrow(/admin_account_self_delete/u);
      await expect(client.query(
        "update auth.users set email = 'moved-root@example.test' where id = $1",
        [rootId],
      )).rejects.toThrow(/primary_admin_identity_protected/u);

      const deletion = await client.query<{ token: string }>(
        "select public.admin_begin_account_deletion($1, $2) as token",
        [rootId, targetId],
      );
      await expect(client.query(
        "select public.admin_finish_account_mutation($1, $2) as finished",
        [rootId, deletion.rows[0]!.token],
      )).resolves.toMatchObject({ rows: [{ finished: true }] });
      await expect(client.query("delete from auth.users where id = $1", [rootId])).rejects.toThrow();
    });
  });

  it("reports the cookie-bound primary administrator without exposing platform mutations", async () => {
    const rootId = await primaryAdminId();
    const [teacherId] = await createUsers(1);
    await withClient(async (client) => {
      await client.query("select set_config('request.jwt.claim.sub', $1, false)", [rootId]);
      const root = await client.query<{ allowed: boolean }>("select public.is_primary_admin() as allowed");
      await client.query("select set_config('request.jwt.claim.sub', $1, false)", [teacherId]);
      const teacher = await client.query<{ allowed: boolean }>("select public.is_primary_admin() as allowed");

      expect(root.rows).toEqual([{ allowed: true }]);
      expect(teacher.rows).toEqual([{ allowed: false }]);
    });
  });

  it("keeps mutation RPCs server-only while authenticated users may ask only whether they are primary", async () => {
    const privileges = await withClient((client) => client.query(`
      select
        has_function_privilege('anon', 'public.admin_set_account_role(uuid, uuid, text)', 'execute') as role_anon,
        has_function_privilege('authenticated', 'public.admin_set_account_role(uuid, uuid, text)', 'execute') as role_authenticated,
        has_function_privilege('service_role', 'public.admin_set_account_role(uuid, uuid, text)', 'execute') as role_service,
        has_function_privilege('anon', 'public.admin_begin_account_mutation(uuid)', 'execute') as lease_anon,
        has_function_privilege('authenticated', 'public.admin_begin_account_mutation(uuid)', 'execute') as lease_authenticated,
        has_function_privilege('service_role', 'public.admin_begin_account_mutation(uuid)', 'execute') as lease_service,
        has_function_privilege('anon', 'public.admin_begin_account_deletion(uuid, uuid)', 'execute') as delete_anon,
        has_function_privilege('authenticated', 'public.admin_begin_account_deletion(uuid, uuid)', 'execute') as delete_authenticated,
        has_function_privilege('service_role', 'public.admin_begin_account_deletion(uuid, uuid)', 'execute') as delete_service,
        has_function_privilege('anon', 'public.is_primary_admin()', 'execute') as primary_anon,
        has_function_privilege('authenticated', 'public.is_primary_admin()', 'execute') as primary_authenticated
    `));

    expect(privileges.rows[0]).toEqual({
      role_anon: false,
      role_authenticated: false,
      role_service: true,
      lease_anon: false,
      lease_authenticated: false,
      lease_service: true,
      delete_anon: false,
      delete_authenticated: false,
      delete_service: true,
      primary_anon: false,
      primary_authenticated: true,
    });
  });
});
