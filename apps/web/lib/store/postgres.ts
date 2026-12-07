import "server-only";

import pg, { type PoolClient } from "pg";
import { invalidateAdminReads } from "../admin/admin-read-cache.js";

let storePool: pg.Pool | undefined;

function getStorePool(): pg.Pool {
  if (storePool) return storePool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for Store lifecycle transactions");
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  storePool = new pg.Pool({
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: 4,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    allowExitOnIdle: true,
  });
  return storePool;
}

export async function withStoreTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  let client: PoolClient | undefined;
  try {
    client = await getStorePool().connect();
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    invalidateAdminReads("store");
    return result;
  } catch (error) {
    await client?.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client?.release();
  }
}
