import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/worker/test/generate-lesson.int.test.ts, so
// ../../../.env resolves to the repo root. AI_PROVIDER=fake there makes
// generation deterministic and network-free.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { parseLessonPlanV2 } from "@soanday/ai-contracts";
import type { GroundingPackV1 } from "@soanday/domain";
import { runGeneration } from "../src/jobs/generate-lesson.js";
import { persistCompletedVersion } from "../src/persistence.js";
import { closeGenerationQueues } from "../src/queues.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql.
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const TEST_TEXTBOOK_SCOPE = {
  gradeId: 3,
  subjectId: TOAN_SUBJECT_ID,
  editionId: "22222222-2222-4222-8222-222222222222",
  textbookLessonId: "33333333-3333-4333-8333-333333333333",
} as const;
const TEST_GROUNDING_PACK: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope: TEST_TEXTBOOK_SCOPE,
  textbookLabel: "Toán 3 – Bài kiểm thử",
  lessonTitle: "Phép cộng trong phạm vi 1000",
  pageStart: 1,
  pageEnd: 2,
  evidence: [{
    ref: "T1",
    kind: "formula",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: null,
    assetId: "55555555-5555-4555-8555-555555555555",
    editionId: TEST_TEXTBOOK_SCOPE.editionId,
    pageStart: 1,
    pageEnd: 2,
    contentHash: "a".repeat(64),
    headingPath: ["Bài kiểm thử"],
    text: "S = a + b",
    label: "Công thức SGK kiểm thử",
    caption: null,
  }],
};

function runGroundedGeneration(job: Parameters<typeof runGeneration>[0]) {
  return runGeneration(job, {
    retrieveGroundingPack: async () => TEST_GROUNDING_PACK,
    enqueueQuality: async () => undefined,
  });
}

/**
 * Seeds a fresh org + member + auth user + a Toán lớp 3 draft (duration 40)
 * whose `input_config.outcomeIds` references a couple of the seeded grade-3
 * Toán outcomes, plus a matching `queued` generation_runs row. Returns the
 * ids `runGeneration` needs in its job payload.
 */
async function seedDraft() {
  const email = `worker_gen_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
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

  // The seeded outcome ids are generated (gen_random_uuid), so fetch the real
  // ones for grade 3 Toán rather than hardcoding.
  const { data: outcomes, error: outcomeError } = await admin
    .from("curriculum_outcomes")
    .select("id")
    .eq("grade_id", 3)
    .eq("subject_id", TOAN_SUBJECT_ID);
  if (outcomeError) throw outcomeError;
  const outcomeIds = (outcomes ?? []).map((o) => o.id as string);
  expect(outcomeIds.length).toBeGreaterThan(0);

  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: orgId,
      owner_user_id: userId,
      title: "Phép cộng trong phạm vi 1000",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "generating",
      input_config: {
        topicMode: "free_topic",
        topic: "Phép cộng",
        outcomeIds,
        textbookScope: TEST_TEXTBOOK_SCOPE,
      },
      working_revision: 0,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;
  const lessonId = lesson!.id as string;

  const idempotencyKey = `worker-key-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const { data: run, error: runError } = await admin
    .from("generation_runs")
    .insert({
      organization_id: orgId,
      lesson_plan_id: lessonId,
      user_id: userId,
      run_type: "lesson_generate",
      status: "queued",
      stage: "queued",
      idempotency_key: idempotencyKey,
    })
    .select("id")
    .single();
  if (runError) throw runError;
  const runId = run!.id as string;

  return { orgId, userId, lessonId, runId, idempotencyKey, outcomeIds };
}

