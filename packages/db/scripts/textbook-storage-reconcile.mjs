import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const MINIMUM_GRACE_HOURS = 24;
const MAX_CANDIDATES = 1_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function projectBindingError(detail) {
  return new Error(`textbook Storage project binding mismatch: ${detail}`);
}

export function assertTextbookStorageProjectBinding({
  databaseUrl,
  supabaseUrl,
  serviceRoleClaims,
  databaseBinding,
}) {
  let database;
  let api;
  try {
    database = new URL(databaseUrl);
    api = new URL(supabaseUrl);
  } catch {
    throw projectBindingError("invalid target URL");
  }
  if (!databaseBinding || !UUID_PATTERN.test(String(databaseBinding.bindingId ?? ""))) {
    throw projectBindingError("database binding is missing or invalid");
  }
  if (serviceRoleClaims?.role !== "service_role") {
    throw projectBindingError("JWT is not a service-role credential");
  }

  const databaseName = decodeURIComponent(database.pathname.slice(1));
  const localDatabase = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(database.hostname)
    && database.port === "54322" && databaseName === "postgres";
  const localApi = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(api.hostname)
    && api.protocol === "http:" && api.port === "54321" && (api.pathname === "/" || api.pathname === "");
  if (localDatabase || localApi || databaseBinding.projectRef === "local") {
    if (!localDatabase || !localApi || databaseBinding.projectRef !== "local") {
      throw projectBindingError("local PostgreSQL and API endpoints are not the exact 54322/54321 pair");
    }
    return {
      bindingId: databaseBinding.bindingId,
      confirmation: `local:${database.hostname}:54322/postgres|http://${api.hostname}:54321|${databaseBinding.bindingId}`,
      projectRef: "local",
    };
  }

  const apiMatch = api.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/iu);
  if (api.protocol !== "https:" || api.port || api.pathname !== "/" || !apiMatch) {
    throw projectBindingError("hosted API URL is not a canonical Supabase project origin");
  }
  const apiProjectRef = apiMatch[1];
  const databaseHostMatch = database.hostname.match(/^db\.([a-z0-9-]+)\.supabase\.co$/iu);
  if (!databaseHostMatch) {
    throw projectBindingError("hosted destructive maintenance requires the canonical direct database host");
  }
  const databaseProjectRef = databaseHostMatch[1];
  if (!databaseBinding.projectRef || databaseBinding.projectRef === "local"
    || databaseProjectRef !== databaseBinding.projectRef
    || apiProjectRef !== databaseBinding.projectRef
    || serviceRoleClaims.ref !== databaseBinding.projectRef) {
    throw projectBindingError("database, API, and service JWT project refs differ");
  }
  return {
    bindingId: databaseBinding.bindingId,
    confirmation: `${databaseBinding.projectRef}|${databaseBinding.bindingId}`,
    projectRef: databaseBinding.projectRef,
  };
}

function decodeJwtClaims(token) {
  const parts = String(token).split(".");
  if (parts.length !== 3) throw projectBindingError("service-role credential is not a JWT");
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw projectBindingError("service-role JWT payload is invalid");
  }
}

export function planTextbookOrphanCleanup(rows, { now = new Date(), graceHours = 24 } = {}) {
  if (!Number.isFinite(graceHours) || graceHours < MINIMUM_GRACE_HOURS) {
    throw new Error(`textbook orphan cleanup grace must be at least ${MINIMUM_GRACE_HOURS} hours`);
  }
  const cutoff = now.getTime() - graceHours * 60 * 60 * 1_000;
  return [...new Set(rows
    .filter((row) => typeof row.name === "string" && row.name.length > 0 && new Date(row.createdAt).getTime() < cutoff)
    .map((row) => row.name))]
    .sort()
    .slice(0, MAX_CANDIDATES);
}

