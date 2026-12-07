import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

// @ts-ignore Plain ESM executable, intentionally imported without a build step.
import { buildSystemCertificationAuditReport, readSystemCertificationPreparationAudit, readVerifiedSystemCertificationIds, runSystemCertificationAudit, systemCertificationAuditExitCode } from "../scripts/textbook-system-certification-audit.mjs";

const execFileAsync = promisify(execFile);

const completeSnapshot = {
  catalog: { textbooks: 1, editions: 1, lessonBearingEditions: 1, nonLessonSources: 0, lessons: 2, fullyRangedLessons: 2 },
  preparation: { completedRuns: 1, pagesWithText: 2, cleanChunks: 2, trustedTextChunks: 2, blockedReasons: {} },
  certification: {
    current: 2,
    stale: 0,
    failed: 0,
    verifierCandidates: 2,
    verifierFalse: 0,
    verifierErrors: 0,
    lessonsWithoutCurrentSource: 0,
    invalidReferences: 0,
    lessonsWithoutTrustedText: 0,
    lessonsWithMultipleCurrentSources: 0,
    outOfRangeReferences: 0,
  },
  capabilities: { text: 2, formula: 1, visual: 0, table: 0 },
};

describe("system certification audit release gate", () => {
  it("aggregates preparation pages and chunks independently without a Cartesian join", async () => {
    let statement = "";
    const expected = { completedRuns: 2,pagesWithText: 3,cleanChunks: 4,trustedTextChunks: 2 };
    const result = await readSystemCertificationPreparationAudit({
      async query(sql: string) {
        statement = sql;
        return { rows: [expected] };
      },
    });

    expect(result).toEqual(expected);
    expect(statement).toContain("from public.textbook_pages page");
    expect(statement).toContain("exists (\n            select 1 from public.textbook_ai_preparation_runs preparation");
    expect(statement).toContain("join public.textbook_ai_preparation_runs preparation\n           on preparation.id=chunk.preparation_run_id");
    expect(statement).not.toContain("count(distinct");
    expect(statement).not.toContain("left join public.textbook_pages");
    expect(statement).not.toContain("left join public.textbook_ai_prepared_chunks");
  });

  it("emits the stable report shape and passes a complete licensed lesson catalog", () => {
    const report = buildSystemCertificationAuditReport(completeSnapshot);
    expect(Object.keys(report)).toEqual(["system_schema", "catalog", "preparation", "certification", "capabilities", "releaseGate"]);
    expect(report.system_schema).toBe("deployed");
    expect(report.releaseGate).toEqual({ passed: true, failures: [] });
    expect(systemCertificationAuditExitCode(report, false)).toBe(0);
    expect(systemCertificationAuditExitCode(report, true)).toBe(0);
  });

  it("reports gaps read-only by default and makes require-complete the only completeness exit gate", () => {
    const report = buildSystemCertificationAuditReport({
      ...completeSnapshot,
      certification: {
        ...completeSnapshot.certification,
        stale: 1,
        lessonsWithoutCurrentSource: 1,
        invalidReferences: 2,
        lessonsWithoutTrustedText: 1,
        outOfRangeReferences: 1,
      },
    });
    expect(report.releaseGate).toEqual({
      passed: false,
      failures: expect.arrayContaining([
        "lessons_without_exactly_one_current_source:1",
        "lessons_without_trusted_text:1",
        "stale_certifications:1",
        "invalid_references:2",
        "out_of_range_references:1",
      ]),
    });
    expect(systemCertificationAuditExitCode(report, false)).toBe(0);
    expect(systemCertificationAuditExitCode(report, true)).toBe(1);
  });

  it("fails the exact-one rule when both human and system current sources cover one lesson", () => {
    const report = buildSystemCertificationAuditReport({
      ...completeSnapshot,
      certification: { ...completeSnapshot.certification, lessonsWithMultipleCurrentSources: 1 },
    });
    expect(report.releaseGate.failures).toContain("lessons_with_multiple_current_sources:1");
  });

  it("fails the release gate on exact package verifier false results and errors", () => {
    const report = buildSystemCertificationAuditReport({
      ...completeSnapshot,
      certification: { ...completeSnapshot.certification, current: 0,
        verifierFalse: 1, verifierErrors: 1 },
    });

    expect(report.certification).toMatchObject({ verifierCandidates: 2,
      verifierFalse: 1, verifierErrors: 1 });
    expect(report.releaseGate.failures).toEqual(expect.arrayContaining([
      "system_package_verifier_false:1",
      "system_package_verifier_errors:1",
    ]));
    expect(systemCertificationAuditExitCode(report, true)).toBe(1);
  });

  it("opens and closes the audit transaction explicitly as read only", async () => {
    const statements: string[] = [];
    const calls: Array<{ statement: string; parameters?: unknown[] }> = [];
    const client = {
      async query(statement: string, parameters?: unknown[]) {
        statements.push(statement);
        calls.push({ statement,parameters });
        if (statement === "begin isolation level repeatable read read only"
          || statement === "set local statement_timeout = '60000ms'" || statement === "commit") {
          return { rows: [], rowCount: null };
        }
        if (statement.includes("to_regclass('public.textbook_system_source_classifications')")) {
          return { rows: [{ present: 6 }] };
        }
        if (statement.includes("public.verify_textbook_system_grounding_package")) {
          return { rows: [
            { certificationId: "11111111-1111-4111-8111-111111111111", eligible: true, verified: true, ordinal: 1, pageTotal: 2 },
            { certificationId: "22222222-2222-4222-8222-222222222222", eligible: true, verified: true, ordinal: 2, pageTotal: 2 },
          ] };
        }
        if (statement.includes("from public.textbooks")) return { rows: [completeSnapshot.catalog] };
        if (statement.includes("with preparation_stats as")) return { rows: [completeSnapshot.preparation] };
        if (statement.includes("cross join lateral unnest")) return { rows: [] };
        if (statement.includes("licensed_lessons as")) return { rows: [completeSnapshot.certification] };
        return { rows: [completeSnapshot.capabilities] };
      },
    };
    const report = await runSystemCertificationAudit(client);
    expect(report.releaseGate.passed).toBe(true);
    const verifierCalls = statements.filter((statement) =>
      statement.includes("public.verify_textbook_system_grounding_package"));
    expect(verifierCalls).toHaveLength(1);
    const coverageQuery = statements.find((statement) => statement.includes("current_human as"));
    expect(coverageQuery).toContain("|| '|' || publication.lesson_scope_review_hash");
    expect(coverageQuery).toContain("on header.id = verified.certification_id");
    expect(coverageQuery).toContain("verified_system_ids as materialized");
    expect(coverageQuery).not.toContain("private.textbook_system_certification_source_is_current");
    const capabilityQuery = statements.find((statement) =>
      statement.includes("count(*) filter (where header.capabilities"));
    expect(capabilityQuery).toContain("verified_system_ids as materialized");
    expect(capabilityQuery).not.toContain("private.textbook_system_certification_source_is_current");
    const verifiedIds = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ];
    expect(calls.find(({ statement }) => statement === coverageQuery)?.parameters).toEqual([verifiedIds]);
    expect(calls.find(({ statement }) => statement === capabilityQuery)?.parameters).toEqual([verifiedIds]);
    expect(statements[0]).toBe("begin isolation level repeatable read read only");
    expect(statements[1]).toBe("set local statement_timeout = '60000ms'");
    expect(statements.at(-1)).toBe("commit");
  });

  it("counts verifier false and isolated verifier errors without accepting either header", async () => {
    const statements: string[] = [];
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ];
    const client = {
      async query(statement: string, parameters?: unknown[]) {
        statements.push(statement);
        if (statement === "begin isolation level repeatable read read only"
          || statement === "set local statement_timeout = '60000ms'" || statement === "commit") {
          return { rows: [], rowCount: null };
        }
        if (statement.includes("to_regclass('public.textbook_system_source_classifications')")) {
          return { rows: [{ present: 6 }] };
        }
        if (statement.includes("public.verify_textbook_system_grounding_package")) {
          return { rows: ids.map((certificationId, index) => ({ certificationId,eligible: true,
            verified: index === 0 ? true : index === 1 ? false : null,
            ordinal: index + 1, pageTotal: ids.length })) };
        }
        if (statement.includes("from public.textbooks")) return { rows: [completeSnapshot.catalog] };
        if (statement.includes("with preparation_stats as")) return { rows: [completeSnapshot.preparation] };
        if (statement.includes("cross join lateral unnest")) return { rows: [] };
        if (statement.includes("licensed_lessons as")) {
          return { rows: [{ ...completeSnapshot.certification, current: 1,
            lessonsWithoutCurrentSource: 1 }] };
        }
        return { rows: [completeSnapshot.capabilities] };
      },
    };

    const report = await runSystemCertificationAudit(client);
    expect(report.certification).toMatchObject({ current: 1, verifierCandidates: 3,
      verifierFalse: 1, verifierErrors: 1 });
    expect(report.releaseGate.failures).toEqual(expect.arrayContaining([
      "system_package_verifier_false:1", "system_package_verifier_errors:1",
    ]));
    expect(statements.filter((statement) => statement.includes("public.verify_textbook_system_grounding_package")))
      .toHaveLength(1);
    expect(statements.at(-1)).toBe("commit");
  });

  it("verifies 25-candidate keyset pages set-wise and preserves false/null semantics", async () => {
    const ids = Array.from({ length: 1_999 }, (_, index) =>
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
    const calls: Array<{ after: string | null; fetch: number; accept: number }> = [];
    const client = {
      async query(statement: string, parameters?: unknown[]) {
        expect(statement).toContain("raw_certified_keys as materialized");
        expect(statement).toContain("accepted_keys as materialized");
        expect(statement).toContain("and header.id=accepted.\"certificationId\"\n            offset 0");
        expect(statement).toContain("public.verify_textbook_system_grounding_package");
        const after = parameters?.[0] as string | null;
        const fetch = parameters?.[1] as number;
        const accept = parameters?.[2] as number;
        calls.push({ after, fetch, accept });
        const start = after === null ? 0 : ids.indexOf(after) + 1;
        const selected = ids.slice(start, start + fetch);
        return { rows: selected.map((certificationId, index) => ({
          certificationId,
          eligible: index >= accept ? null : true,
          verified: index >= accept ? null : (start + index) % 3 === 0 ? false
            : (start + index) % 3 === 1 ? null : true,
          ordinal: index + 1,
          pageTotal: selected.length,
        })) };
      },
    };

    const result = await readVerifiedSystemCertificationIds(client);
    expect(calls).toHaveLength(80);
    expect(calls.every(({ fetch,accept }) => fetch === 26 && accept === 25)).toBe(true);
    expect(calls.map(({ after }) => after)).toEqual([
      null,
      ...Array.from({ length: 79 }, (_, index) => ids[(index + 1) * 25 - 1]),
    ]);
    expect(result.candidateCount).toBe(1_999);
    expect(result.verifiedIds.length + result.falseCount + result.errorCount).toBe(1_999);
  });

  it("splits 708/999/1000/1001 candidates into bounded deterministic keyset statements", async () => {
    for (const total of [708, 999, 1_000, 1_001]) {
      const ids = Array.from({ length: total }, (_, index) =>
        `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
      const calls: Array<{ after: string | null; fetch: number; accept: number; budget: number }> = [];
      let verifierCalls = 0;
      const result = await readVerifiedSystemCertificationIds({
        async query(_statement: string, parameters?: unknown[]) {
          const after = parameters?.[0] as string | null;
          const fetch = parameters?.[1] as number;
          const accept = parameters?.[2] as number;
          const budget = parameters?.[3] as number;
          calls.push({ after, fetch, accept,budget });
          const start = after === null ? 0 : ids.indexOf(after) + 1;
          const selected = ids.slice(start,start + fetch);
          return { rows: selected.map((certificationId,index) => {
            const verified = index < accept ? true : null;
            if (verified) verifierCalls += 1;
            return { certificationId,eligible: index < accept ? true : null,
              verified,ordinal: index + 1,pageTotal: selected.length };
          }) };
        },
      });

      expect(calls).toHaveLength(Math.ceil(total / 25));
      expect(calls.every(({ fetch,accept }) => fetch === 26 && accept === 25)).toBe(true);
      expect(calls.map(({ budget }) => budget)).toEqual(
        calls.map((_call,index) => 5_000 - Math.min(index * 25,total)),
      );
      expect(calls.map(({ after }) => after)).toEqual([
        null,
        ...Array.from({ length: Math.ceil(total / 25) - 1 }, (_, index) => ids[(index + 1) * 25 - 1]),
      ]);
      expect(result).toEqual({
        verifiedIds: ids,
        candidateCount: total,
        falseCount: 0,
        errorCount: 0,
        rawHeaderCount: total,
      });
      expect(verifierCalls).toBe(total);
    }
  });

  it("advances over interspersed stale raw headers and verifies only eligible accepted rows", async () => {
    const ids = Array.from({ length: 53 }, (_, index) =>
      `00000000-0000-4000-8000-${String(index + 1).padStart(12,"0")}`);
    const eligibleIds = ids.filter((_id,index) => index < 29 && index % 3 === 0);
    let currentnessCalls = 0;
    let verifierCalls = 0;
    const afters: Array<string | null> = [];
    const result = await readVerifiedSystemCertificationIds({
      async query(statement: string, parameters?: unknown[]) {
        expect(statement).toContain("raw_certified_keys as materialized");
        expect(statement).toContain("accepted_keys as materialized");
        const after = parameters?.[0] as string | null;
        const fetch = parameters?.[1] as number;
        const accept = parameters?.[2] as number;
        afters.push(after);
        const start = after === null ? 0 : ids.indexOf(after) + 1;
        const selected = ids.slice(start,start + fetch);
        return { rows: selected.map((certificationId,index) => {
          if (index >= accept) {
            return { certificationId,eligible: null,verified: null,ordinal: index + 1,pageTotal: selected.length };
          }
          currentnessCalls += 1;
          const eligible = eligibleIds.includes(certificationId);
          if (eligible) verifierCalls += 1;
          return { certificationId,eligible,verified: eligible ? true : null,
            ordinal: index + 1,pageTotal: selected.length };
        }) };
      },
    });

    expect(afters).toEqual([null,ids[24],ids[49]]);
    expect(currentnessCalls).toBe(53);
    expect(verifierCalls).toBe(eligibleIds.length);
    expect(result).toEqual({ verifiedIds: eligibleIds,candidateCount: eligibleIds.length,
      falseCount: 0,errorCount: 0,rawHeaderCount: 53 });
  });

  it("accepts exactly 5000, rejects 5001 without executing its sentinel, and rejects keyset drift", async () => {
    const exerciseCandidateLimit = async (total: number) => {
      const ids = Array.from({ length: total }, (_, index) =>
        `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`);
      let verifierCalls = 0;
      let currentnessCalls = 0;
      const promise = readVerifiedSystemCertificationIds({
        async query(_statement: string, parameters?: unknown[]) {
          const after = parameters?.[0] as string | null;
          const fetch = parameters?.[1] as number;
          const accept = parameters?.[2] as number;
          const budget = parameters?.[3] as number;
          const start = after === null ? 0 : ids.indexOf(after) + 1;
          const selected = ids.slice(start,start + fetch);
          return { rows: selected.map((certificationId,index) => {
            const eligible = index < accept ? true : null;
            if (eligible) currentnessCalls += 1;
            const verified = eligible && index < budget ? true : null;
            if (verified) verifierCalls += 1;
            return { certificationId,eligible,verified,ordinal: index + 1,pageTotal: selected.length };
          }) };
        },
      });
      return { ids,promise,verifierCalls: () => verifierCalls,currentnessCalls: () => currentnessCalls };
    };

    const atLimit = await exerciseCandidateLimit(5_000);
    const accepted = await atLimit.promise;
    expect(accepted).toEqual({
      verifiedIds: atLimit.ids,
      candidateCount: 5_000,
      falseCount: 0,
      errorCount: 0,
      rawHeaderCount: 5_000,
    });
    expect(atLimit.verifierCalls()).toBe(5_000);

    const overLimit = await exerciseCandidateLimit(5_001);
    await expect(overLimit.promise).rejects.toThrow(
      "system_certification_verifier_candidate_limit_exceeded:5001",
    );
    expect(overLimit.verifierCalls()).toBe(5_000);
    expect(overLimit.currentnessCalls()).toBe(5_001);

    const rows = (count: number) => Array.from({ length: count }, (_, index) => ({
      certificationId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      eligible: true,
      verified: true,
      ordinal: index + 1,
      pageTotal: count,
    }));
    await expect(readVerifiedSystemCertificationIds({
      query: async () => ({ rows: [rows(2)[1], rows(2)[0]] }),
    })).rejects.toThrow("system_certification_verifier_candidate_identity_invalid");
  });

  it("fails closed at the independent 10001st raw certified header without verifier calls", async () => {
    const ids = Array.from({ length: 10_001 }, (_, index) =>
      `00000000-0000-4000-8000-${String(index + 1).padStart(12,"0")}`);
    let currentnessCalls = 0;
    let verifierCalls = 0;
    const promise = readVerifiedSystemCertificationIds({
      async query(_statement: string, parameters?: unknown[]) {
        const after = parameters?.[0] as string | null;
        const fetch = parameters?.[1] as number;
        const accept = parameters?.[2] as number;
        const start = after === null ? 0 : ids.indexOf(after) + 1;
        const selected = ids.slice(start,start + fetch);
        return { rows: selected.map((certificationId,index) => {
          if (index >= accept) return { certificationId,eligible: null,verified: null,
            ordinal: index + 1,pageTotal: selected.length };
          currentnessCalls += 1;
          return { certificationId,eligible: false,verified: null,
            ordinal: index + 1,pageTotal: selected.length };
        }) };
      },
    });

    await expect(promise).rejects.toThrow("system_certification_verifier_raw_header_limit_exceeded:10001");
    expect(currentnessCalls).toBe(10_000);
    expect(verifierCalls).toBe(0);
  });

  it("rolls back a set-based verifier timeout instead of converting it to false", async () => {
    const statements: string[] = [];
    const client = {
      async query(statement: string) {
        statements.push(statement);
        if (statement === "begin isolation level repeatable read read only"
          || statement === "set local statement_timeout = '60000ms'" || statement === "rollback") {
          return { rows: [], rowCount: null };
        }
        if (statement.includes("to_regclass('public.textbook_system_source_classifications')")) {
          return { rows: [{ present: 6 }] };
        }
        if (statement.includes("public.verify_textbook_system_grounding_package")) {
          throw new Error("statement timeout");
        }
        if (statement.includes("from public.textbooks")) return { rows: [completeSnapshot.catalog] };
        if (statement.includes("with preparation_stats as")) return { rows: [completeSnapshot.preparation] };
        if (statement.includes("cross join lateral unnest")) return { rows: [] };
        throw new Error(`unexpected audit query: ${statement}`);
      },
    };
    await expect(runSystemCertificationAudit(client)).rejects.toThrow("statement timeout");
    expect(statements.at(-1)).toBe("rollback");
    expect(statements).not.toContain("commit");
  });

  it("emits a fail-closed content-free baseline before the system schema is deployed", async () => {
    const statements: string[] = [];
    const client = {
      async query(statement: string) {
        statements.push(statement);
        if (statement === "begin isolation level repeatable read read only"
          || statement === "set local statement_timeout = '60000ms'" || statement === "commit") {
          return { rows: [], rowCount: null };
        }
        if (statement.includes("to_regclass('public.textbook_system_source_classifications')")) {
          return { rows: [{ present: 0 }] };
        }
        if (statement.includes("as \"nonLessonSources\"")) {
          return {
            rows: [{
              textbooks: 4,
              editions: 5,
              lessonBearingEditions: 3,
              nonLessonSources: 2,
              lessons: 7,
              fullyRangedLessons: 6,
            }],
          };
        }
        if (statement.includes("with preparation_stats as")) {
          return { rows: [{ completedRuns: 3, pagesWithText: 9, cleanChunks: 8, trustedTextChunks: 6 }] };
        }
        if (statement.includes("cross join lateral unnest")) {
          return { rows: [{ reason: "very_short_text", count: 2 }] };
        }
        if (statement.includes("current_human as")) {
          return {
            rows: [{
              current: 0,
              currentHuman: 2,
              stale: 1,
              failed: 0,
              lessonsWithoutCurrentSource: 5,
              invalidReferences: 0,
              lessonsWithMultipleCurrentSources: 0,
              lessonsWithoutTrustedText: 0,
              outOfRangeReferences: 0,
            }],
          };
        }
        throw new Error(`unexpected audit query: ${statement}`);
      },
    };

    const report = await runSystemCertificationAudit(client);
    expect(report).toMatchObject({
      system_schema: "not_deployed",
      catalog: {
        lessonBearingEditions: 3,
        nonLessonSources: 2,
        lessons: 7,
      },
      certification: {
        current: 0,
        currentHuman: 2,
        lessonsWithoutCurrentSource: 5,
      },
      releaseGate: {
        passed: false,
        failures: expect.arrayContaining([
          "system_certification_schema_not_deployed",
          "lessons_without_exactly_one_current_source:5",
        ]),
      },
    });
    expect(systemCertificationAuditExitCode(report, false)).toBe(0);
    expect(systemCertificationAuditExitCode(report, true)).toBe(1);
    const coverageQuery = statements.find((statement) => statement.includes("current_human as"));
    expect(coverageQuery).toContain("|| '|' || publication.lesson_scope_review_hash");
    expect(statements[0]).toBe("begin isolation level repeatable read read only");
    expect(statements.at(-1)).toBe("commit");
  });

  it("rolls back instead of treating a partially deployed system schema as a baseline", async () => {
    const statements: string[] = [];
    const client = {
      async query(statement: string) {
        statements.push(statement);
        if (statement === "begin isolation level repeatable read read only"
          || statement === "set local statement_timeout = '60000ms'" || statement === "rollback") {
          return { rows: [], rowCount: null };
        }
        if (statement.includes("to_regclass('public.textbook_system_source_classifications')")) {
          return { rows: [{ present: 3 }] };
        }
        throw new Error(`unexpected audit query: ${statement}`);
      },
    };

    await expect(runSystemCertificationAudit(client)).rejects.toThrow(
      "system_certification_schema_partial:3/6",
    );
    expect(statements).toEqual(expect.arrayContaining([
      "begin isolation level repeatable read read only", "set local statement_timeout = '60000ms'", "rollback",
    ]));
    expect(statements).not.toContain("commit");
  });

  it.runIf(process.env.RUN_DB_INTEGRATION === "1")(
    "keeps CLI gaps informational by default and gates them only with require-complete",
    async () => {
      const script = new URL("../scripts/textbook-system-certification-audit.mjs", import.meta.url);
      const defaultRun = await execFileAsync(process.execPath, [script.pathname], {
        env: process.env,
      });
      expect(defaultRun.stdout).toContain('"releaseGate"');
      await expect(execFileAsync(process.execPath, [script.pathname, "--require-complete"], {
        env: process.env,
      })).rejects.toMatchObject({ code: 1 });
    },
  );
});
