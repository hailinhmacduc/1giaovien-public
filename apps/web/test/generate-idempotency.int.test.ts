import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/generate-idempotency.int.test.ts, so
// ../../../.env resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect, afterAll } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { startGeneration } from "../lib/lessons/start-generation.js";
import { generateQueue, closeQueues } from "../lib/queue.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by apps/web/test/create-draft.int.test.ts).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

async function seedDraft() {
  const email = `gen_idem_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({ name: `Org ${email}` })
    .select()
    .single();
  if (orgError) throw orgError;

  const { error: memberError } = await admin
    .from("organization_members")
    .insert({ organization_id: org!.id, user_id: userId, role: "owner" });
  if (memberError) throw memberError;

  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: org!.id,
      owner_user_id: userId,
      title: "Phép cộng trong phạm vi 1000",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "draft",
      input_config: { topicMode: "free_topic", topic: "Phép cộng", outcomeIds: [] },
      working_revision: 0,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;

  return { orgId: org!.id as string, userId, lessonId: lesson!.id as string };
}

describe("startGeneration idempotency", () => {
  afterAll(async () => {
    await closeQueues();
  });

  it("returns the same jobId and creates exactly one generation_runs row for the same idempotency key", async () => {
    const seed = await seedDraft();
    const idempotencyKey = `key-${Date.now()}-a`;

    const first = await startGeneration(admin, generateQueue(), {
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey,
    });
    const second = await startGeneration(admin, generateQueue(), {
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey,
    });

    expect(second.jobId).toBe(first.jobId);

    const { data: runs, error } = await admin
      .from("generation_runs")
      .select("id")
      .eq("organization_id", seed.orgId)
      .eq("idempotency_key", idempotencyKey);
    expect(error).toBeNull();
    expect(runs?.length).toBe(1);
    expect(runs?.[0]?.id).toBe(first.jobId);

    const { data: lesson } = await admin
      .from("lesson_plans")
      .select("status")
      .eq("id", seed.lessonId)
      .single();
    expect(lesson?.status).toBe("generating");

    const queued = await generateQueue().getJob(first.jobId);
    expect(queued?.opts.attempts).toBe(3);
    expect(queued?.opts.backoff).toEqual({ type: "exponential", delay: 5_000 });
  });

  it("creates a different generation_runs row for a different idempotency key", async () => {
    const seed = await seedDraft();

    const a = await startGeneration(admin, generateQueue(), {
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey: `key-${Date.now()}-b1`,
    });
    const b = await startGeneration(admin, generateQueue(), {
      organizationId: seed.orgId,
      userId: seed.userId,
      lessonPlanId: seed.lessonId,
      idempotencyKey: `key-${Date.now()}-b2`,
    });

    expect(a.jobId).not.toBe(b.jobId);

    const { data: runs, error } = await admin
      .from("generation_runs")
      .select("id")
      .eq("organization_id", seed.orgId);
    expect(error).toBeNull();
    expect(runs?.length).toBe(2);
  });

  it("two concurrent calls for the same key race safely: one row, same jobId, exactly one BullMQ job", async () => {
    const seed = await seedDraft();
    const idempotencyKey = `key-${Date.now()}-race`;

    const [a, b] = await Promise.all([
      startGeneration(admin, generateQueue(), {
        organizationId: seed.orgId,
        userId: seed.userId,
        lessonPlanId: seed.lessonId,
        idempotencyKey,
      }),
      startGeneration(admin, generateQueue(), {
        organizationId: seed.orgId,
        userId: seed.userId,
        lessonPlanId: seed.lessonId,
        idempotencyKey,
      }),
    ]);

    // Both callers must agree on the same run — the 23505 race branch
    // resolves to the same jobId as the winning insert.
    expect(a.jobId).toBe(b.jobId);

    const { data: runs, error } = await admin
      .from("generation_runs")
      .select("id")
      .eq("organization_id", seed.orgId)
      .eq("idempotency_key", idempotencyKey);
    expect(error).toBeNull();
    expect(runs?.length).toBe(1);
    expect(runs?.[0]?.id).toBe(a.jobId);

    // Stable jobId = runId means the queue never accumulates a duplicate
    // job for this run, even though two callers both tried to enqueue it.
    const queue = generateQueue();
    const job = await queue.getJob(a.jobId);
    expect(job).toBeTruthy();
    expect(job?.id).toBe(a.jobId);

    const pending = await queue.getJobs(["waiting", "active", "delayed"]);
    const matchingThisRun = pending.filter((j) => j.id === a.jobId);
    expect(matchingThisRun.length).toBe(1);

    await job?.remove();
  });
});
