import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, makeTeacher } from "./helpers.js";

const organizations: string[] = [];
const users: string[] = [];

const lessonPlan = {
  schemaVersion: "lesson-plan-v1",
  metadata: {
    title: "Phép cộng phân số",
    grade: 4,
    subject: "Toán",
    durationMinutes: 45,
  },
  objectives: [{ id: "obj-1", category: "knowledge_skill", text: "Thực hiện phép cộng phân số.", sourceRefs: [] }],
  preparation: { teacher: [], students: [] },
  activities: [{
    id: "activity-1",
    title: "Khởi động",
    durationMinutes: 10,
    objectiveIds: ["obj-1"],
    teacherActions: ["Nêu câu hỏi."],
    studentActions: ["Trả lời."],
    expectedProducts: ["Câu trả lời."],
    assessment: { method: [], evidence: [] },
    resources: [],
    sourceRefs: [],
    locked: false,
  }],
  assessment: { duringLesson: [], afterLesson: [] },
  citations: [],
  assumptions: [],
};

describe("lesson template library database", () => {
  let firstTeacher: Awaited<ReturnType<typeof makeTeacher>>;
  let secondTeacher: Awaited<ReturnType<typeof makeTeacher>>;
  let subjectId: string;
  let createdSubjectId: string | null = null;
  let createdGrade = false;
  let createdEducationLevel = false;
  let templateId: string;
  let revisionId: string;

  beforeAll(async () => {
    firstTeacher = await makeTeacher(`template_library_a_${Date.now()}_${crypto.randomUUID()}@t.test`);
    secondTeacher = await makeTeacher(`template_library_b_${Date.now()}_${crypto.randomUUID()}@t.test`);
    organizations.push(firstTeacher.orgId, secondTeacher.orgId);
    users.push(firstTeacher.userId, secondTeacher.userId);

    const educationLevel = await admin.from("education_levels").select("code").eq("code", "primary").maybeSingle();
    if (educationLevel.error) throw educationLevel.error;
    if (!educationLevel.data) {
      const insertedLevel = await admin.from("education_levels").insert({ code: "primary", name_vi: "Tiểu học" }).select("code").single();
      if (insertedLevel.error) throw insertedLevel.error;
      createdEducationLevel = true;
    }
    const grade = await admin.from("grades").select("id").eq("id", 4).maybeSingle();
    if (grade.error) throw grade.error;
    if (!grade.data) {
      const insertedGrade = await admin.from("grades").insert({ id: 4, education_level_code: "primary", name_vi: "Lớp 4" }).select("id").single();
      if (insertedGrade.error) throw insertedGrade.error;
      createdGrade = true;
    }

    const subject = await admin.from("subjects").select("id").limit(1).maybeSingle();
    if (subject.error) throw subject.error;
    if (subject.data) {
      subjectId = subject.data.id;
    } else {
      const insertedSubject = await admin.from("subjects").insert({
        name_vi: "Toán (template library test)",
        slug: `template-library-test-${crypto.randomUUID()}`,
      }).select("id").single();
      if (insertedSubject.error) throw insertedSubject.error;
      subjectId = insertedSubject.data.id;
      createdSubjectId = subjectId;
    }

    const template = await admin.from("lesson_templates").insert({
      organization_id: firstTeacher.orgId,
      owner_user_id: firstTeacher.userId,
      name: "Phép cộng phân số",
      description: "Mẫu Toán lớp 4",
      grade_id: 4,
      subject_id: subjectId,
      education_level_code: "primary",
      duration_minutes: 45,
      content: lessonPlan,
      title: "Phép cộng phân số",
      education_level: "PRIMARY",
      summary: "Mẫu Toán lớp 4",
      topic: "Phân số",
      source_type: "OFFICIAL",
      status: "DRAFT",
      visibility: "PRIVATE",
    }).select("id").single();
    if (template.error) throw template.error;
    templateId = template.data.id;

    const revision = await admin.from("lesson_template_revisions").insert({
      template_id: templateId,
      revision_no: 1,
      structured_content: lessonPlan,
      source_snapshot: { source: "test" },
      status: "PUBLISHED",
      created_by: firstTeacher.userId,
    }).select("id").single();
    if (revision.error) throw revision.error;
    revisionId = revision.data.id;

    const published = await admin.from("lesson_templates").update({
      status: "PUBLISHED",
      visibility: "PUBLIC",
      current_published_revision_id: revisionId,
      published_at: new Date().toISOString(),
    }).eq("id", templateId);
    if (published.error) throw published.error;
  });

  afterAll(async () => {
    const templates = await admin.from("lesson_templates").select("id").in("organization_id", organizations);
    if (templates.error) throw templates.error;
    const templateIds = templates.data.map((template) => template.id);
    if (templateIds.length > 0) {
      for (const table of ["template_use_events", "template_saves", "template_reports", "template_moderation_events"] as const) {
        const { error } = await admin.from(table).delete().in("template_id", templateIds);
        if (error) throw error;
      }
    }
    if (organizations.length > 0) {
      const { error } = await admin.from("organizations").delete().in("id", organizations);
      if (error) throw error;
    }
    for (const userId of users) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
    }
    if (createdSubjectId) {
      const { error } = await admin.from("subjects").delete().eq("id", createdSubjectId);
      if (error) throw error;
    }
    if (createdGrade) {
      const { error } = await admin.from("grades").delete().eq("id", 4);
      if (error) throw error;
    }
    if (createdEducationLevel) {
      const { error } = await admin.from("education_levels").delete().eq("code", "primary");
      if (error) throw error;
    }
  });

  it("exposes only published public rows and keeps owner-private rows tenant scoped", async () => {
    const publicRows = await secondTeacher.client.from("lesson_templates").select("id, status, visibility").eq("id", templateId);
    expect(publicRows.error).toBeNull();
    expect(publicRows.data).toEqual([{ id: templateId, status: "PUBLISHED", visibility: "PUBLIC" }]);

    const privateRows = await secondTeacher.client.from("lesson_templates").select("id").eq("visibility", "PRIVATE");
    expect(privateRows.error).toBeNull();
    expect(privateRows.data).toEqual([]);
  });

  it("clones the pinned revision with provenance and idempotent use event", async () => {
    const first = await secondTeacher.client.rpc("use_lesson_template", {
      p_template_id: templateId,
      p_idempotency_key: "template-library-test-use-1",
    });
    expect(first.error).toBeNull();
    expect(first.data).toHaveLength(1);
    expect(first.data[0]).toMatchObject({ template_id: templateId, revision_id: revisionId, replayed: false });

    const replay = await secondTeacher.client.rpc("use_lesson_template", {
      p_template_id: templateId,
      p_idempotency_key: "template-library-test-use-1",
    });
    expect(replay.error).toBeNull();
    expect(replay.data).toEqual([{ ...first.data[0], replayed: true }]);

    const clone = await secondTeacher.client.from("lesson_plans")
      .select("organization_id, owner_user_id, origin_type, origin_template_id, origin_template_revision_id")
      .eq("id", first.data[0].lesson_plan_id)
      .single();
    expect(clone.error).toBeNull();
    expect(clone.data).toMatchObject({
      organization_id: secondTeacher.orgId,
      owner_user_id: secondTeacher.userId,
      origin_type: "LESSON_TEMPLATE",
      origin_template_id: templateId,
      origin_template_revision_id: revisionId,
    });
  });

  it("rejects published revision mutation, duplicate saves, and exposes reports only to moderators", async () => {
    const revisionUpdate = await admin.from("lesson_template_revisions").update({ structured_content: { changed: true } }).eq("id", revisionId);
    expect(revisionUpdate.error?.message).toMatch(/immutable|published/i);
    const revisionDelete = await admin.from("lesson_template_revisions").delete().eq("id", revisionId);
    expect(revisionDelete.error?.message).toMatch(/immutable|published/i);

    const save = await secondTeacher.client.from("template_saves").insert({ user_id: secondTeacher.userId, template_id: templateId });
    expect(save.error).toBeNull();
    const duplicateSave = await secondTeacher.client.from("template_saves").insert({ user_id: secondTeacher.userId, template_id: templateId });
    expect(duplicateSave.error).not.toBeNull();

    const report = await secondTeacher.client.from("template_reports").insert({
      template_id: templateId,
      revision_id: revisionId,
      reporter_id: secondTeacher.userId,
      reason: "copyright",
      details: "Cần kiểm tra nguồn.",
    });
    expect(report.error).toBeNull();
    const hiddenReports = await firstTeacher.client.from("template_reports").select("reporter_id").eq("template_id", templateId);
    expect(hiddenReports.error).toBeNull();
    expect(hiddenReports.data).toEqual([]);
  });

  it("seeds the table-driven grade-subject catalog", async () => {
    const catalog = await secondTeacher.client.from("grade_subject_catalog").select("grade_id, subject_id, education_level, curriculum_version").eq("grade_id", 4).eq("subject_id", subjectId);
    expect(catalog.error).toBeNull();
    expect(catalog.data?.some((row) => row.education_level === "PRIMARY" && row.curriculum_version === "default")).toBe(true);
  });
});
