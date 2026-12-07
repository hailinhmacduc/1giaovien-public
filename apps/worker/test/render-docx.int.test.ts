import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/worker/test/render-docx.int.test.ts, so
// ../../../.env resolves to the repo root. AI_PROVIDER is irrelevant here —
// this suite never calls the AI gateway, it seeds an already-generated
// version directly (same pattern as quality-check.int.test.ts).
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import JSZip from "jszip";
import { renderDocx } from "../src/jobs/render-docx.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, service, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by generate-lesson.int.test.ts / quality-check.int.test.ts).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

// Reuse the ai-contracts fixture plan so the test seeds real, schema-valid
// LessonPlanV1 content rather than a hand-rolled duplicate.
const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePlan = JSON.parse(
  readFileSync(
    join(__dirname, "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"),
    "utf8"
  )
);

/**
 * Seeds a fresh org + member + auth user (+ a teacher_profiles row, so the
 * render job's header has a school/teacher line to assert on) + a Toán lớp 3
 * lesson + an immutable `lesson_plan_versions` row (the fixture plan) + a
 * `pending` `artifacts` row. Returns everything `renderDocx` needs.
 */
async function seedArtifact() {
  const email = `worker_render_${Date.now()}_${Math.random().toString(36).slice(2)}@t.test`;
  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (userError) throw userError;
  const userId = created.user!.id;

  const schoolName = "Trường Tiểu học Kim Đồng";
  const teacherName = "Nguyễn Thị Lan";
  const { error: profileError } = await admin
    .from("teacher_profiles")
    .insert({ user_id: userId, full_name: teacherName, school: schoolName });
  if (profileError) throw profileError;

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

  const { data: version, error: versionError } = await admin
    .from("lesson_plan_versions")
    .insert({
      lesson_plan_id: lessonId,
      version_number: 1,
      content: fixturePlan,
      source_snapshot: {},
    })
    .select("id")
    .single();
  if (versionError) throw versionError;
  const versionId = version!.id as string;

  const { data: artifact, error: artifactError } = await admin
    .from("artifacts")
    .insert({
      organization_id: orgId,
      lesson_plan_version_id: versionId,
      type: "docx",
      status: "pending",
    })
    .select("id")
    .single();
  if (artifactError) throw artifactError;
  const artifactId = artifact!.id as string;

  return { orgId, userId, lessonId, versionId, artifactId, schoolName, teacherName };
}

describe("renderDocx", () => {
  it("renders a .docx to private storage, containing Vietnamese text and a table, and marks the artifact ready", async () => {
    const seed = await seedArtifact();

    await renderDocx({ artifactId: seed.artifactId, versionId: seed.versionId });

    const { data: artifactRow, error: artifactErr } = await admin
      .from("artifacts")
      .select("status, storage_path")
      .eq("id", seed.artifactId)
      .single();
    if (artifactErr) throw artifactErr;
    expect(artifactRow!.status).toBe("ready");
    expect(artifactRow!.storage_path).toBe(`${seed.orgId}/${seed.artifactId}.docx`);

    const { data: downloaded, error: downloadErr } = await admin.storage
      .from("artifacts")
      .download(artifactRow!.storage_path as string);
    if (downloadErr) throw downloadErr;
    expect(downloaded).toBeTruthy();

    const arrayBuffer = await downloaded!.arrayBuffer();
    const zip = await JSZip.loadAsync(arrayBuffer);
    const documentXmlFile = zip.file("word/document.xml");
    expect(documentXmlFile).toBeTruthy();
    const documentXml = await documentXmlFile!.async("text");

    // Vietnamese strings from the fixture plan survive intact.
    expect(documentXml).toContain(fixturePlan.metadata.title);
    expect(documentXml).toContain(fixturePlan.objectives[0].text);
    expect(documentXml).toContain(fixturePlan.activities[0].teacherActions[0]);
    // Header metadata (school/teacher, not part of the plan itself).
    expect(documentXml).toContain(seed.schoolName);
    expect(documentXml).toContain(seed.teacherName);

    // At least one real DOCX table (section III renders one per activity).
    expect(documentXml).toContain("<w:tbl>");
  });

  it("marks the artifact failed (and does not upload anything) when the version content is not a valid LessonPlanV1", async () => {
    const seed = await seedArtifact();

    const { data: badVersion, error: badErr } = await admin
      .from("lesson_plan_versions")
      .insert({
        lesson_plan_id: seed.lessonId,
        version_number: 2,
        content: { not: "a valid lesson plan" },
        source_snapshot: {},
      })
      .select("id")
      .single();
    if (badErr) throw badErr;
    const badVersionId = badVersion!.id as string;

    const { data: badArtifact, error: badArtifactErr } = await admin
      .from("artifacts")
      .insert({
        organization_id: seed.orgId,
        lesson_plan_version_id: badVersionId,
        type: "docx",
        status: "pending",
      })
      .select("id")
      .single();
    if (badArtifactErr) throw badArtifactErr;
    const badArtifactId = badArtifact!.id as string;

    await expect(renderDocx({ artifactId: badArtifactId, versionId: badVersionId })).rejects.toThrow();

    const { data: artifactRow, error: artifactErr } = await admin
      .from("artifacts")
      .select("status, storage_path")
      .eq("id", badArtifactId)
      .single();
    if (artifactErr) throw artifactErr;
    expect(artifactRow!.status).toBe("failed");
    expect(artifactRow!.storage_path).toBeNull();
  });
});
