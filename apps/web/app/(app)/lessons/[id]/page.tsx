import React from "react";
import { notFound, redirect } from "next/navigation";
import { parseLessonPlanCustomV1, parseLessonPlanV1, parseLessonPlanV2 } from "@soanday/ai-contracts";
import { createServerSupabase } from "../../../../lib/supabase/server.js";
import { getSessionUser } from "../../../../lib/auth/session-user.js";
import { LessonEditor } from "../../../../components/editor/lesson-editor.js";
import { CustomLessonEditor } from "../../../../components/editor/custom-lesson-editor.js";
import type { QualityCheckSummary } from "../../../../components/editor/inspector.js";
import type { QualityIssueDTO } from "../../../../components/editor/quality-issue.js";
import { listRubrics } from "../../../../lib/lesson-quality/rubric-service.js";

interface LessonRow {
  id: string;
  title: string;
  status: string;
  grade_id: number;
  subject_id: string;
  education_level_code: "primary" | "lower_secondary" | "upper_secondary";
  duration_minutes: number;
  working_content: unknown | null;
  working_revision: number;
  current_version_id: string | null;
  rubric_id: string | null;
  quality_report: { rubricRef?: unknown } | null;
}

interface QualityCheckRow {
  id: string;
  score: number;
  breakdown: unknown;
}

interface QualityIssueRow {
  id: string;
  rule_key: string;
  severity: string;
  target_path: string;
  message_vi: string;
  rationale_vi: string;
  suggested_action: string | null;
}

interface ActiveRewriteRunRow {
  id: string;
}

/**
 * Three-column lesson editor. Loads the lesson's `working_content` /
 * `working_revision` (the editable source of truth, per Task 14) plus the
 * latest deterministic quality check for the lesson's current committed
 * version, then hands off to the client editor.
 *
 * A lesson with no `working_content` yet (still generating, or generation
 * hasn't produced a draft) has nothing to edit — redirect to the progress
 * screen instead of rendering an empty/broken editor.
 */
