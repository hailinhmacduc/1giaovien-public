import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/worker/test/quality-check.int.test.ts, so
// ../../../.env resolves to the repo root. AI_PROVIDER=fake there keeps this
// deterministic and network-free (though this suite never calls the AI
// gateway — it seeds an already-generated version directly).
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { runQualityCheck } from "../src/jobs/quality-check.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by apps/worker/test/generate-lesson.int.test.ts).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

// Reuse the ai-contracts fixture plan (packages/ai-contracts/test/fixtures)
// so the test seeds real, schema-valid LessonPlanV1 content rather than a
// hand-rolled duplicate.
const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePlan = JSON.parse(
  readFileSync(
    join(__dirname, "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"),
    "utf8"
  )
);

// Reuse the same ai-contracts v2 fixture the fake adapter serves
// (packages/ai-contracts/fixtures/toan-lop12-v2.json) so this test seeds
// real, schema-valid LessonPlanV2 content rather than a hand-rolled
// duplicate. Its `plan` is the lesson content; `outline` is unused here.
const fixtureV2Plan = JSON.parse(
  readFileSync(join(__dirname, "../../../packages/ai-contracts/fixtures/toan-lop12-v2.json"), "utf8")
).plan;

/**
 * Seeds a fresh org + member + auth user + a Toán lớp 3 lesson, then
 * directly inserts an immutable `lesson_plan_versions` row whose `content`
 * is the ai-contracts fixture plan and whose `source_snapshot.sourceIds`
 * contains every `sourceId` the fixture's citations reference (so citations
 * resolve and `SOURCE_CITATION_EXISTS` scores clean). This bypasses
 * `runGeneration` entirely — the quality job only cares about an existing
 * version row, not how it got there.
 */
async function seedVersion() {
  const email = `worker_quality_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = created.user!.id;

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({ name: `Org ${email}` })
    .select("id")
    .single();
  if (orgError) throw orgError;
  const orgId = org!.id as string;

  const { error: memberError } = await admin
    .from("organization_members")
    .insert({ organization_id: orgId, user_id: userId, role: "owner" });
  if (memberError) throw memberError;

  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: orgId,
      owner_user_id: userId,
      title: fixturePlan.metadata.title,
      grade_id: fixturePlan.metadata.grade,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: fixturePlan.metadata.educationLevel,
      duration_minutes: fixturePlan.metadata.durationMinutes,
      status: "ready",
      working_revision: 1,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;
  const lessonId = lesson!.id as string;

  const sourceIds = (fixturePlan.citations as { sourceId: string }[]).map((c) => c.sourceId);
  const sourceSnapshot = { outcomeIds: [], sourceIds };

  const { data: version, error: versionError } = await admin
    .from("lesson_plan_versions")
    .insert({
      lesson_plan_id: lessonId,
      version_number: 1,
      content: fixturePlan,
      source_snapshot: sourceSnapshot,
    })
    .select("id")
    .single();
  if (versionError) throw versionError;
  const versionId = version!.id as string;

  return { orgId, userId, lessonId, versionId, sourceIds };
}

/**
 * Same shape as `seedVersion`, but seeds a `lesson-plan-v2` (Công văn 5512)
 * version instead, so `runQualityCheck`'s `schemaVersion` branch (v2 →
 * `parseLessonPlanV2` + `runDeterministicQualityV2`) is exercised
 * end-to-end, not just at the domain-rule unit level.
 */
async function seedVersionV2() {
  const email = `worker_quality_v2_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = created.user!.id;

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({ name: `Org ${email}` })
    .select("id")
    .single();
  if (orgError) throw orgError;
  const orgId = org!.id as string;

  const { error: memberError } = await admin
    .from("organization_members")
    .insert({ organization_id: orgId, user_id: userId, role: "owner" });
  if (memberError) throw memberError;

  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: orgId,
      owner_user_id: userId,
      title: fixtureV2Plan.metadata.title,
      grade_id: fixtureV2Plan.metadata.grade,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: fixtureV2Plan.metadata.educationLevel,
      duration_minutes: fixtureV2Plan.metadata.durationMinutes,
      status: "ready",
      working_revision: 1,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;
  const lessonId = lesson!.id as string;

  const sourceIds = (fixtureV2Plan.citations as { sourceId: string }[]).map((c) => c.sourceId);
  const sourceSnapshot = { outcomeIds: [], sourceIds };

  const { data: version, error: versionError } = await admin
    .from("lesson_plan_versions")
    .insert({
      lesson_plan_id: lessonId,
      version_number: 1,
      content: fixtureV2Plan,
      source_snapshot: sourceSnapshot,
    })
    .select("id")
    .single();
  if (versionError) throw versionError;
  const versionId = version!.id as string;

  return { orgId, userId, lessonId, versionId, sourceIds };
}

