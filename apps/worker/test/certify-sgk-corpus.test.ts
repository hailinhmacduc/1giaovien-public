import { describe, expect, it } from "vitest";

import {
  assertExpectedAuditFingerprint,
  authorizeCorpusOperation,
  createEditionScopeHash,
  createLessonScopeHash,
  createAuditFingerprint,
  parseCorpusArgs,
} from "../scripts/certify-sgk-corpus.js";
import { parseOperatorTargetArgs } from "../src/textbooks/operator-target.js";

describe("certify SGK corpus command contract", () => {
  it("defaults read-only commands and remediation to bounded dry-run", () => {
    expect(parseCorpusArgs(["audit"])).toEqual({ command: "audit" });
    expect(parseCorpusArgs(["audit", "--require-complete"]))
      .toEqual({ command: "audit", requireComplete: true });
    expect(() => parseCorpusArgs(["audit", "--require-complete", "--require-complete"]))
      .toThrow("corpus_arguments_invalid");
    expect(parseCorpusArgs(["catalog"])).toEqual({ command: "catalog", mode: "dry-run" });
    expect(parseCorpusArgs(["remediate"])).toEqual({ command: "remediate", mode: "dry-run", limit: 25 });
    expect(parseCorpusArgs(["status"])).toEqual({ command: "status" });
  });

  it("rejects enqueue apply without the exact audit fingerprint and caps every batch", () => {
    expect(() => parseCorpusArgs(["enqueue", "--mode=apply", "--limit=25"]))
      .toThrow("enqueue_apply_requires_expected_audit_fingerprint");
    expect(() => parseCorpusArgs([
      "enqueue", "--mode=apply", "--limit=101", `--expected-audit-fingerprint=${"a".repeat(64)}`,
    ])).toThrow("corpus_limit_invalid");
    expect(parseCorpusArgs([
      "enqueue", "--mode=apply", "--limit=25", `--expected-audit-fingerprint=${"a".repeat(64)}`,
    ])).toEqual({
      command: "enqueue",
      mode: "apply",
      limit: 25,
      expectedAuditFingerprint: "a".repeat(64),
    });
  });

  it("requires an exact failed job, frozen edition scope, and audit fingerprint for an applied retry attempt", () => {
    const jobId = "33333333-3333-4333-8333-333333333333";
    const editions = ["11111111-1111-4111-8111-111111111111"];
    const scopeHash = createEditionScopeHash(editions);
    expect(parseCorpusArgs([
      "retry-failed", "--mode=dry-run", `--job-id=${jobId}`,
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`, `--expected-edition-scope-hash=${scopeHash}`,
    ])).toEqual({
      command: "retry-failed",
      mode: "dry-run",
      jobId,
      scope: "preexisting-lesson-book-without-current-human",
      editionIds: editions,
      expectedEditionScopeHash: scopeHash,
    });
    expect(() => parseCorpusArgs([
      "retry-failed", "--mode=apply", `--job-id=${jobId}`,
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`, `--expected-edition-scope-hash=${scopeHash}`,
    ])).toThrow("retry_failed_apply_requires_expected_audit_fingerprint");
    expect(() => parseCorpusArgs([
      "retry-failed", "--mode=dry-run", `--job-id=${jobId}`,
    ])).toThrow("retry_failed_requires_exact_edition_snapshot");
  });

  it("requires an exact hashed edition snapshot for the pre-existing-classification backfill", () => {
    const editions = [
      "22222222-2222-4222-8222-222222222222",
      "11111111-1111-4111-8111-111111111111",
    ];
    const scopeHash = createEditionScopeHash(editions);
    expect(parseCorpusArgs([
      "enqueue", "--mode=dry-run", "--limit=25",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
      `--expected-edition-scope-hash=${scopeHash}`,
    ])).toEqual({
      command: "enqueue",
      mode: "dry-run",
      limit: 25,
      scope: "preexisting-lesson-book-without-current-human",
      editionIds: [...editions].sort(),
      expectedEditionScopeHash: scopeHash,
    });
    expect(() => parseCorpusArgs([
      "enqueue", "--mode=dry-run",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
      `--expected-edition-scope-hash=${"a".repeat(64)}`,
    ])).toThrow("enqueue_edition_scope_hash_changed");
    expect(() => parseCorpusArgs([
      "enqueue", "--mode=dry-run",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
    ])).toThrow("enqueue_strict_scope_requires_exact_edition_snapshot");
  });

  it("requires an exact hashed lesson snapshot for an alias-scoped enqueue", () => {
    const editions = ["11111111-1111-4111-8111-111111111111"];
    const lessons = [
      "33333333-3333-4333-8333-333333333333",
      "22222222-2222-4222-8222-222222222222",
    ];
    const editionScopeHash = createEditionScopeHash(editions);
    const lessonScopeHash = createLessonScopeHash(lessons);
    expect(parseCorpusArgs([
      "enqueue", "--mode=dry-run", "--limit=2",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
      `--expected-edition-scope-hash=${editionScopeHash}`,
      `--lesson-ids=${lessons.join(",")}`,
      `--expected-lesson-scope-hash=${lessonScopeHash}`,
    ])).toEqual({
      command: "enqueue", mode: "dry-run", limit: 2,
      scope: "preexisting-lesson-book-without-current-human",
      editionIds: editions, expectedEditionScopeHash: editionScopeHash,
      lessonIds: [...lessons].sort(), expectedLessonScopeHash: lessonScopeHash,
    });
    expect(() => parseCorpusArgs([
      "enqueue", "--mode=dry-run", "--limit=2",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
      `--expected-edition-scope-hash=${editionScopeHash}`,
      `--lesson-ids=${lessons.join(",")}`,
    ])).toThrow("enqueue_lesson_scope_requires_exact_snapshot");
    expect(() => parseCorpusArgs([
      "enqueue", "--mode=dry-run", "--limit=2",
      "--scope=preexisting-lesson-book-without-current-human",
      `--edition-ids=${editions.join(",")}`,
      `--expected-edition-scope-hash=${editionScopeHash}`,
      `--lesson-ids=${lessons.join(",")}`,
      `--expected-lesson-scope-hash=${"a".repeat(64)}`,
    ])).toThrow("enqueue_lesson_scope_hash_changed");
  });

  it("rejects unknown and duplicate flags instead of silently accepting operator typos", () => {
    expect(() => parseCorpusArgs(["status", "--limit=1"])).toThrow("corpus_arguments_invalid");
    expect(() => parseCorpusArgs(["remediate", "--limit=1", "--limit=2"]))
      .toThrow("corpus_arguments_invalid");
    expect(() => parseCorpusArgs(["catalog", "--typo=value"]))
      .toThrow("catalog_arguments_invalid");
  });

  it("hashes audit objects canonically and keeps generic remediation read-only", () => {
    expect(createAuditFingerprint({ b: 2, a: { d: 4, c: 3 } }))
      .toBe(createAuditFingerprint({ a: { c: 3, d: 4 }, b: 2 }));
    expect(createAuditFingerprint({ a: 1 })).toMatch(/^[a-f0-9]{64}$/u);
    expect(() => parseCorpusArgs(["remediate", "--mode=apply"]))
      .toThrow("remediate_apply_requires_targeted_operator");
  });

  it("permits remote catalog apply only with apply authorization and exact audit/source fingerprints", () => {
    const target = parseOperatorTargetArgs([
      "--operator-target=remote", "--operator-authorization=apply",
      "--expected-db-host=10.20.30.40", "--expected-db-port=5432",
      "--expected-db-name=app", "--expected-db-user=sgk_operator",
      "--expected-db-backend-host=10.0.2.5", "--expected-db-backend-port=5432",
      "--expected-db-backend-name=app", "--expected-db-backend-user=postgres",
      "--db-tls-mode=verify-full",
    ]);
    const source = "b".repeat(64);
    expect(() => authorizeCorpusOperation(target, parseCorpusArgs([
      "catalog", "--mode=apply", "--edition-id=11111111-1111-4111-8111-111111111111",
      `--expected-source-fingerprint=${source}`,
    ]))).toThrow("operator_remote_expected_audit_fingerprint_required");
    expect(authorizeCorpusOperation(target, parseCorpusArgs([
      "catalog", "--mode=apply", "--edition-id=11111111-1111-4111-8111-111111111111",
      `--expected-source-fingerprint=${source}`, `--expected-audit-fingerprint=${"a".repeat(64)}`,
    ]))).toBeUndefined();
  });

  it("rejects a stale or forged audit fingerprint before an operator mutation", () => {
    expect(assertExpectedAuditFingerprint("a".repeat(64), "a".repeat(64))).toBeUndefined();
    expect(() => assertExpectedAuditFingerprint("a".repeat(64), "b".repeat(64)))
      .toThrow("operator_expected_audit_fingerprint_changed");
  });
});