export default async function LessonEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const supabase = await createServerSupabase();
  const user = await getSessionUser(supabase);
  if (!user) {
    redirect("/login");
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lesson_plans")
    .select("id, title, status, grade_id, subject_id, education_level_code, duration_minutes, working_content, working_revision, current_version_id, rubric_id, quality_report")
    .eq("id", id)
    .maybeSingle();
  if (lessonError) {
    console.error("LessonEditorPage failed to load lesson", lessonError);
    throw new Error("Không tải được giáo án. Vui lòng tải lại trang.");
  }
  if (!lesson) {
    notFound();
  }
  const lessonRow = lesson as LessonRow;

  if (lessonRow.status === "generating" || !lessonRow.working_content) {
    redirect(`/lessons/${id}/generating`);
  }

  // A giáo án written on the teacher's own sample form has its own editor:
  // chấm theo bộ tiêu chuẩn giáo viên chọn, the tree comes from the form.
  const custom = parseLessonPlanCustomV1(lessonRow.working_content);
  if (custom.ok) {
    const rubrics = await listRubrics(supabase, user.id).catch((error: unknown) => {
      console.error("LessonEditorPage failed to load rubrics", error);
      return [];
    });
    const savedRef = typeof lessonRow.quality_report?.rubricRef === "string" ? lessonRow.quality_report.rubricRef : lessonRow.rubric_id;
    const rubricRef = savedRef && rubrics.some((rubric) => rubric.id === savedRef) ? savedRef : "builtin:tu-do";
    return (
      <CustomLessonEditor
        lessonPlanId={lessonRow.id}
        title={lessonRow.title}
        status={lessonRow.status}
        initialContent={custom.value}
        initialRevision={lessonRow.working_revision}
        rubrics={rubrics.map((rubric) => ({ id: rubric.id, name: rubric.name, source: rubric.source, definition: rubric.definition }))}
        initialRubricRef={rubricRef}
      />
    );
  }

  // `working_content` may be either schema version — try v1 first (the
  // common case today), falling back to v2 (Công văn 5512 / KHBD) so those
  // lessons render too. The two schemas are mutually exclusive on
  // `schemaVersion`, so this is a cheap, unambiguous dispatch rather than a
  // real parse-then-parse cost.
  const parsedV1 = parseLessonPlanV1(lessonRow.working_content);
  const parsed = parsedV1.ok ? parsedV1 : parseLessonPlanV2(lessonRow.working_content);
  if (!parsed.ok) {
    // Defensive only: working_content is normalized (parsed + re-validated)
    // on every autosave and on generation commit, so this shouldn't happen
    // in practice. Surface a clear error instead of crashing the page.
    console.error(
      "LessonEditorPage: working_content failed both LessonPlanV1 and LessonPlanV2 validation",
      parsedV1.ok ? null : parsedV1.errors,
      parsed.errors,
    );
    return (
      <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-5 text-sm text-red-700">
        Nội dung giáo án hiện không hợp lệ. Vui lòng liên hệ hỗ trợ.
      </div>
    );
  }
  const content = parsed.value;

  // A rewrite may still be progressing after the teacher refreshes or revisits
  // this page. The session-bound query is RLS-visible only, so never expose a
  // private instruction or a run outside the member's organization.
  let initialRewriteRunId: string | null = null;
  const { data: activeRewriteRun, error: activeRewriteError } = await supabase
    .from("generation_runs")
    .select("id")
    .eq("lesson_plan_id", lessonRow.id)
    .eq("run_type", "block_patch")
    .in("status", ["queued", "retrieving", "planning", "generating", "validating"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeRewriteError) {
    console.error("LessonEditorPage rewrite recovery query failed", { code: activeRewriteError.code });
  } else if (activeRewriteRun && typeof (activeRewriteRun as ActiveRewriteRunRow).id === "string") {
    initialRewriteRunId = (activeRewriteRun as ActiveRewriteRunRow).id;
  }

  let qualityCheck: QualityCheckSummary | null = null;
  let qualityIssues: QualityIssueDTO[] = [];

  if (lessonRow.current_version_id) {
    const { data: check, error: checkError } = await supabase
      .from("quality_checks")
      .select("id, score, breakdown")
      .eq("lesson_plan_version_id", lessonRow.current_version_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (checkError) {
      console.error("LessonEditorPage failed to load quality check", checkError);
    } else if (check) {
      const checkRow = check as QualityCheckRow;
      qualityCheck = { score: checkRow.score, breakdown: (checkRow.breakdown ?? {}) as Record<string, number> };

      const { data: issues, error: issuesError } = await supabase
        .from("quality_issues")
        .select("id, rule_key, severity, target_path, message_vi, rationale_vi, suggested_action")
        .eq("quality_check_id", checkRow.id)
        .is("dismissed_at", null);
      if (issuesError) {
        console.error("LessonEditorPage failed to load quality issues", issuesError);
      } else {
        qualityIssues = ((issues ?? []) as QualityIssueRow[]).map((row) => ({
          id: row.id,
          ruleKey: row.rule_key,
          severity: row.severity,
          targetPath: row.target_path,
          messageVi: row.message_vi,
          rationaleVi: row.rationale_vi,
          suggestedAction: row.suggested_action,
        }));
      }
    }
  }

  return (
    <LessonEditor
      lessonPlanId={lessonRow.id}
      title={lessonRow.title}
      gradeId={lessonRow.grade_id}
      subjectId={lessonRow.subject_id}
      educationLevelCode={lessonRow.education_level_code}
      durationMinutes={lessonRow.duration_minutes}
      currentVersionId={lessonRow.current_version_id}
      subjectLabel={content.metadata.subject}
      gradeLabel={`Lớp ${content.metadata.grade}`}
      initialContent={content}
      initialRevision={lessonRow.working_revision}
      initialRewriteRunId={initialRewriteRunId}
      qualityCheck={qualityCheck}
      qualityIssues={qualityIssues}
    />
  );
}
