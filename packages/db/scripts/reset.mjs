import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";
import {
  assertLocalPostgresTarget,
  assertResolvedLocalPostgresTarget,
  assertSupabaseDatabaseIdentity,
} from "./local-target-safety.mjs";
import { applyPendingMigrations } from "./migration-runner.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const withSeed = !process.argv.includes("--no-seed");

assertLocalPostgresTarget(url);

const migrationsDir = join(__dirname, "..", "migrations");
const client = new pg.Client({ connectionString: url });
assertResolvedLocalPostgresTarget(client.connectionParameters);
await client.connect();

const identity = await client.query(
  `select current_database() as database,
          to_regnamespace('auth') is not null as "hasAuthSchema",
          to_regnamespace('storage') is not null as "hasStorageSchema",
          to_regrole('anon') is not null as "hasAnonRole",
          to_regrole('authenticated') is not null as "hasAuthenticatedRole",
          to_regrole('service_role') is not null as "hasServiceRole"`,
);
assertSupabaseDatabaseIdentity(identity.rows[0]);

// True reset: drop and recreate the public schema so migrations can be
// re-applied from scratch on a non-fresh DB (they are not all idempotent).
// This does not touch Supabase's `auth` schema/users.
process.stdout.write("dropping schema public...\n");
await client.query("drop table if exists private.textbook_storage_project_binding;");
await client.query("drop trigger if exists auth_users_primary_admin_identity_guard on auth.users;");
await client.query("drop table if exists private.platform_root_admin;");
await client.query("drop schema public cascade; create schema public;");
await client.query("drop schema if exists app_migrations cascade;");
await client.query(
  "grant all on schema public to postgres, anon, authenticated, service_role;"
);
await client.query(
  "grant usage on schema public to postgres, anon, authenticated, service_role;"
);
// `drop schema ... cascade` also drops the `ALTER DEFAULT PRIVILEGES` entries
// Supabase's bootstrap set up for `public` (they're namespace-scoped and get
// cascade-dropped with the schema). Reissue them *before* migrations run so
// every table/sequence/function the migrations create is automatically
// grantable to anon/authenticated/service_role, matching a fresh Supabase DB.
await client.query(
  "alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role;"
);
await client.query(
  "alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role;"
);
await client.query(
  "alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role;"
);
await client.query(
  "alter default privileges in schema public grant all on routines to postgres, anon, authenticated, service_role;"
);

await client.end();
const result = await applyPendingMigrations({
  connectionString: url,
  migrationsDirectory: migrationsDir,
  includeSeed: withSeed,
  seedPath: join(__dirname, "..", "seed.sql"),
});
const bindingClient = new pg.Client({ connectionString: url });
assertResolvedLocalPostgresTarget(bindingClient.connectionParameters);
await bindingClient.connect();
try {
  await bindingClient.query(
    `update private.textbook_storage_project_binding
        set project_ref = 'local', configured_at = now()
      where singleton = true`,
  );
} finally {
  await bindingClient.end();
}
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
process.stdout.write("db reset done\n");
