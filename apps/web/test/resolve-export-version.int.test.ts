import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/resolve-export-version.int.test.ts, so
// ../../../.env resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { normalizeLessonPlan } from "@soanday/domain";
import { resolveExportVersionId, NoContentToExportError } from "../lib/lessons/resolve-export-version.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

// Grade 3 → Toán, matching the seeded subject id in packages/db/seed.sql
// (same constant used by apps/web/test/create-draft.int.test.ts and
// apps/web/test/autosave-conflict.int.test.ts).
const TOAN_SUBJECT_ID = "11111111-1111-1111-1111-111111111111";

// Reuse the ai-contracts fixture (same pattern as the other int tests) rather
// than duplicating a sample lesson plan here.
const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePlan = normalizeLessonPlan(
  JSON.parse(readFileSync(join(__dirname, "../../../packages/ai-contracts/test/fixtures/lesson_plan_example.json"), "utf8"))
);

// Inline v2 (Công văn 5512 / KHBD) fixture — mirrors the sample in
// apps/web/test/lesson-editor.test.tsx / lesson-document-preview-v2.test.tsx,
// since ai-contracts doesn't have a shared JSON fixture file for v2 yet.
const v2FixturePlan = normalizeLessonPlan({
  schemaVersion: "lesson-plan-v2",
  metadata: { title: "Phép cộng trong phạm vi 100", grade: 3, subject: "Toán", durationMinutes: 40 },
  objectives: {
    knowledge: ["Nhận biết phép cộng có nhớ trong phạm vi 100."],
    competencies: {
      general: [{ name: "Tự chủ và tự học", text: "Tự giác hoàn thành nhiệm vụ học tập." }],
      specific: [{ name: "Tư duy và lập luận toán học", text: "Giải thích được cách đặt tính." }],
    },
    qualities: [{ name: "Chăm chỉ", text: "Tích cực tham gia hoạt động học tập." }],
  },
  materials: { teacher: ["Bảng phụ"], students: ["Sách giáo khoa"] },
  activities: [
    {
      id: "hd1",
      title: "Hoạt động 1: Khởi động",
      phase: "khoi_dong",
      durationMinutes: 5,
      objective: ["Tạo hứng thú học tập."],
      content: ["Trò chơi khởi động."],
      product: ["Câu trả lời của học sinh."],
      organization: {
        transfer: ["Giáo viên nêu luật chơi."],
        perform: ["Học sinh tham gia trò chơi."],
        report: ["Học sinh trình bày kết quả."],
        conclude: ["Giáo viên nhận xét, dẫn dắt vào bài."],
      },
      sourceRefs: [],
    },
  ],
  citations: [],
  assumptions: [],
});

/** Signs up + signs in a fresh teacher with their own organization, mirroring autosave-conflict.int.test.ts. */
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

/** Seeds a lesson row, optionally with a first `lesson_plan_versions` row set as its `current_version_id`. */
async function seedLesson(params: {
  orgId: string;
  userId: string;
  workingContent: unknown;
  seedVersionContent?: unknown;
}) {
  const { data: lesson, error: lessonError } = await admin
    .from("lesson_plans")
    .insert({
      organization_id: params.orgId,
      owner_user_id: params.userId,
      title: "Export resolution fixture",
      grade_id: 3,
      subject_id: TOAN_SUBJECT_ID,
      education_level_code: "primary",
      duration_minutes: 40,
      status: "ready",
      working_content: params.workingContent,
      working_revision: 1,
    })
    .select("id")
    .single();
  if (lessonError) throw lessonError;
  const lessonId = lesson!.id as string;

  let versionId: string | null = null;
  if (params.seedVersionContent !== undefined) {
    const { data: version, error: versionError } = await admin
      .from("lesson_plan_versions")
      .insert({ lesson_plan_id: lessonId, version_number: 1, content: params.seedVersionContent, source_snapshot: {} })
      .select("id")
      .single();
    if (versionError) throw versionError;
    versionId = version!.id as string;

    const { error: updateError } = await admin.from("lesson_plans").update({ current_version_id: versionId }).eq("id", lessonId);
    if (updateError) throw updateError;
  }

  return { lessonId, versionId };
}

