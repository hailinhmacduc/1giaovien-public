import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const stagingTables = [
  "textbook_ai_preparation_runs",
  "textbook_ai_prepared_chunks",
  "textbook_ai_preparation_jobs",
] as const;

function connectionString(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("DATABASE_URL is required for AI preparation repository integration tests");
  return value;
}

describe("textbook AI preparation repository access", () => {
  let client: pg.Client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: connectionString() });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it("keeps all staging tables RLS-enabled and browser-inaccessible while granting the worker matrix", async () => {
    const result = await client.query<{
      roleName: string;
      tableName: string;
      rls: boolean;
      forceRls: boolean;
      canSelect: boolean;
      canInsert: boolean;
      canUpdate: boolean;
      canDelete: boolean;
    }>(`select role_name as "roleName", relation.relname as "tableName", relation.relrowsecurity as rls,
               relation.relforcerowsecurity as "forceRls",
               has_table_privilege(role_name, format('public.%I', relation.relname), 'select') as "canSelect",
               has_table_privilege(role_name, format('public.%I', relation.relname), 'insert') as "canInsert",
               has_table_privilege(role_name, format('public.%I', relation.relname), 'update') as "canUpdate",
               has_table_privilege(role_name, format('public.%I', relation.relname), 'delete') as "canDelete"
          from unnest(array['anon','authenticated','service_role']) role_name
          cross join pg_class relation
          join pg_namespace namespace on namespace.oid = relation.relnamespace
         where namespace.nspname = 'public'
           and relation.relname = any($1::text[])
         order by role_name, relation.relname`, [stagingTables]);

    expect(result.rows).toHaveLength(9);
    for (const row of result.rows) {
      expect(row.rls).toBe(true);
      expect(row.forceRls).toBe(true);
      const allowed = row.roleName === "service_role";
      expect(row).toMatchObject({
        canSelect: allowed,
        canInsert: allowed,
        canUpdate: allowed,
        canDelete: allowed,
      });
    }
  });

  it("exposes the private fingerprint function only to the server worker role", async () => {
    const result = await client.query<{
      roleName: string;
      canUsePrivate: boolean;
      canExecute: boolean;
      canMatchCompatibleFingerprint: boolean;
      canExecuteLegacyFingerprint: boolean;
    }>(
      `select role_name as "roleName",
              has_schema_privilege(role_name, 'private', 'usage') as "canUsePrivate",
              has_function_privilege(
                role_name,
                'private.textbook_ai_preparation_source_fingerprint(uuid,uuid)',
                'execute'
              ) as "canExecute",
              has_function_privilege(
                role_name,
                'private.textbook_ai_preparation_source_fingerprint_matches(uuid,uuid,text,text)',
                'execute'
              ) as "canMatchCompatibleFingerprint",
              has_function_privilege(
                role_name,
                'private.textbook_ai_preparation_legacy_source_fingerprint(uuid,uuid)',
                'execute'
              ) as "canExecuteLegacyFingerprint"
         from unnest(array['anon','authenticated','service_role']) role_name
        order by role_name`,
    );

    expect(result.rows).toEqual([
      { roleName: "anon", canUsePrivate: false, canExecute: false,
        canMatchCompatibleFingerprint: false, canExecuteLegacyFingerprint: false },
      // `authenticated` needs schema USAGE for unrelated private RLS helpers,
      // but receives no EXECUTE on this worker-only fingerprint function.
      { roleName: "authenticated", canUsePrivate: true, canExecute: false,
        canMatchCompatibleFingerprint: false, canExecuteLegacyFingerprint: false },
      { roleName: "service_role", canUsePrivate: true, canExecute: true,
        canMatchCompatibleFingerprint: true, canExecuteLegacyFingerprint: false },
    ]);
  });

  it("enforces the catalog matrix for real role-scoped reads", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const table of stagingTables) {
        await client.query("begin");
        try {
          await client.query(`set local role ${role}`);
          await client.query(`select count(*) from public.${table}`);
          expect.fail(`${role} unexpectedly read ${table}`);
        } catch (error) {
          expect(error).toMatchObject({ code: "42501" });
        } finally {
          await client.query("rollback");
        }
      }
    }

    await client.query("begin");
    try {
      await client.query("set local role service_role");
      for (const table of stagingTables) {
        await expect(client.query(`select count(*) from public.${table}`)).resolves.toMatchObject({ rowCount: 1 });
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });

  it("rejects real browser-role inserts, updates, and deletes", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const table of stagingTables) {
        for (const statement of [
          `insert into public.${table} default values`,
          `update public.${table} set id = id where false`,
          `delete from public.${table} where false`,
        ]) {
          await client.query("begin");
          try {
            await client.query(`set local role ${role}`);
            await client.query(statement);
            expect.fail(`${role} unexpectedly mutated ${table}`);
          } catch (error) {
            expect(error).toMatchObject({ code: "42501" });
          } finally {
            await client.query("rollback");
          }
        }
      }
    }
  });

  it("retains expand-phase worker grants while exposing revision-fenced chunk writers", async () => {
    const directAcl = await client.query<{ canMutate: boolean }>(
      `select has_table_privilege(
                'service_role',
                'public.textbook_ai_prepared_chunks',
                'insert,update,delete'
              ) as "canMutate"`,
    );
    expect(directAcl.rows[0]).toEqual({ canMutate: true });

    await client.query("begin");
    try {
      await client.query("set local role service_role");
      await expect(client.query("insert into textbook_ai_prepared_chunks default values"))
        .rejects.toMatchObject({ message: "textbook_ai_prepared_chunk_run_invalid" });
      await client.query("rollback");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
    const acl = await client.query<{ clear: boolean; insert: boolean }>(
      `select has_function_privilege(
                'service_role',
                'private.clear_textbook_ai_prepared_chunks(uuid,uuid,bigint,uuid)', 'execute'
              ) as clear,
              has_function_privilege(
                'service_role',
                'private.insert_textbook_ai_prepared_chunks(uuid,uuid,bigint,uuid,jsonb)', 'execute'
              ) as insert`,
    );
    expect(acl.rows[0]).toEqual({ clear: true, insert: true });
  });
});
