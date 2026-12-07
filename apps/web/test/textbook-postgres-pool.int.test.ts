import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { withTextbookTransaction } from "../lib/textbooks/postgres.js";

describe("textbook PostgreSQL pool", () => {
  it("reuses one bounded module pool across concurrent transactions", async () => {
    const backendPids = await Promise.all(
      Array.from({ length: 12 }, () => withTextbookTransaction(async (client) => {
        const result = await client.query<{ pid: number }>(
          "select pg_backend_pid() as pid from pg_sleep(0.02)",
        );
        return result.rows[0]!.pid;
      })),
    );

    expect(new Set(backendPids).size).toBeGreaterThan(1);
    expect(new Set(backendPids).size).toBeLessThanOrEqual(4);
  });
});
