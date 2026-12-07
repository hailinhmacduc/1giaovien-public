import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import pg from "pg";

const MIGRATION_LOCK_SQL = "select pg_try_advisory_lock(hashtext('1giaovien'), hashtext('schema-migrations')) as acquired";
const MIGRATION_UNLOCK_SQL = "select pg_advisory_unlock(hashtext('1giaovien'), hashtext('schema-migrations'))";
const ALLOWED_BASELINES = new Set([
  "0003_save_working_content.sql",
  "0004_library_derivatives.sql",
]);

function checksum(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function loadMigrations(migrationsDirectory) {
  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => /^\d{4}_[a-z0-9_]+\.sql$/u.test(filename))
    .sort();
  if (filenames.length === 0) throw new Error("No application migrations found");
  const migrations = [];
  for (const filename of filenames) {
    const sql = await readFile(join(migrationsDirectory, filename), "utf8");
    migrations.push({ filename, sql, checksum: checksum(sql) });
  }
  return migrations;
}

function createClient(connectionString) {
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  return new pg.Client({
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: false },
  });
}

async function ensureLedger(client) {
  await client.query(`
    create schema if not exists app_migrations;
    revoke all on schema app_migrations from public, anon, authenticated, service_role;
    create table if not exists app_migrations.schema_migrations (
      filename text primary key,
      checksum text not null check (checksum ~ '^[a-f0-9]{64}$'),
      applied_at timestamptz not null default now()
    );
    revoke all on app_migrations.schema_migrations from public, anon, authenticated, service_role;
  `);
}

async function ledgerExists(client) {
  const result = await client.query(
    "select to_regclass('app_migrations.schema_migrations') is not null as present",
  );
  return result.rows[0]?.present === true;
}

async function publicHasApplicationObjects(client) {
  const result = await client.query(`
    select exists (
      select 1 from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p','v','m','f')
    ) as present
  `);
  return result.rows[0]?.present === true;
}

async function requireObject(client, expression, filename) {
  const result = await client.query(`select (${expression}) as present`);
  if (result.rows[0]?.present !== true) {
    throw new Error(`Cannot baseline ${filename}: required schema fingerprint is missing`);
  }
}

async function verifyLegacyBaseline(client, migrations, baselineThrough) {
  const selected = selectLegacyBaseline(migrations, baselineThrough);

  const checks = {
    "0001_core.sql": `to_regclass('public.education_levels') is not null
      and to_regclass('public.lesson_plans') is not null
      and to_regclass('public.generation_runs') is not null
      and to_regprocedure('public.set_updated_at()') is not null`,
    "0002_rls.sql": `coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.lesson_plans')), false)
      and to_regprocedure('public.is_org_member(uuid)') is not null
      and exists (select 1 from pg_policy where polrelid = to_regclass('public.lesson_plans') and polname = 'lp_read')`,
    "0003_save_working_content.sql": `to_regprocedure('public.save_working_content(uuid,integer,jsonb)') is not null`,
    "0004_library_derivatives.sql": `to_regclass('public.lesson_templates') is not null
      and to_regclass('public.source_documents') is not null
      and to_regclass('public.derivative_outputs') is not null`,
  };
  for (const migration of selected) {
    const expression = checks[migration.filename];
    if (!expression) throw new Error(`No verified baseline fingerprint for ${migration.filename}`);
    await requireObject(client, expression, migration.filename);
  }
  const aheadFingerprint = baselineThrough === "0003_save_working_content.sql"
    ? `to_regclass('public.lesson_templates') is null
       and to_regclass('public.source_documents') is null`
    : `to_regclass('public.textbook_series') is null`;
  const ahead = await client.query(`select not (${aheadFingerprint}) as present`);
  if (ahead.rows[0]?.present === true) {
    throw new Error(`Existing schema is ahead of requested baseline ${baselineThrough}`);
  }
  return selected;
}

function selectLegacyBaseline(migrations, baselineThrough) {
  if (!ALLOWED_BASELINES.has(baselineThrough)) {
    throw new Error(`Unknown or disallowed --baseline-through migration: ${baselineThrough}`);
  }
  const index = migrations.findIndex((migration) => migration.filename === baselineThrough);
  if (index < 0) throw new Error(`Unknown --baseline-through migration: ${baselineThrough}`);
  return migrations.slice(0, index + 1);
}

