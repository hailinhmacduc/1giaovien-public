import { afterAll, describe, expect, it } from "vitest";
import { admin, makeTeacher } from "./helpers.js";

const SUBJECT_ID = "11111111-1111-1111-1111-111111111111";
const organizationIds: string[] = [];
const userIds: string[] = [];

afterAll(async () => {
  if (organizationIds.length > 0) {
    const { error } = await admin.from("organizations").delete().in("id", organizationIds);
    if (error) throw error;
  }
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) throw error;
  }
});

describe("lesson soft-delete RLS", () => {
  it("hides a deleted lesson and every child while retaining an active lesson in the same organization", async () => {
    const teacher = await makeTeacher(`lesson_soft_delete_${Date.now()}_${crypto.randomUUID()}@t.test`);
    organizationIds.push(teacher.orgId);
    userIds.push(teacher.userId);
    const otherTeacher = await makeTeacher(`lesson_soft_delete_other_${Date.now()}_${crypto.randomUUID()}@t.test`);
    organizationIds.push(otherTeacher.orgId);
    userIds.push(otherTeacher.userId);

    const lessons = await admin.from("lesson_plans").insert([
      {
        organization_id: teacher.orgId,
        owner_user_id: teacher.userId,
        title: "Bài đã xóa mềm",
        grade_id: 1,
        subject_id: SUBJECT_ID,
        education_level_code: "primary",
        duration_minutes: 35,
        status: "ready",
      },
      {
        organization_id: teacher.orgId,
        owner_user_id: teacher.userId,
        title: "Bài còn hoạt động",
        grade_id: 1,
        subject_id: SUBJECT_ID,
        education_level_code: "primary",
        duration_minutes: 35,
        status: "ready",
      },
    ]).select("id, title");
    if (lessons.error) throw lessons.error;
    const deletedLesson = lessons.data.find((lesson) => lesson.title === "Bài đã xóa mềm");
    const activeLesson = lessons.data.find((lesson) => lesson.title === "Bài còn hoạt động");
    if (!deletedLesson || !activeLesson) throw new Error("lesson fixtures were not created");

    const versions = await admin.from("lesson_plan_versions").insert([
      {
        lesson_plan_id: deletedLesson.id,
        version_number: 1,
        content: { title: "Bài đã xóa mềm" },
        source_snapshot: {},
      },
      {
        lesson_plan_id: activeLesson.id,
        version_number: 1,
        content: { title: "Bài còn hoạt động" },
        source_snapshot: {},
      },
    ]).select("id, lesson_plan_id");
    if (versions.error) throw versions.error;
    const deletedVersion = versions.data.find((version) => version.lesson_plan_id === deletedLesson.id);
    const activeVersion = versions.data.find((version) => version.lesson_plan_id === activeLesson.id);
    if (!deletedVersion || !activeVersion) throw new Error("lesson version fixtures were not created");

    const artifact = await admin.from("artifacts").insert({
      organization_id: teacher.orgId,
      lesson_plan_version_id: deletedVersion.id,
      type: "docx",
      status: "ready",
      storage_path: `${teacher.orgId}/${deletedVersion.id}/lesson.docx`,
    }).select("id").single();
    if (artifact.error) throw artifact.error;

    const activeArtifact = await admin.from("artifacts").insert({
      organization_id: teacher.orgId,
      lesson_plan_version_id: activeVersion.id,
      type: "docx",
      status: "ready",
      storage_path: `${teacher.orgId}/${activeVersion.id}/active-lesson.docx`,
    }).select("id").single();
    if (activeArtifact.error) throw activeArtifact.error;

    const crossOrgArtifact = await admin.from("artifacts").insert({
      organization_id: otherTeacher.orgId,
      lesson_plan_version_id: activeVersion.id,
      type: "docx",
      status: "ready",
      storage_path: `${otherTeacher.orgId}/${activeVersion.id}/cross-org-lesson.docx`,
    }).select("id").single();
    if (crossOrgArtifact.error) throw crossOrgArtifact.error;

    const derivative = await admin.from("derivative_outputs").insert({
      organization_id: teacher.orgId,
      lesson_plan_version_id: deletedVersion.id,
      created_by_user_id: teacher.userId,
      kind: "slide",
      status: "ready",
      config: {},
      config_hash: crypto.randomUUID(),
    }).select("id").single();
    if (derivative.error) throw derivative.error;

    const activeDerivative = await admin.from("derivative_outputs").insert({
      organization_id: teacher.orgId,
      lesson_plan_version_id: activeVersion.id,
      created_by_user_id: teacher.userId,
      kind: "slide",
      status: "ready",
      config: {},
      config_hash: crypto.randomUUID(),
    }).select("id").single();
    if (activeDerivative.error) throw activeDerivative.error;

    const crossOrgDerivative = await admin.from("derivative_outputs").insert({
      organization_id: otherTeacher.orgId,
      lesson_plan_version_id: activeVersion.id,
      created_by_user_id: otherTeacher.userId,
      kind: "slide",
      status: "ready",
      config: {},
      config_hash: crypto.randomUUID(),
    }).select("id").single();
    if (crossOrgDerivative.error) throw crossOrgDerivative.error;

    const generationRun = await admin.from("generation_runs").insert({
      organization_id: teacher.orgId,
      lesson_plan_id: deletedLesson.id,
      user_id: teacher.userId,
      run_type: "lesson_generate",
      status: "completed",
      stage: "completed",
      idempotency_key: crypto.randomUUID(),
    }).select("id").single();
    if (generationRun.error) throw generationRun.error;

    const activeGenerationRun = await admin.from("generation_runs").insert({
      organization_id: teacher.orgId,
      lesson_plan_id: activeLesson.id,
      user_id: teacher.userId,
      run_type: "lesson_generate",
      status: "completed",
      stage: "completed",
      idempotency_key: crypto.randomUUID(),
    }).select("id").single();
    if (activeGenerationRun.error) throw activeGenerationRun.error;

    const crossOrgGenerationRun = await admin.from("generation_runs").insert({
      organization_id: otherTeacher.orgId,
      lesson_plan_id: activeLesson.id,
      user_id: otherTeacher.userId,
      run_type: "lesson_generate",
      status: "completed",
      stage: "completed",
      idempotency_key: crypto.randomUUID(),
    }).select("id").single();
    if (crossOrgGenerationRun.error) throw crossOrgGenerationRun.error;

    const qualityCheck = await admin.from("quality_checks").insert({
      lesson_plan_version_id: deletedVersion.id,
      score: 100,
      breakdown: {},
    }).select("id").single();
    if (qualityCheck.error) throw qualityCheck.error;

    const activeQualityCheck = await admin.from("quality_checks").insert({
      lesson_plan_version_id: activeVersion.id,
      score: 100,
      breakdown: {},
    }).select("id").single();
    if (activeQualityCheck.error) throw activeQualityCheck.error;

    const qualityIssue = await admin.from("quality_issues").insert({
      quality_check_id: qualityCheck.data.id,
      rule_key: "TIME_SUM",
      severity: "info",
      target_path: "activities",
      message_vi: "Đủ thời lượng",
      rationale_vi: "Tổng thời lượng phù hợp",
    }).select("id").single();
    if (qualityIssue.error) throw qualityIssue.error;

    const softDelete = await admin.from("lesson_plans").update({ deleted_at: new Date().toISOString() }).eq("id", deletedLesson.id);
    if (softDelete.error) throw softDelete.error;

    expect.soft((await teacher.client.from("lesson_plans").select("id").eq("id", deletedLesson.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("lesson_plan_versions").select("id").eq("id", deletedVersion.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("generation_runs").select("id").eq("id", generationRun.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("quality_checks").select("id").eq("id", qualityCheck.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("quality_issues").select("id").eq("id", qualityIssue.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("artifacts").select("id").eq("id", artifact.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("derivative_outputs").select("id").eq("id", derivative.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("lesson_plans").select("id").eq("id", activeLesson.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("lesson_plan_versions").select("id").eq("id", activeVersion.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("generation_runs").select("id").eq("id", activeGenerationRun.data.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("quality_checks").select("id").eq("id", activeQualityCheck.data.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("artifacts").select("id").eq("id", activeArtifact.data.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("derivative_outputs").select("id").eq("id", activeDerivative.data.id)).data).toHaveLength(1);
    expect.soft((await teacher.client.from("generation_runs").select("id").eq("id", crossOrgGenerationRun.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("artifacts").select("id").eq("id", crossOrgArtifact.data.id)).data).toEqual([]);
    expect.soft((await teacher.client.from("derivative_outputs").select("id").eq("id", crossOrgDerivative.data.id)).data).toEqual([]);
  });
});
