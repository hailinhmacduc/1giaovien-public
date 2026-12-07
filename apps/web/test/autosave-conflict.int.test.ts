import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/autosave-conflict.int.test.ts, so
// ../../../.env resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  saveWorkingContent,
  InvalidWorkingContentError,
  LessonPlanNotFoundError,
} from "../lib/lessons/save-working-content.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by apps/web/test/create-draft.int.test.ts).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

// Reuse the ai-contracts fixture (same pattern as
// packages/domain/test/normalize.test.ts) rather than duplicating a sample
// lesson plan here.
const __dirname = dirname(fileURLToPath(import.meta.url));
const sampleLessonPlan = JSON.parse(
  readFileSync(join(__dirname, "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8")
);

async function makeTeacher(email: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;
  const { data: org } = await admin.from("organizations").insert({ name: `Org ${email}` }).select().single();
  await admin.from("organization_members").insert({ organization_id: org!.id, user_id: userId, role: "owner" });
  const client = createClient(url, anon, { auth: { persistSession: false } });
  await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  return { userId, orgId: org!.id as string, client };
}

/** Seeds a draft lesson owned by `orgId`/`userId` with known working content + revision. */
async function seedLesson(orgId: string, userId: string, workingContent: unknown, workingRevision: number) {
  const { data, error } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: orgId,
      owner_user_id: userId,
      title: "Autosave conflict fixture",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "draft",
      working_content: workingContent,
      working_revision: workingRevision,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data!.id as string;
}

async function readWorkingContent(lessonPlanId: string) {
  const { data, error } = await admin
    .from("lesson_plans")
    .select("working_content, working_revision")
    .eq("id", lessonPlanId)
    .single();
  if (error) throw error;
  return { content: data!.working_content, revision: data!.working_revision as number };
}

describe("saveWorkingContent — optimistic revision conflict", () => {
  it("matching expectedRevision saves and increments the revision", async () => {
    const teacher = await makeTeacher(`autosave_ok_${Date.now()}@t.test`);
    const original = structuredClone(sampleLessonPlan);
    original.metadata.title = "Original autosave content";
    const R = 3;
    const lessonPlanId = await seedLesson(teacher.orgId, teacher.userId, original, R);

    const updated = structuredClone(sampleLessonPlan);
    updated.metadata.title = "Updated by first PATCH";

    const result = await saveWorkingContent(teacher.client, {
      lessonPlanId,
      expectedRevision: R,
      content: updated,
    });

    expect(result).toEqual({ ok: true, revision: R + 1 });

    const stored = await readWorkingContent(lessonPlanId);
    expect(stored.revision).toBe(R + 1);
    expect((stored.content as typeof updated).metadata.title).toBe("Updated by first PATCH");
  });

  it("a stale expectedRevision returns a conflict with the current revision and does NOT overwrite the prior save", async () => {
    const teacher = await makeTeacher(`autosave_conflict_${Date.now()}@t.test`);
    const original = structuredClone(sampleLessonPlan);
    original.metadata.title = "Original autosave content";
    const R = 3;
    const lessonPlanId = await seedLesson(teacher.orgId, teacher.userId, original, R);

    // (a) First save at the correct revision succeeds.
    const firstSave = structuredClone(sampleLessonPlan);
    firstSave.metadata.title = "Saved by first PATCH";
    const first = await saveWorkingContent(teacher.client, {
      lessonPlanId,
      expectedRevision: R,
      content: firstSave,
    });
    expect(first).toEqual({ ok: true, revision: R + 1 });

    // (b) Second save reuses the now-stale expectedRevision = R.
    const staleAttempt = structuredClone(sampleLessonPlan);
    staleAttempt.metadata.title = "Should never be persisted";
    const second = await saveWorkingContent(teacher.client, {
      lessonPlanId,
      expectedRevision: R,
      content: staleAttempt,
    });

    expect(second).toEqual({ ok: false, currentRevision: R + 1 });

    // The stale write must not have overwritten the first save.
    const stored = await readWorkingContent(lessonPlanId);
    expect(stored.revision).toBe(R + 1);
    expect((stored.content as typeof firstSave).metadata.title).toBe("Saved by first PATCH");
  });

  it("a different tenant's member cannot save (RLS blocks the update — no access, not a conflict)", async () => {
    const owner = await makeTeacher(`autosave_owner_${Date.now()}@t.test`);
    const intruder = await makeTeacher(`autosave_intruder_${Date.now()}@t.test`);
    const original = structuredClone(sampleLessonPlan);
    original.metadata.title = "Owner's content";
    const R = 0;
    const lessonPlanId = await seedLesson(owner.orgId, owner.userId, original, R);

    const malicious = structuredClone(sampleLessonPlan);
    malicious.metadata.title = "Intruder's content";

    await expect(
      saveWorkingContent(intruder.client, { lessonPlanId, expectedRevision: R, content: malicious })
    ).rejects.toBeInstanceOf(LessonPlanNotFoundError);

    // No row was updated: content and revision are exactly as seeded.
    const stored = await readWorkingContent(lessonPlanId);
    expect(stored.revision).toBe(R);
    expect((stored.content as typeof original).metadata.title).toBe("Owner's content");
  });

  it("invalid content is rejected before any write, leaving the row untouched", async () => {
    const teacher = await makeTeacher(`autosave_invalid_${Date.now()}@t.test`);
    const original = structuredClone(sampleLessonPlan);
    original.metadata.title = "Untouched content";
    const R = 0;
    const lessonPlanId = await seedLesson(teacher.orgId, teacher.userId, original, R);

    await expect(
      saveWorkingContent(teacher.client, { lessonPlanId, expectedRevision: R, content: { not: "a lesson plan" } })
    ).rejects.toBeInstanceOf(InvalidWorkingContentError);

    const stored = await readWorkingContent(lessonPlanId);
    expect(stored.revision).toBe(R);
    expect((stored.content as typeof original).metadata.title).toBe("Untouched content");
  });
});