describe("resolveExportVersionId", () => {
  it("reuses the current version (no new version row) when working_content is logically identical to it", async () => {
    const teacher = await makeTeacher(`export_same_${Date.now()}@t.test`);
    const { lessonId, versionId } = await seedLesson({
      orgId: teacher.orgId,
      userId: teacher.userId,
      workingContent: fixturePlan,
      seedVersionContent: fixturePlan,
    });

    const resolved = await resolveExportVersionId(teacher.client, {
      lessonPlanId: lessonId,
      currentVersionId: versionId,
      workingContent: fixturePlan,
    });

    expect(resolved).toBe(versionId);

    const { data: versions } = await admin.from("lesson_plan_versions").select("id").eq("lesson_plan_id", lessonId);
    expect(versions?.length).toBe(1);
  });

  it("freezes a new checkpoint version and repoints current_version_id when working_content has diverged", async () => {
    const teacher = await makeTeacher(`export_diverged_${Date.now()}@t.test`);
    const editedPlan = { ...fixturePlan, metadata: { ...fixturePlan.metadata, title: "Phép trừ trong phạm vi 1000" } };
    const { lessonId, versionId } = await seedLesson({
      orgId: teacher.orgId,
      userId: teacher.userId,
      workingContent: editedPlan,
      seedVersionContent: fixturePlan,
    });

    const resolved = await resolveExportVersionId(teacher.client, {
      lessonPlanId: lessonId,
      currentVersionId: versionId,
      workingContent: editedPlan,
    });

    expect(resolved).not.toBe(versionId);

    const { data: newVersion } = await admin
      .from("lesson_plan_versions")
      .select("version_number, content")
      .eq("id", resolved)
      .single();
    expect(newVersion!.version_number).toBe(2);
    expect((newVersion!.content as { metadata: { title: string } }).metadata.title).toBe("Phép trừ trong phạm vi 1000");

    const { data: lesson } = await admin.from("lesson_plans").select("current_version_id").eq("id", lessonId).single();
    expect(lesson!.current_version_id).toBe(resolved);
  });

  it("freezes an initial checkpoint when the lesson has no current_version_id yet", async () => {
    const teacher = await makeTeacher(`export_initial_${Date.now()}@t.test`);
    const { lessonId } = await seedLesson({ orgId: teacher.orgId, userId: teacher.userId, workingContent: fixturePlan });

    const resolved = await resolveExportVersionId(teacher.client, {
      lessonPlanId: lessonId,
      currentVersionId: null,
      workingContent: fixturePlan,
    });

    const { data: newVersion } = await admin
      .from("lesson_plan_versions")
      .select("version_number")
      .eq("id", resolved)
      .single();
    expect(newVersion!.version_number).toBe(1);

    const { data: lesson } = await admin.from("lesson_plans").select("current_version_id").eq("id", lessonId).single();
    expect(lesson!.current_version_id).toBe(resolved);
  });

  it("throws NoContentToExportError when there is neither a current version nor any working content", async () => {
    const teacher = await makeTeacher(`export_empty_${Date.now()}@t.test`);
    const { lessonId } = await seedLesson({ orgId: teacher.orgId, userId: teacher.userId, workingContent: null });

    await expect(
      resolveExportVersionId(teacher.client, { lessonPlanId: lessonId, currentVersionId: null, workingContent: null })
    ).rejects.toThrow(NoContentToExportError);
  });

  // Regression coverage for the bug this fix wave addresses: `normalizeLessonPlan`
  // used to be v1-only, so exporting a v2 (Công văn 5512) lesson threw before
  // render-docx ever ran, and the DOCX export route 500'd for every v2 lesson.
  it("freezes an initial checkpoint for a v2 (Công văn 5512) lesson plan", async () => {
    const teacher = await makeTeacher(`export_v2_initial_${Date.now()}@t.test`);
    const { lessonId } = await seedLesson({ orgId: teacher.orgId, userId: teacher.userId, workingContent: v2FixturePlan });

    const resolved = await resolveExportVersionId(teacher.client, {
      lessonPlanId: lessonId,
      currentVersionId: null,
      workingContent: v2FixturePlan,
    });

    const { data: newVersion } = await admin
      .from("lesson_plan_versions")
      .select("version_number, content")
      .eq("id", resolved)
      .single();
    expect(newVersion!.version_number).toBe(1);
    expect((newVersion!.content as { schemaVersion: string }).schemaVersion).toBe("lesson-plan-v2");

    const { data: lesson } = await admin.from("lesson_plans").select("current_version_id").eq("id", lessonId).single();
    expect(lesson!.current_version_id).toBe(resolved);
  });
});