async function verifyLedger(client, migrations) {
  const result = await client.query(
    "select filename, checksum from app_migrations.schema_migrations order by filename",
  );
  if (result.rows.length > migrations.length) {
    throw new Error("Applied migration ledger is not a contiguous prefix of local migrations");
  }
  for (const [index, row] of result.rows.entries()) {
    const migration = migrations[index];
    if (!migration || migration.filename !== row.filename) {
      throw new Error(`Applied migration ledger is not a contiguous prefix at ${row.filename}`);
    }
    if (migration.checksum !== row.checksum) {
      throw new Error(`Applied migration checksum mismatch: ${row.filename}`);
    }
  }
  return result.rows;
}

export async function applyPendingMigrations({
  connectionString,
  migrationsDirectory,
  baselineThrough,
  includeSeed = false,
  seedPath,
}) {
  if (!connectionString) throw new Error("DATABASE_URL required");
  if (!migrationsDirectory) throw new Error("migrationsDirectory required");
  if (includeSeed && !seedPath) throw new Error("seedPath required when includeSeed is true");

  const migrations = await loadMigrations(migrationsDirectory);
  const client = createClient(connectionString);
  await client.connect();
  const applied = [];
  const baselined = [];
  let seeded = false;
  let lockHeld = false;
  try {
    const lock = await client.query(MIGRATION_LOCK_SQL);
    if (lock.rows[0]?.acquired !== true) {
      throw new Error("Another migration runner already holds the advisory lock");
    }
    lockHeld = true;
    const hasLedger = await ledgerExists(client);
    let ledger = hasLedger ? await verifyLedger(client, migrations) : [];
    const populated = await publicHasApplicationObjects(client);
    if (ledger.length === 0 && populated) {
      if (!baselineThrough) {
        throw new Error("Existing schema has no migration ledger; rerun with an explicit verified --baseline-through");
      }
      const legacy = await verifyLegacyBaseline(client, migrations, baselineThrough);
      await ensureLedger(client);
      await client.query("begin");
      try {
        for (const migration of legacy) {
          await client.query(
            "insert into app_migrations.schema_migrations (filename, checksum) values ($1, $2)",
            [migration.filename, migration.checksum],
          );
          baselined.push(migration.filename);
        }
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      ledger = await verifyLedger(client, migrations);
    } else if (ledger.length === 0) {
      if (baselineThrough) {
        selectLegacyBaseline(migrations, baselineThrough);
        throw new Error("--baseline-through requires a populated legacy schema");
      }
      await ensureLedger(client);
      ledger = await verifyLedger(client, migrations);
    } else {
      await ensureLedger(client);
      if (baselineThrough) {
        const legacy = selectLegacyBaseline(migrations, baselineThrough);
        if (ledger.length < legacy.length) {
          await verifyLegacyBaseline(client, migrations, baselineThrough);
          const missing = legacy.slice(ledger.length);
          await client.query("begin");
          try {
            for (const migration of missing) {
              await client.query(
                "insert into app_migrations.schema_migrations (filename, checksum) values ($1, $2)",
                [migration.filename, migration.checksum],
              );
              baselined.push(migration.filename);
            }
            await client.query("commit");
          } catch (error) {
            await client.query("rollback");
            throw error;
          }
          ledger = await verifyLedger(client, migrations);
        }
      }
    }

    for (const migration of migrations.slice(ledger.length)) {
      await client.query("begin");
      try {
        await client.query("set local lock_timeout = '10s'");
        await client.query(migration.sql);
        await client.query(
          "insert into app_migrations.schema_migrations (filename, checksum) values ($1, $2)",
          [migration.filename, migration.checksum],
        );
        await client.query("commit");
        applied.push(migration.filename);
      } catch (error) {
        await client.query("rollback");
        throw new Error(`Migration failed: ${migration.filename}`, { cause: error });
      }
    }

    if (includeSeed) {
      const seedSql = await readFile(seedPath, "utf8");
      await client.query("begin");
      try {
        await client.query(seedSql);
        await client.query("commit");
        seeded = true;
      } catch (error) {
        await client.query("rollback");
        throw new Error(`Seed failed: ${basename(seedPath)}`, { cause: error });
      }
    }
    return { applied, baselined, seeded };
  } finally {
    if (lockHeld) await client.query(MIGRATION_UNLOCK_SQL).catch(() => undefined);
    await client.end();
  }
}
