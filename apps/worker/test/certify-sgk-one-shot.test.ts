import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  isOneShotLifecycleRunnable,
  parseOneShotArgs,
  resolveOneShotRemoteDatabase,
  runSeparatedOneShotPhases,
  runOneShotSequence,
} from "../scripts/certify-sgk-one-shot.js";
import { parseOperatorTargetArgs } from "../src/textbooks/operator-target.js";

describe("bounded SGK certification one-shot operator", () => {
  it("routes preflight, pool, operation, heartbeat, and readback through verified-session gates", () => {
    const source = readFileSync(new URL("../scripts/certify-sgk-one-shot.ts", import.meta.url), "utf8");
    expect(source.match(/connectVerifiedRemotePostgresClient\(/gu)?.length).toBe(2);
    expect(source).toContain("connectionPool: createVerifiedRemotePostgresPool(connectionConfig, target)");
    expect(source).toContain("verifySession: async (client) => verifyRemotePostgresSession(client, target)");
    expect(source).not.toContain("new pg.Client(connection)");
  });

  it("pins the public proxy endpoint while keeping backend identity as separate readback authority", async () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=apply",
      "--expected-db-host=db.example.com", "--expected-db-port=5432",
      "--expected-db-name=app", "--expected-db-user=app_role",
      "--expected-db-backend-host=10.0.2.5", "--expected-db-backend-port=5432",
      "--expected-db-backend-name=app", "--expected-db-backend-user=postgres",
      "--db-tls-mode=verify-full",
    ]);
    if (target.target !== "remote") throw new Error("test_remote_target_required");
    const resolved = await resolveOneShotRemoteDatabase(
      "postgresql://app_role:secret@db.example.com:5432/app?sslmode=verify-full",
      target,
      { lookup: async () => [{ address: "8.8.8.8", family: 4 }] },
    );

    expect(resolved.connectionConfig).toMatchObject({
      host: "8.8.8.8",
      port: 5432,
      database: "app",
      user: "app_role",
      ssl: { rejectUnauthorized: true, servername: "db.example.com" },
    });
    expect(resolved.connectionConfig.host).not.toBe(target.expectedDbBackendHost);
  });

  it("accepts only due pending or canonically recoverable in-flight lifecycle states", () => {
    expect(isOneShotLifecycleRunnable({ status: "pending", due: true })).toBe(true);
    expect(isOneShotLifecycleRunnable({ status: "pending", due: false })).toBe(false);
    expect(isOneShotLifecycleRunnable({ status: "dispatching", due: true })).toBe(true);
    expect(isOneShotLifecycleRunnable({ status: "dispatched", due: true })).toBe(true);
    expect(isOneShotLifecycleRunnable({ status: "processing", due: true })).toBe(true);
    expect(isOneShotLifecycleRunnable({ status: "dispatching", due: false })).toBe(false);
    expect(isOneShotLifecycleRunnable({ status: "completed", due: true })).toBe(false);
    expect(isOneShotLifecycleRunnable({ status: "failed", due: true })).toBe(false);
  });

  it("requires exact job IDs and both content-free fences", () => {
    const jobIds = [
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111",
    ];
    expect(parseOneShotArgs([
      `--job-ids=${jobIds.join(",")}`,
      `--expected-audit-fingerprint=${"a".repeat(64)}`,
      `--expected-edition-scope-hash=${"b".repeat(64)}`,
      "--scope=preexisting-lesson-book-without-current-human",
    ])).toEqual({
      jobIds: [...jobIds].sort(),
      expectedAuditFingerprint: "a".repeat(64),
      expectedEditionScopeHash: "b".repeat(64),
      scope: "preexisting-lesson-book-without-current-human",
    });
    expect(() => parseOneShotArgs([
      `--job-ids=${jobIds.join(",")}`,
      `--expected-audit-fingerprint=${"a".repeat(64)}`,
    ])).toThrow("one_shot_exact_fences_required");
  });

  it("rejects duplicate, malformed, and over-limit job IDs", () => {
    const valid = "11111111-1111-4111-8111-111111111111";
    const fences = [
      `--expected-audit-fingerprint=${"a".repeat(64)}`,
      `--expected-edition-scope-hash=${"b".repeat(64)}`,
      "--scope=preexisting-lesson-book-without-current-human",
    ];
    expect(() => parseOneShotArgs([`--job-ids=${valid},${valid}`, ...fences]))
      .toThrow("one_shot_job_ids_invalid");
    expect(() => parseOneShotArgs(["--job-ids=not-a-uuid", ...fences]))
      .toThrow("one_shot_job_ids_invalid");
    expect(() => parseOneShotArgs([
      `--job-ids=${Array.from({ length: 26 }, (_, index) => (
        `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`
      )).join(",")}`,
      ...fences,
    ])).toThrow("one_shot_job_ids_invalid");
  });

  it("closes the preflight connection before work and opens a fresh readback connection", async () => {
    const events: string[] = [];
    const result = await runSeparatedOneShotPhases({
      preflight: async () => {
        events.push("preflight_open");
        return {
          state: { immutableHash: "before" },
          close: async () => { events.push("preflight_close"); },
        };
      },
      work: async (state) => {
        events.push(`work_${state.immutableHash}`);
        return { certified: 2 };
      },
      readback: async (state, work) => {
        events.push("readback_open");
        expect(state).toEqual({ immutableHash: "before" });
        expect(work).toEqual({ certified: 2 });
        return {
          result: { verified: true },
          close: async () => { events.push("readback_close"); },
        };
      },
    });

    expect(result).toEqual({ verified: true });
    expect(events).toEqual([
      "preflight_open",
      "preflight_close",
      "work_before",
      "readback_open",
      "readback_close",
    ]);
  });

  it("executes a multi-ID request as fresh singleton jobs and stops on the first anomaly", async () => {
    const jobIds = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ];
    const executed: string[][] = [];
    const reported: Array<{ sequence: number; anomalyCount: number }> = [];
    const result = await runOneShotSequence({
      jobIds,
      expectedAuditFingerprint: "a".repeat(64),
      expectedEditionScopeHash: "b".repeat(64),
      scope: "preexisting-lesson-book-without-current-human",
    }, async (args) => {
      executed.push(args.jobIds);
      return {
        anomalyCount: args.jobIds[0] === jobIds[1] ? 1 : 0,
        stoppedEarly: args.jobIds[0] === jobIds[1],
      };
    }, (sequence, one) => {
      reported.push({ sequence, anomalyCount: Number(one.anomalyCount) });
    });

    expect(executed).toEqual([[jobIds[0]], [jobIds[1]]]);
    expect(reported).toEqual([
      { sequence: 1, anomalyCount: 0 },
      { sequence: 2, anomalyCount: 1 },
    ]);
    expect(result).toEqual({
      requestedJobs: 3,
      attemptedJobs: 2,
      completedJobs: 1,
      anomalyCount: 1,
      stoppedEarly: true,
    });
  });
});