describe("runQualityCheck", () => {
  it("creates exactly one quality_checks row with a numeric score and persists its issues", async () => {
    const seed = await seedVersion();

    await runQualityCheck({ versionId: seed.versionId });

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id, score, breakdown")
      .eq("lesson_plan_version_id", seed.versionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(1);

    const check = checks![0]!;
    expect(typeof check.score).toBe("number");
    expect(check.score).toBeGreaterThanOrEqual(0);
    expect(check.score).toBeLessThanOrEqual(100);
    expect(check.breakdown).toBeTruthy();

    // The fixture plan is clean (durations sum correctly, every activity has
    // its required fields, every citation resolves within the snapshot), so
    // it should score perfectly with no issues persisted.
    expect(check.score).toBe(100);

    const { data: issues, error: issuesError } = await admin
      .from("quality_issues")
      .select("id")
      .eq("quality_check_id", check.id);
    if (issuesError) throw issuesError;
    expect(issues?.length).toBe(0);
  });

  it("flags an issue and persists it when a citation's source is not in the snapshot", async () => {
    const seed = await seedVersion();

    // A second version for the same lesson whose source_snapshot omits the
    // fixture's cited sourceId, so SOURCE_CITATION_EXISTS fires and an issue
    // row gets persisted to assert against.
    const { data: brokenVersion, error: brokenErr } = await admin
      .from("lesson_plan_versions")
      .insert({
        lesson_plan_id: seed.lessonId,
        version_number: 2,
        content: fixturePlan,
        source_snapshot: { outcomeIds: [], sourceIds: [] }, // no known sources
      })
      .select("id")
      .single();
    if (brokenErr) throw brokenErr;
    const brokenVersionId = brokenVersion!.id as string;

    await runQualityCheck({ versionId: brokenVersionId });

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id, score")
      .eq("lesson_plan_version_id", brokenVersionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(1);
    expect(checks![0]!.score).toBeLessThan(100);

    const { data: issues, error: issuesError } = await admin
      .from("quality_issues")
      .select("rule_key, severity, target_path, message_vi, rationale_vi")
      .eq("quality_check_id", checks![0]!.id);
    if (issuesError) throw issuesError;
    expect(issues?.some((i) => i.rule_key === "SOURCE_CITATION_EXISTS")).toBe(true);
  });

  it("running it twice does not create a duplicate check for the version", async () => {
    const seed = await seedVersion();

    await runQualityCheck({ versionId: seed.versionId });
    await runQualityCheck({ versionId: seed.versionId });

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id")
      .eq("lesson_plan_version_id", seed.versionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(1);
  });

  it("throws (and writes no check) when the version content fails LessonPlanV1 validation", async () => {
    const seed = await seedVersion();

    const { data: badVersion, error: badErr } = await admin
      .from("lesson_plan_versions")
      .insert({
        lesson_plan_id: seed.lessonId,
        version_number: 3,
        content: { not: "a valid lesson plan" },
        source_snapshot: { outcomeIds: [], sourceIds: [] },
      })
      .select("id")
      .single();
    if (badErr) throw badErr;
    const badVersionId = badVersion!.id as string;

    await expect(runQualityCheck({ versionId: badVersionId })).rejects.toThrow();

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id")
      .eq("lesson_plan_version_id", badVersionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(0);
  });

  it("creates a quality_checks row scored 100 for a clean lesson-plan-v2 version", async () => {
    const seed = await seedVersionV2();

    await runQualityCheck({ versionId: seed.versionId });

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id, score, breakdown")
      .eq("lesson_plan_version_id", seed.versionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(1);

    const check = checks![0]!;
    expect(typeof check.score).toBe("number");
    expect(check.breakdown).toBeTruthy();

    // The v2 fixture is clean (durations sum to 40, every activity has its
    // organization steps, every citation resolves), so it should score
    // perfectly with no issues persisted — same as the v1 clean case above.
    expect(check.score).toBe(100);

    const { data: issues, error: issuesError } = await admin
      .from("quality_issues")
      .select("id")
      .eq("quality_check_id", check.id);
    if (issuesError) throw issuesError;
    expect(issues?.length).toBe(0);
  });

  it("rejects a grounded v2 version whose citation no longer matches the frozen SGK evidence", async () => {
    const seed = await seedVersionV2();
    const sourceId = "00000000-0000-0000-0000-000000000012";
    const chunkId = "00000000-0000-0000-0000-000000000013";
    const content = structuredClone(fixtureV2Plan);
    content.citations = [
      {
        ref: "T1",
        // This UUID is deliberately different from the frozen snapshot below.
        sourceId: "00000000-0000-0000-0000-000000000099",
        chunkId,
        pageStart: 12,
        pageEnd: 12,
      },
    ];
    content.activities = content.activities.map((activity: { phase: string; sourceRefs: string[] }) => ({
      ...activity,
      sourceRefs: activity.phase === "hinh_thanh" ? ["T1"] : [],
    }));

    const { data: badVersion, error: badErr } = await admin
      .from("lesson_plan_versions")
      .insert({
        lesson_plan_id: seed.lessonId,
        version_number: 2,
        content,
        source_snapshot: {
          outcomeIds: [],
          sourceIds: [sourceId],
          grounding: {
            schemaVersion: "grounding-pack-v1",
            evidence: [
              {
                ref: "T1",
                kind: "text",
                sourceId,
                chunkId,
                assetId: null,
                editionId: "00000000-0000-0000-0000-000000000014",
                pageStart: 12,
                pageEnd: 12,
                contentHash: "a".repeat(64),
              },
            ],
          },
        },
      })
      .select("id")
      .single();
    if (badErr) throw badErr;
    const badVersionId = badVersion!.id as string;

    await expect(runQualityCheck({ versionId: badVersionId })).rejects.toThrow("grounded");

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id")
      .eq("lesson_plan_version_id", badVersionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(0);
  });

  it("throws (and writes no check) when a lesson-plan-v2 version's content fails LessonPlanV2 validation", async () => {
    const seed = await seedVersionV2();

    const { data: badVersion, error: badErr } = await admin
      .from("lesson_plan_versions")
      .insert({
        lesson_plan_id: seed.lessonId,
        version_number: 2,
        // `schemaVersion` alone routes runQualityCheck into the v2 branch;
        // everything else is missing, so parseLessonPlanV2 must fail it.
        content: { schemaVersion: "lesson-plan-v2", not: "a valid v2 lesson plan" },
        source_snapshot: { outcomeIds: [], sourceIds: [] },
      })
      .select("id")
      .single();
    if (badErr) throw badErr;
    const badVersionId = badVersion!.id as string;

    await expect(runQualityCheck({ versionId: badVersionId })).rejects.toThrow();

    const { data: checks, error: checksError } = await admin
      .from("quality_checks")
      .select("id")
      .eq("lesson_plan_version_id", badVersionId);
    if (checksError) throw checksError;
    expect(checks?.length).toBe(0);
  });
});
