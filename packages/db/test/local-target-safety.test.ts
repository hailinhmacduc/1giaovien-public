import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";

// @ts-ignore The reset guard is plain ESM so the destructive script can run it directly.
import { assertLocalPostgresTarget, assertLocalRedisDb15Target, assertLocalSupabaseTarget, assertResolvedLocalPostgresTarget, assertSupabaseDatabaseIdentity } from "../scripts/local-target-safety.mjs";

const execFileAsync = promisify(execFile);

describe("Plan A local target safety", () => {
  it.each(["127.0.0.1", "localhost", "[::1]"])("accepts PostgreSQL 54322 on loopback %s", (host) => {
    expect(assertLocalPostgresTarget(`postgresql://postgres:secret@${host}:54322/postgres`)).toMatchObject({
      port: "54322",
      database: "postgres",
    });
  });

  it("allows only an explicitly named loopback database for a disposable read-only audit", () => {
    const target = "postgresql://postgres:secret@127.0.0.1:54322/sgk_task4_review_fixture";

    expect(assertLocalPostgresTarget(target, { allowedDatabase: "sgk_task4_review_fixture" }))
      .toMatchObject({ hostname: "127.0.0.1", port: "54322", database: "sgk_task4_review_fixture" });
    expect(() => assertLocalPostgresTarget(target, { allowedDatabase: "sgk_task4_review_another" }))
      .toThrow(/database must be postgres/iu);
  });

  it("allows a non-default loopback port only for an exact isolated Supabase project", () => {
    const target = "postgresql://postgres:secret@127.0.0.1:55322/postgres";

    expect(assertLocalPostgresTarget(target, {
      isolatedProjectId: "sgk-task12-isolated",
      expectedLocalPort: 55322,
    })).toMatchObject({ hostname: "127.0.0.1", port: "55322", database: "postgres" });
    expect(() => assertLocalPostgresTarget(target)).toThrow(/54322/iu);
    expect(() => assertLocalPostgresTarget(target, { expectedLocalPort: 55322 }))
      .toThrow(/isolated Supabase project/iu);
    expect(() => assertLocalPostgresTarget(target, {
      isolatedProjectId: "production",
      expectedLocalPort: 55322,
    })).toThrow(/isolated Supabase project/iu);
  });

  it.each([
    "production_copy",
    "another_disposable",
    "sgk-task4-review-fixture",
    "SGK_TASK4_REVIEW_FIXTURE",
  ])("rejects explicitly named databases outside the Task 4 disposable prefix: %s", (database) => {
    const target = `postgresql://postgres:secret@127.0.0.1:54322/${database}`;
    expect(() => assertLocalPostgresTarget(target, { allowedDatabase: database }))
      .toThrow(/safe Task 4 disposable prefix/iu);
  });

  it.each([
    "postgresql://postgres:secret@db.example.com:54322/postgres",
    "postgresql://postgres:secret@127.0.0.1:5432/postgres",
    "postgresql://postgres:secret@127.0.0.1:54322/production",
  ])("rejects unsafe PostgreSQL target %s", (target) => {
    expect(() => assertLocalPostgresTarget(target)).toThrow(/local PostgreSQL|54322|database/iu);
  });

  it.each([
    "postgresql://postgres:secret@127.0.0.1:54322/postgres?host=db.example.com",
    "postgresql://postgres:secret@127.0.0.1:54322/postgres?port=5432",
    "postgresql://postgres:secret@127.0.0.1:54322/postgres?host=%2Fvar%2Frun%2Fpostgresql",
    "postgresql://postgres:secret@127.0.0.1:54322/postgres?host=127.0.0.1&host=db.example.com",
    "postgresql://postgres:secret@127.0.0.1:54322/postgres#host=db.example.com",
  ])("rejects ambiguous destructive PostgreSQL target %s", (target) => {
    expect(() => assertLocalPostgresTarget(target)).toThrow(/query|fragment|ambiguous/iu);
  });

  it("checks node-postgres resolved connection parameters immediately before use", () => {
    const safe = new pg.Client({
      connectionString: "postgresql://postgres:secret@127.0.0.1:54322/postgres",
    });
    const parameters = (safe as unknown as { connectionParameters: Record<string, unknown> }).connectionParameters;
    expect(assertResolvedLocalPostgresTarget(parameters)).toMatchObject({
      database: "postgres",
      host: "127.0.0.1",
      port: 54322,
    });

    expect(() => assertResolvedLocalPostgresTarget({
      ...parameters,
      host: "db.example.com",
    })).toThrow(/resolved.*loopback/iu);
    expect(() => assertResolvedLocalPostgresTarget({
      ...parameters,
      port: 5432,
    })).toThrow(/resolved.*54322/iu);
    expect(() => assertResolvedLocalPostgresTarget({
      ...parameters,
      database: "production",
    })).toThrow(/resolved.*postgres/iu);
  });

  it("accepts only the local Supabase HTTP API", () => {
    expect(assertLocalSupabaseTarget("http://127.0.0.1:54321")).toMatchObject({ port: "54321" });
    expect(() => assertLocalSupabaseTarget("https://project.supabase.co")).toThrow(/local Supabase/iu);
    expect(() => assertLocalSupabaseTarget("http://127.0.0.1:8000")).toThrow(/54321/iu);
    expect(() => assertLocalSupabaseTarget("http://127.0.0.1:54321?host=project.supabase.co")).toThrow(/query/iu);
    expect(() => assertLocalSupabaseTarget("http://127.0.0.1:54321#remote")).toThrow(/fragment/iu);
  });

  it("accepts only loopback Redis logical DB15", () => {
    expect(assertLocalRedisDb15Target("redis://127.0.0.1:6379/15")).toMatchObject({ db: 15, port: "6379" });
    expect(() => assertLocalRedisDb15Target("redis://127.0.0.1:6379")).toThrow(/DB15/iu);
    expect(() => assertLocalRedisDb15Target("redis://127.0.0.1:6379/0")).toThrow(/DB15/iu);
    expect(() => assertLocalRedisDb15Target("redis://cache.example.com:6379/15")).toThrow(/local Redis/iu);
    expect(() => assertLocalRedisDb15Target("redis://127.0.0.1:6379/15?db=0")).toThrow(/query/iu);
    expect(() => assertLocalRedisDb15Target("redis://127.0.0.1:6379/15#db0")).toThrow(/fragment/iu);
  });

  it("requires the expected Supabase schemas and client roles before destructive SQL", () => {
    const identity = {
      database: "postgres",
      hasAuthSchema: true,
      hasStorageSchema: true,
      hasAnonRole: true,
      hasAuthenticatedRole: true,
      hasServiceRole: true,
    };
    expect(assertSupabaseDatabaseIdentity(identity)).toEqual(identity);
    expect(() => assertSupabaseDatabaseIdentity({ ...identity, hasStorageSchema: false })).toThrow(/Supabase database/iu);
  });

  it("makes reset abort on target validation before attempting a connection", async () => {
    const resetScript = new URL("../scripts/reset.mjs", import.meta.url);
    await expect(execFileAsync(process.execPath, [resetScript.pathname, "--no-seed"], {
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54323/postgres",
      },
    })).rejects.toMatchObject({
      stderr: expect.stringMatching(/local PostgreSQL must use port 54322/iu),
    });
  });
});
