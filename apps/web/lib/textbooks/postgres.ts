import "server-only";

import pg, { type PoolClient } from "pg";

const TEXTBOOK_POOL_MAX = 4;
let textbookPool: pg.Pool | undefined;

function getTextbookPool(): pg.Pool {
  if (textbookPool) return textbookPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const hostname = new URL(connectionString).hostname;
  const isLocal = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  textbookPool = new pg.Pool({
    connectionString,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: TEXTBOOK_POOL_MAX,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    allowExitOnIdle: true,
  });
  return textbookPool;
}

/** Runs one server-only unit of textbook work in a real Postgres transaction. */
export async function withTextbookTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const pool = getTextbookPool();
  let client: PoolClient | undefined;

  try {
    client = await pool.connect();
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client?.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client?.release();
  }
}
