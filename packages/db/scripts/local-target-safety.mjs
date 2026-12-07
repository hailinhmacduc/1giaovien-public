const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const TASK4_DISPOSABLE_DATABASE = /^sgk_task4_review_[a-z0-9_]+$/u;
const ISOLATED_SUPABASE_PROJECT = /^sgk-task[0-9]+-isolated(?:-[a-z0-9-]+)?$/u;

function parseUrl(value, label) {
  try {
    return new URL(value);
  } catch (error) {
    throw new Error(`${label} must be a valid URL`, { cause: error });
  }
}

function requireLoopback(url, label) {
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`${label} must use a local loopback host`);
  }
}

function rejectAmbiguousUrlComponents(url, label) {
  if (url.search) throw new Error(`${label} must not contain query parameters`);
  if (url.hash) throw new Error(`${label} must not contain a fragment`);
}

export function assertLocalPostgresTarget(value, options = {}) {
  const url = parseUrl(value, "Plan A local PostgreSQL");
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error("Plan A local PostgreSQL must use postgresql:// or postgres://");
  }
  rejectAmbiguousUrlComponents(url, "Plan A local PostgreSQL");
  requireLoopback(url, "Plan A local PostgreSQL");
  const expectedPort = options.expectedLocalPort === undefined ? 54322 : Number(options.expectedLocalPort);
  if (expectedPort !== 54322) {
    if (!Number.isInteger(expectedPort) || expectedPort < 1024 || expectedPort > 65535
      || expectedPort === 5432 || !ISOLATED_SUPABASE_PROJECT.test(options.isolatedProjectId ?? "")) {
      throw new Error("Plan A non-default port requires an exact isolated Supabase project identity");
    }
  }
  if (url.port !== String(expectedPort)) {
    throw new Error(`Plan A local PostgreSQL must use port ${expectedPort}`);
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  if (options.allowedDatabase !== undefined && !TASK4_DISPOSABLE_DATABASE.test(options.allowedDatabase)) {
    throw new Error("Plan A local PostgreSQL allowed database must use the safe Task 4 disposable prefix");
  }
  if (database !== "postgres" && database !== options.allowedDatabase) {
    throw new Error("Plan A local PostgreSQL database must be postgres");
  }
  return { hostname: url.hostname, port: url.port, database };
}

export function assertResolvedLocalPostgresTarget(parameters) {
  const host = String(parameters?.host ?? "");
  const port = Number(parameters?.port);
  const database = String(parameters?.database ?? "");
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error("Plan A resolved PostgreSQL target must use a loopback host");
  }
  if (port !== 54322) throw new Error("Plan A resolved PostgreSQL target must use port 54322");
  if (database !== "postgres") throw new Error("Plan A resolved PostgreSQL database must be postgres");
  return { host, port, database };
}

export function assertLocalSupabaseTarget(value) {
  const url = parseUrl(value, "Plan A local Supabase");
  if (url.protocol !== "http:") throw new Error("Plan A local Supabase must use the local HTTP API");
  rejectAmbiguousUrlComponents(url, "Plan A local Supabase");
  requireLoopback(url, "Plan A local Supabase");
  if (url.port !== "54321") throw new Error("Plan A local Supabase must use port 54321");
  if (url.pathname !== "/" && url.pathname !== "") throw new Error("Plan A local Supabase URL must not contain a path");
  return { hostname: url.hostname, port: url.port };
}

export function assertLocalRedisDb15Target(value) {
  const url = parseUrl(value, "Plan A local Redis");
  if (url.protocol !== "redis:") throw new Error("Plan A local Redis must use redis://");
  rejectAmbiguousUrlComponents(url, "Plan A local Redis");
  requireLoopback(url, "Plan A local Redis");
  if (url.port !== "6379") throw new Error("Plan A local Redis must use port 6379");
  if (url.pathname !== "/15") throw new Error("Plan A local Redis must select DB15 explicitly");
  return { hostname: url.hostname, port: url.port, db: 15 };
}

export function assertSupabaseDatabaseIdentity(identity) {
  if (
    identity.database !== "postgres" ||
    identity.hasAuthSchema !== true ||
    identity.hasStorageSchema !== true ||
    identity.hasAnonRole !== true ||
    identity.hasAuthenticatedRole !== true ||
    identity.hasServiceRole !== true
  ) {
    throw new Error("Target is not the expected local Supabase database");
  }
  return identity;
}