describe("runGeneration", () => {
  afterAll(async () => {
    await closeGenerationQueues();
  });

  it("produces version 1 with schema-valid content, completed run, ready lesson", async () => {
    const seed = await seedDraft();

    await runGroundedGeneration({
      jobId: seed.runId,
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey: seed.idempotencyKey,
    });

    const { data: versions } = await admin
      .from("lesson_plan_versions")
      .select("*")
      .eq("lesson_plan_id", seed.lessonId);
    expect(versions?.length).toBe(1);
    expect(versions![0]!.version_number).toBe(1);
    expect(versions![0]!.created_by_run_id).toBe(seed.runId);
    const parsed = parseLessonPlanV2(versions![0]!.content);
    expect(parsed.ok).toBe(true);

    // Every source identity is frozen from the trusted grounding pack; the
    // model cannot enlarge the snapshot through its citations.
    const snapshot = versions![0]!.source_snapshot as {
      outcomeIds: string[];
      sourceIds: string[];
      grounding: { evidence: Array<{ ref: string; sourceId: string }> };
    };
    expect(new Set(snapshot.outcomeIds)).toEqual(new Set(seed.outcomeIds));
    expect(snapshot.grounding.evidence).toEqual([
      expect.objectContaining({ ref: "T1", sourceId: TEST_GROUNDING_PACK.evidence[0]!.sourceId }),
    ]);
    if (parsed.ok) {
      for (const c of parsed.value.citations) {
        expect(snapshot.sourceIds).toContain(c.sourceId);
      }
    }

    const { data: run } = await admin
      .from("generation_runs")
      .select("status, stage, error_code")
      .eq("id", seed.runId)
      .single();
    expect(run!.status).toBe("completed");
    expect(run!.stage).toBe("completed");

    const { data: lesson } = await admin
      .from("lesson_plans")
      .select("status, working_revision, working_schema_version, current_version_id")
      .eq("id", seed.lessonId)
      .single();
    expect(lesson!.status).toBe("ready");
    expect(lesson!.working_revision).toBe(1);
    expect(lesson!.working_schema_version).toBe("lesson-plan-v2");
    expect(lesson!.current_version_id).toBe(versions![0]!.id);
  });

  it("running the same job twice does not create a duplicate completed version", async () => {
    const seed = await seedDraft();
    const job = {
      jobId: seed.runId,
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey: seed.idempotencyKey,
    };

    await runGroundedGeneration(job);
    await runGroundedGeneration(job);

    const { data: versions } = await admin
      .from("lesson_plan_versions")
      .select("id, version_number")
      .eq("lesson_plan_id", seed.lessonId);
    expect(versions?.length).toBe(1);
    expect(versions![0]!.version_number).toBe(1);

    const { data: lesson } = await admin
      .from("lesson_plans")
      .select("working_revision")
      .eq("id", seed.lessonId)
      .single();
    // The second run short-circuits on the already-completed run, so the
    // revision is bumped exactly once.
    expect(lesson!.working_revision).toBe(1);
  });

  it("does not let selected private materials replace the strict SGK evidence pack", async () => {
    const seed = await seedDraft();
    const materialId = crypto.randomUUID();
    const { error: materialError } = await admin.from("source_documents").insert({
      id: materialId,
      organization_id: seed.orgId,
      uploaded_by_user_id: seed.userId,
      filename: "nguon-pham-cong.pdf",
      mime_type: "application/pdf",
      size_bytes: 12,
      storage_path: `${seed.orgId}/${materialId}/nguon-pham-cong.pdf`,
      status: "ready",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      extracted_text: "Phép cộng trong phạm vi 1000",
    });
    if (materialError) throw materialError;
    const { error: chunkError } = await admin.from("source_chunks").insert({ source_document_id: materialId, chunk_index: 0, text: "Phép cộng trong phạm vi 1000" });
    if (chunkError) throw chunkError;
    const { error: updateError } = await admin.from("lesson_plans").update({ input_config: { topicMode: "free_topic", topic: "Phép cộng", outcomeIds: seed.outcomeIds, sourceDocumentIds: [materialId], textbookScope: TEST_TEXTBOOK_SCOPE } }).eq("id", seed.lessonId);
    if (updateError) throw updateError;

    await runGroundedGeneration({ jobId: seed.runId, organizationId: seed.orgId, userId: seed.userId, lessonPlanId: seed.lessonId, idempotencyKey: seed.idempotencyKey });
    const { data: version, error: versionError } = await admin.from("lesson_plan_versions").select("source_snapshot").eq("lesson_plan_id", seed.lessonId).single();
    if (versionError) throw versionError;
    const snapshot = version!.source_snapshot as { sourceIds: string[]; grounding: unknown };
    expect(snapshot.sourceIds).not.toContain(materialId);
    expect(snapshot.grounding).toBeTruthy();
  });

  it("does not let selected private materials bypass unavailable SGK evidence", async () => {
    const seed = await seedDraft();
    const sourceDocumentIds = Array.from(
      { length: 13 },
      () => crypto.randomUUID(),
    );
    const { error: updateError } = await admin.from("lesson_plans").update({
      input_config: {
        topicMode: "free_topic",
        topic: "Phép cộng",
        outcomeIds: seed.outcomeIds,
        sourceDocumentIds,
      },
    }).eq("id", seed.lessonId);
    if (updateError) throw updateError;

    await expect(runGeneration({
      jobId: seed.runId,
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey: seed.idempotencyKey,
    })).rejects.toMatchObject({ code: "needs_sgk_source" });

    const { data: run, error: runError } = await admin
      .from("generation_runs")
      .select("status, stage, error_code")
      .eq("id", seed.runId)
      .single();
    if (runError) throw runError;
    expect(run).toEqual({
      status: "failed",
      stage: "failed",
      error_code: "needs_sgk_source",
    });
  });

  it("persistCompletedVersion is idempotent on runId and self-heals lesson state", async () => {
    // Exercises the persistence guard directly (runGeneration's own completed
    // short-circuit would otherwise mask it): a retry after a post-commit
    // failure must not create a second version and must restore lesson state.
    const seed = await seedDraft();
    const content = { schemaVersion: "lesson-plan-v1", marker: "persist-idempotency" };
    const sourceSnapshot = { outcomeIds: [], sourceIds: [] };

    const first = await persistCompletedVersion({
      lessonPlanId: seed.lessonId,
      runId: seed.runId,
      content,
      sourceSnapshot,
    });

    // Simulate a failure that happened AFTER the first commit: the lesson got
    // knocked into `failed` with its current_version_id cleared.
    await admin
      .from("lesson_plans")
      .update({ status: "failed", current_version_id: null })
      .eq("id", seed.lessonId);

    // The retry (same runId) hits the idempotency guard.
    const second = await persistCompletedVersion({
      lessonPlanId: seed.lessonId,
      runId: seed.runId,
      content,
      sourceSnapshot,
    });
    expect(second.versionId).toBe(first.versionId);

    const { data: versions } = await admin
      .from("lesson_plan_versions")
      .select("id")
      .eq("lesson_plan_id", seed.lessonId);
    expect(versions?.length).toBe(1);

    // Self-heal: the lesson reflects the committed version again.
    const { data: lesson } = await admin
      .from("lesson_plans")
      .select("status, current_version_id")
      .eq("id", seed.lessonId)
      .single();
    expect(lesson!.status).toBe("ready");
    expect(lesson!.current_version_id).toBe(first.versionId);
  });

  it("self-heal is monotonic: an old run's retry never regresses current_version_id past a newer version", async () => {
    // seedDraft creates one run (= run A). Add a second run (= run B) for the
    // same lesson so each version has a distinct created_by_run_id.
    const seed = await seedDraft();
    const runAId = seed.runId;

    const { data: runB, error: runBErr } = await admin
      .from("generation_runs")
      .insert({
        organization_id: seed.orgId,
        lesson_plan_id: seed.lessonId,
        user_id: seed.userId,
        run_type: "lesson_generate",
        status: "queued",
        stage: "queued",
        idempotency_key: `worker-key-B-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      })
      .select("id")
      .single();
    if (runBErr) throw runBErr;
    const runBId = runB!.id as string;

    const snapshot = { outcomeIds: [], sourceIds: [] };

    // Run A commits version 1.
    const a = await persistCompletedVersion({
      lessonPlanId: seed.lessonId,
      runId: runAId,
      content: { schemaVersion: "lesson-plan-v1", marker: "A-v1" },
      sourceSnapshot: snapshot,
    });
    // Run B commits version 2 → current_version_id now points at v2.
    const b = await persistCompletedVersion({
      lessonPlanId: seed.lessonId,
      runId: runBId,
      content: { schemaVersion: "lesson-plan-v1", marker: "B-v2" },
      sourceSnapshot: snapshot,
    });

    // Now the OLD run A retries (self-heal). It must NOT regress the pointer.
    const aRetry = await persistCompletedVersion({
      lessonPlanId: seed.lessonId,
      runId: runAId,
      content: { schemaVersion: "lesson-plan-v1", marker: "A-v1" },
      sourceSnapshot: snapshot,
    });
    expect(aRetry.versionId).toBe(a.versionId);

    const { data: versions } = await admin
      .from("lesson_plan_versions")
      .select("id, version_number")
      .eq("lesson_plan_id", seed.lessonId)
      .order("version_number", { ascending: true });
    expect(versions?.length).toBe(2);

    const { data: lesson } = await admin
      .from("lesson_plans")
      .select("status, current_version_id")
      .eq("id", seed.lessonId)
      .single();
    expect(lesson!.status).toBe("ready");
    // Still points at run B's version 2, NOT regressed to run A's version 1.
    expect(lesson!.current_version_id).toBe(b.versionId);
  });
});
