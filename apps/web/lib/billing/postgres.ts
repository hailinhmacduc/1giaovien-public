import "server-only";

import pg, { type PoolClient } from "pg";

let billingPool: pg.Pool | undefined;

function getBillingPool(): pg.Pool {
  if (billingPool) return billingPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for billing");
  const hostname = new URL(connectionString).hostname;
  const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  billingPool = new pg.Pool({
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: false },
    max: 4,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    allowExitOnIdle: true,
  });
  return billingPool;
}

export async function withBillingTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getBillingPool().connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
