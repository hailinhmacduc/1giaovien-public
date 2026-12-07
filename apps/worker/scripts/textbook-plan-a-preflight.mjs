import { pathToFileURL } from "node:url";
import IORedis from "ioredis";
import pg from "pg";

import {
  assertLocalPostgresTarget,
  assertLocalRedisDb15Target,
  assertLocalSupabaseTarget,
  assertResolvedLocalPostgresTarget,
  assertSupabaseDatabaseIdentity,
} from "../../../packages/db/scripts/local-target-safety.mjs";

function requiredEnvironmentValue(environment, name) {
  const value = environment[name]?.trim();
  if (!value) throw new Error(`Plan A preflight requires ${name}`);
  return value;
}

function decodeSupabaseJwtRole(key, label) {
  const parts = key.split(".");
  if (parts.length !== 3) throw new Error(`Plan A preflight ${label} must be a JWT with an authoritative role`);
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch (error) {
    throw new Error(`Plan A preflight ${label} has an invalid JWT payload`, { cause: error });
  }
  if (typeof payload?.role !== "string") {
    throw new Error(`Plan A preflight ${label} JWT must contain a role`);
  }
  return payload.role;
}

async function verifySupabaseKey(baseUrl, key, label, expectedRole) {
  const actualRole = decodeSupabaseJwtRole(key, label);
  if (actualRole !== expectedRole) {
    throw new Error(`Plan A preflight ${label} JWT role must be ${expectedRole}`);
  }
  const response = await fetch(new URL("/rest/v1/", baseUrl), {
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
    },
  });
  if (!response.ok) throw new Error(`Plan A preflight rejected the local ${label}`);
}

async function verifyPostgres(connectionString) {
  const client = new pg.Client({ connectionString });
  assertResolvedLocalPostgresTarget(client.connectionParameters);
  await client.connect();
  try {
    const identity = await client.query(
      `select current_database() as database,
              to_regnamespace('auth') is not null as "hasAuthSchema",
              to_regnamespace('storage') is not null as "hasStorageSchema",
              to_regrole('anon') is not null as "hasAnonRole",
              to_regrole('authenticated') is not null as "hasAuthenticatedRole",
              to_regrole('service_role') is not null as "hasServiceRole"`,
    );
    assertSupabaseDatabaseIdentity(identity.rows[0]);
    return identity.rows[0];
  } finally {
    await client.end();
  }
}

async function verifyEmptyRedisDb15(redisUrl) {
  const redis = new IORedis(redisUrl, {
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
  });
  try {
    await redis.connect();
    if (redis.options.db !== 15) throw new Error("Plan A preflight Redis connection did not select DB15");
    const pong = await redis.ping();
    const keys = await redis.dbsize();
    if (keys !== 0) throw new Error(`Plan A preflight Redis DB15 must be empty; found ${keys} key(s)`);
    return { pong, keys };
  } finally {
    if (redis.status !== "end") await redis.quit();
  }
}

async function scanPrefixKeys(redis, prefix) {
  let cursor = "0";
  const keys = [];
  do {
    const [nextCursor, page] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 100);
    cursor = nextCursor;
    keys.push(...page);
  } while (cursor !== "0");
  return [...new Set(keys)].sort();
}

export async function cleanupOwnedRedisPrefix(environment, prefix) {
  if (!/^textbook-plan-a-gate-[A-Za-z0-9_-]+$/u.test(prefix)) {
    throw new Error("Plan A cleanup requires a safe textbook-plan-a-gate-* prefix");
  }
  const redisUrl = requiredEnvironmentValue(environment, "REDIS_URL");
  const redisTarget = assertLocalRedisDb15Target(redisUrl);
  const redis = new IORedis(redisUrl, {
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 0,
  });
  try {
    await redis.connect();
    const keys = await scanPrefixKeys(redis, prefix);
    if (keys.length > 0) await redis.del(...keys);
    const remaining = await scanPrefixKeys(redis, prefix);
    if (remaining.length > 0) throw new Error(`Plan A Redis prefix cleanup incomplete: ${remaining.length} key(s)`);
    return { db: redisTarget.db, deletedKeys: keys.length, prefix };
  } finally {
    if (redis.status !== "end") await redis.quit();
  }
}

export async function runTextbookPlanALocalPreflight(environment = process.env) {
  const databaseUrl = requiredEnvironmentValue(environment, "DATABASE_URL");
  const supabaseUrl = requiredEnvironmentValue(environment, "NEXT_PUBLIC_SUPABASE_URL");
  const anonKey = requiredEnvironmentValue(environment, "NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const serviceRoleKey = requiredEnvironmentValue(environment, "SUPABASE_SERVICE_ROLE_KEY");
  const redisUrl = requiredEnvironmentValue(environment, "REDIS_URL");

  const postgresTarget = assertLocalPostgresTarget(databaseUrl);
  const supabaseTarget = assertLocalSupabaseTarget(supabaseUrl);
  const redisTarget = assertLocalRedisDb15Target(redisUrl);

  const postgresIdentity = await verifyPostgres(databaseUrl);
  await verifySupabaseKey(supabaseUrl, anonKey, "anon key", "anon");
  await verifySupabaseKey(supabaseUrl, serviceRoleKey, "service-role key", "service_role");
  const redis = await verifyEmptyRedisDb15(redisUrl);

  return {
    postgres: {
      database: postgresIdentity.database,
      port: postgresTarget.port,
      supabaseIdentity: true,
    },
    supabase: {
      anonKeyAccepted: true,
      port: supabaseTarget.port,
      serviceRoleKeyAccepted: true,
    },
    redis: {
      db: redisTarget.db,
      keys: redis.keys,
      pong: redis.pong,
      port: redisTarget.port,
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const evidence = process.argv.includes("--cleanup-redis-prefix")
    ? await cleanupOwnedRedisPrefix(process.env, requiredEnvironmentValue(process.env, "BULLMQ_PREFIX"))
    : await runTextbookPlanALocalPreflight();
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}