export async function reconcileTextbookOrphans(database, storage, options = {}) {
  const now = options.now ?? new Date();
  const graceHours = options.graceHours ?? 24;
  const cutoff = new Date(now.getTime() - graceHours * 60 * 60 * 1_000);
  // Validate even when the query would return no rows.
  planTextbookOrphanCleanup([], { now, graceHours });
  const first = await database.query(orphanQuery(), [cutoff, MAX_CANDIDATES]);
  const candidates = planTextbookOrphanCleanup(first.rows, { now, graceHours });
  if (!options.apply || candidates.length === 0) return { candidates, deleted: [] };

  if (options.confirmBucket !== "textbooks"
    || typeof options.expectedEnvironment !== "string"
    || options.expectedEnvironment.length === 0
    || options.confirmEnvironment !== options.expectedEnvironment) {
    throw new Error("textbook orphan cleanup apply confirmation mismatch");
  }

  await database.query("begin");
  try {
    // DB writers acquire the same per-object transaction lock through 0012.
    // Holding it across the Storage API call closes the ownership TOCTOU gap.
    await database.query(
      `select pg_catalog.pg_advisory_xact_lock(
                pg_catalog.hashtextextended('textbooks:' || candidate, 0)
              )
         from unnest($1::text[]) candidate
        order by candidate`,
      [candidates],
    );
    const revalidated = await database.query(orphanQuery("and object.name = any($3::text[])"), [cutoff, MAX_CANDIDATES, candidates]);
    const exact = planTextbookOrphanCleanup(revalidated.rows, { now, graceHours });
    if (exact.length !== candidates.length || exact.some((name, index) => name !== candidates[index])) {
      throw new Error("textbook orphan cleanup ownership changed during revalidation");
    }
    const removed = await storage.remove(exact);
    if (removed.error) throw removed.error;
    await database.query("commit");
    return { candidates, deleted: exact };
  } catch (error) {
    await database.query("rollback").catch(() => undefined);
    throw error;
  }
}

function orphanQuery(extraPredicate = "") {
  return `select object.name, object.created_at as "createdAt",
                 object.metadata ->> 'mimetype' as "mimeType",
                 (object.metadata ->> 'size')::bigint as "sizeBytes"
    from storage.objects object
    left join public.textbook_storage_objects owner
      on owner.bucket_id = object.bucket_id and owner.object_name = object.name
   where object.bucket_id = 'textbooks'
     and object.created_at < $1
     and (owner.object_name is null
       or (owner.state = 'abandoned' and owner.abandoned_at < $1)
       or (owner.state = 'pending' and owner.pending_expires_at < $1))
     ${extraPredicate}
   order by object.name
   limit $2`;
}

function parseCli(argv) {
  const options = { apply: false, graceHours: 24 };
  for (const argument of argv) {
    if (argument === "--apply") options.apply = true;
    else if (argument.startsWith("--grace-hours=")) options.graceHours = Number(argument.slice("--grace-hours=".length));
    else throw new Error(`unknown textbook orphan cleanup argument: ${argument}`);
  }
  return options;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!databaseUrl || !supabaseUrl || !serviceRoleKey) throw new Error("textbook orphan cleanup requires database and Supabase service credentials");
  const cli = parseCli(process.argv.slice(2));
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const bindingResult = await client.query(
      `select binding_id as "bindingId", project_ref as "projectRef"
         from private.textbook_storage_project_binding
        where singleton = true`,
    );
    if (bindingResult.rowCount !== 1) throw projectBindingError("database binding row is not configured");
    const binding = assertTextbookStorageProjectBinding({
      databaseUrl,
      supabaseUrl,
      serviceRoleClaims: decodeJwtClaims(serviceRoleKey),
      databaseBinding: bindingResult.rows[0],
    });
    const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const result = await reconcileTextbookOrphans(client, supabase.storage.from("textbooks"), {
      ...cli,
      confirmBucket: process.env.TEXTBOOK_ORPHAN_CLEANUP_CONFIRM,
      confirmEnvironment: process.env.TEXTBOOK_ENVIRONMENT_CONFIRM,
      expectedEnvironment: binding.confirmation,
    });
    process.stdout.write(`${JSON.stringify({ ...result, apply: cli.apply, graceHours: cli.graceHours,
      projectIdentity: binding.confirmation }, null, 2)}\n`);
  } finally {
    await client.end();
  }
}
