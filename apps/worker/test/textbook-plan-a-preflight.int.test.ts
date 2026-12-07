import { config } from "dotenv";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createRedisConnection } from "@soanday/domain";

config({ path: new URL("../../../.env", import.meta.url).pathname });

// @ts-ignore The executable preflight is plain ESM so Node can run it directly.
import { cleanupOwnedRedisPrefix, runTextbookPlanALocalPreflight } from "../scripts/textbook-plan-a-preflight.mjs";

const redisUrl = "redis://127.0.0.1:6379/15";
const foreignKey = `textbook-plan-a-preflight-foreign:${crypto.randomUUID()}`;
const ownedPrefix = `textbook-plan-a-gate-${crypto.randomUUID()}`;

beforeEach(async () => {
  const suiteOwnedPrefix = process.env.BULLMQ_PREFIX;
  if (suiteOwnedPrefix) {
    await cleanupOwnedRedisPrefix({ ...process.env, REDIS_URL: redisUrl }, suiteOwnedPrefix);
  }
  const redis = createRedisConnection(redisUrl);
  try {
    expect(await redis.dbsize()).toBe(0);
  } finally {
    await redis.quit();
  }
});

afterEach(async () => {
  const redis = createRedisConnection(redisUrl);
  try {
    await redis.del(foreignKey);
    const ownedKeys = await redis.keys(`${ownedPrefix}:*`);
    if (ownedKeys.length > 0) await redis.del(...ownedKeys);
  } finally {
    await redis.quit();
  }
});

describe("Textbook Plan A local preflight", () => {
  it("ties PostgreSQL, Supabase HTTP/keys, and empty Redis DB15 to the local stack", async () => {
    await expect(runTextbookPlanALocalPreflight({
      ...process.env,
      REDIS_URL: redisUrl,
    })).resolves.toEqual({
      postgres: { database: "postgres", port: "54322", supabaseIdentity: true },
      redis: { db: 15, keys: 0, pong: "PONG", port: "6379" },
      supabase: { anonKeyAccepted: true, port: "54321", serviceRoleKeyAccepted: true },
    });
  });

  it("rejects accepted local keys when their authoritative JWT roles are swapped", async () => {
    await expect(runTextbookPlanALocalPreflight({
      ...process.env,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_SERVICE_ROLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      REDIS_URL: redisUrl,
    })).rejects.toThrow(/anon.*role|service-role.*role/iu);
  });

  it("aborts without deleting a pre-existing DB15 key", async () => {
    const redis = createRedisConnection(redisUrl);
    try {
      await redis.set(foreignKey, "owned-by-another-run");
    } finally {
      await redis.quit();
    }

    await expect(runTextbookPlanALocalPreflight({
      ...process.env,
      REDIS_URL: redisUrl,
    })).rejects.toThrow(/DB15 must be empty/iu);

    const verification = createRedisConnection(redisUrl);
    try {
      await expect(verification.get(foreignKey)).resolves.toBe("owned-by-another-run");
    } finally {
      await verification.quit();
    }
  });

  it("deletes only exact keys under the owned gate prefix", async () => {
    const redis = createRedisConnection(redisUrl);
    try {
      await redis.mset({
        [`${ownedPrefix}:queue:meta`]: "owned",
        [`${ownedPrefix}:queue:events`]: "owned",
        [foreignKey]: "foreign",
      });
    } finally {
      await redis.quit();
    }

    await expect(cleanupOwnedRedisPrefix({ ...process.env, REDIS_URL: redisUrl }, ownedPrefix)).resolves.toEqual({
      db: 15,
      deletedKeys: 2,
      prefix: ownedPrefix,
    });

    const verification = createRedisConnection(redisUrl);
    try {
      await expect(verification.keys(`${ownedPrefix}:*`)).resolves.toEqual([]);
      await expect(verification.get(foreignKey)).resolves.toBe("foreign");
    } finally {
      await verification.quit();
    }
  });
});
