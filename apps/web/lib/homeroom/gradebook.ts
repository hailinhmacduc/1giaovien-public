import type { SupabaseClient } from "@supabase/supabase-js";
import { ASSESSMENT_POLICY_VERSION, calculateSecondaryAnnualAverage, calculateSecondarySemesterAverage, compareVietnameseStudentName, isPrimaryLevel, isPrimaryPeriodicScoreValid, isRemarkResult, isScoreWithinRange, isSubjectAllowedForLevel, normalizeEducationLevel, resolveGradebookPolicy, resolveTxCount, scoreDistribution, type AssessmentColumnKind, type AssessmentMode, type AssessmentSourceType, type EducationLevel, type GradebookEngine, type ResolvedAssessmentColumn, type ResolvedGradebookPolicy } from "@soanday/domain";
import { HomeroomValidationError, HomeroomNotFoundError } from "./errors.js";

export type GradebookRemarkResult = "PASS" | "NOT_PASS" | "NOT_ASSESSED";
export type GradebookPrimaryLevel = "EXCELLENT_COMPLETE" | "COMPLETE" | "NOT_COMPLETE";

export interface GradebookColumn {
  id: string;
  name: string;
  assessment_type: string | null;
  max_score: number;
  weight: number | null;
  sort_order: number;
  kind: AssessmentColumnKind;
  sequence_no: number | null;
  source_type: AssessmentSourceType | null;
  legacy_type: string | null;
  migration_status: "MIGRATED" | "REVIEW_REQUIRED" | "RESOLVED";
}

export interface GradebookStudentRow {
  student_id: string;
  full_name: string;
  student_code: string | null;
  scores: Record<string, number | null>;
  remarkResults: Record<string, GradebookRemarkResult | null>;
  primaryLevels: Record<string, GradebookPrimaryLevel | null>;
  comments: Record<string, string | null>;
  result: GradebookRemarkResult | GradebookPrimaryLevel | null;
  average: number | null;
  provisional: boolean;
}

export interface GradebookDistributionBucket { label: string; count: number; }

export interface GradebookView {
  gradebook_id: string;
  subject_id: string | null;
  term: string;
  school_year: string;
  education_level: EducationLevel;
  grade: number | null;
  policy_version: string;
  engine: GradebookEngine;
  assessment_mode: AssessmentMode | "PRIMARY_REMARK_LEVEL";
  policy: ResolvedGradebookPolicy;
  columns: GradebookColumn[];
  rows: GradebookStudentRow[];
  totalWeight: number;
  distribution: GradebookDistributionBucket[];
  missingAssessmentCount: number;
  reviewRequiredCount: number;
}

export async function findDefaultGradebookKey(db: SupabaseClient, classId: string): Promise<{ subjectId: string | null; term: string } | null> {
  const { data, error } = await db.from("homeroom_gradebooks").select("subject_id, term, created_at, homeroom_grade_columns(count)").eq("class_id", classId).order("created_at", { ascending: false });
  if (error) throw error;
  if (!data || data.length === 0) return null;
  const colCount = (row: Record<string, unknown>): number => {
    const rel = row.homeroom_grade_columns;
    return Array.isArray(rel) && rel.length > 0 ? Number((rel[0] as { count?: number }).count ?? 0) : 0;
  };
  const withColumns = data.filter((row) => colCount(row as Record<string, unknown>) > 0);
  const chosen = (withColumns[0] ?? data[0]) as Record<string, unknown>;
  return { subjectId: (chosen.subject_id as string) ?? null, term: chosen.term as string };
}

async function getClassPolicyContext(db: SupabaseClient, classId: string, subjectId: string | null) {
  const { data: cls, error } = await db.from("homeroom_classes").select("school_year, grade_level, education_level, assessment_policy_version").eq("id", classId).maybeSingle();
  if (error) throw error;
  if (!cls) throw new HomeroomNotFoundError("Không tìm thấy lớp");
  const educationLevel = normalizeEducationLevel(cls.education_level);
  if (!educationLevel) throw new HomeroomValidationError([{ field: "education_level", message: "Lớp chưa có cấp học" }]);
  const grade = cls.grade_level && /^\d+$/.test(String(cls.grade_level)) ? Number(cls.grade_level) : null;
  let assessmentMode: AssessmentMode = "NUMERIC";
  let annualPeriods: number | null = null;
  if (subjectId) {
    // Chốt chặn cấp học. Màn Điểm số đã lọc danh sách môn, nhưng API thì chưa —
    // và chính kẽ hở đó đã mở được bảng điểm Tiếng Việt, Vật lí cho một lớp 6,
    // những môn mà sau đó không màn nào cho nhập điểm. Chặn tại đây thì dữ liệu
    // sai không quay lại được, dù ai gọi API bằng cách nào.
    const { data: subjectRow } = await db.from("subjects").select("name_vi").eq("id", subjectId).maybeSingle();
    const subjectName = subjectRow?.name_vi ? String(subjectRow.name_vi) : null;
    if (subjectName && !isSubjectAllowedForLevel(subjectName, educationLevel)) {
      throw new HomeroomValidationError([
        { field: "subject_id", message: `Môn ${subjectName} không thuộc chương trình của cấp học này` },
      ]);
    }
    const subjectPolicy = await db.from("homeroom_subject_policies").select("assessment_mode, annual_periods").eq("education_level", educationLevel).eq("grade_level", cls.grade_level ?? "").eq("subject_id", subjectId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!subjectPolicy.error && subjectPolicy.data) {
      assessmentMode = subjectPolicy.data.assessment_mode === "REMARK_ONLY" ? "REMARK_ONLY" : "NUMERIC";
      annualPeriods = subjectPolicy.data.annual_periods == null ? null : Number(subjectPolicy.data.annual_periods);
    }
  }
  const policy = resolveGradebookPolicy({ educationLevel, grade, assessmentMode, annualPeriods, policyVersion: (cls.assessment_policy_version as string | null) || ASSESSMENT_POLICY_VERSION });
  return { cls, educationLevel, grade, policy };
}

function expectedColumns(policy: ResolvedGradebookPolicy, term: string): ResolvedAssessmentColumn[] {
  if (policy.engine !== "PRIMARY_REMARK_LEVEL") return policy.columns;
  if (term === "HK1") return policy.columns.filter((column) => column.key === "GHKI" || column.key === "CHKI");
  if (term === "HK2") return policy.columns.filter((column) => column.key === "GHKII" || column.key === "CN");
  return policy.columns;
}

function canonicalColumnName(column: GradebookColumn, txIndex: number): string {
  if (column.kind === "REGULAR") return `TX${column.sequence_no ?? txIndex + 1}`;
  if (column.kind === "MIDTERM") return "GK";
  if (column.kind === "FINAL") return "CK";
  return column.name;
}

function normalizeColumn(row: Record<string, unknown>, index: number): GradebookColumn {
  const kind = String(row.kind ?? "REGULAR") as AssessmentColumnKind;
  const status = String(row.migration_status ?? "MIGRATED") as GradebookColumn["migration_status"];
  return {
    id: String(row.id), name: String(row.name), assessment_type: (row.assessment_type as string | null) ?? null,
    max_score: Number(row.max_score ?? 10), weight: row.weight == null ? null : Number(row.weight), sort_order: Number(row.sort_order ?? index),
    kind: ["REGULAR", "MIDTERM", "FINAL", "PRIMARY_PERIODIC_TEST"].includes(kind) ? kind : "REGULAR",
    sequence_no: row.sequence_no == null ? null : Number(row.sequence_no), source_type: (row.source_type as AssessmentSourceType | null) ?? null,
    legacy_type: (row.legacy_type as string | null) ?? null, migration_status: ["MIGRATED", "REVIEW_REQUIRED", "RESOLVED"].includes(status) ? status : "MIGRATED",
  };
}

async function ensurePolicyColumns(db: SupabaseClient, gradebookId: string, policy: ResolvedGradebookPolicy, term: string, existing: GradebookColumn[]): Promise<GradebookColumn[]> {
  const active = existing.filter((column) => column.migration_status !== "REVIEW_REQUIRED");
  const required = expectedColumns(policy, term);
  const tx = active.filter((column) => column.kind === "REGULAR").sort((a, b) => (a.sequence_no ?? a.sort_order) - (b.sequence_no ?? b.sort_order));
  const missing = required.filter((spec) => spec.kind === "REGULAR" ? tx.length < (spec.sequenceNo ?? 0) : !active.some((column) => column.kind === spec.kind && (spec.sequenceNo == null || column.sequence_no === spec.sequenceNo)));
  if (missing.length === 0) return existing;
  const inserts = missing.map((spec, index) => ({ gradebook_id: gradebookId, name: spec.label, assessment_type: spec.kind.toLowerCase(), max_score: spec.maxScore, weight: spec.weight ?? 0, sort_order: existing.length + index, kind: spec.kind, sequence_no: spec.sequenceNo, source_type: spec.sourceType, migration_status: "MIGRATED" }));
  const { error } = await db.from("homeroom_grade_columns").insert(inserts);
  if (error) throw error;
  const { data: refreshed, error: reloadError } = await db.from("homeroom_grade_columns").select("id, name, assessment_type, max_score, weight, sort_order, kind, sequence_no, source_type, legacy_type, migration_status").eq("gradebook_id", gradebookId).order("sort_order");
  if (reloadError) throw reloadError;
  return (refreshed ?? []).map((row, index) => normalizeColumn(row as Record<string, unknown>, index));
}

function buildDistribution(policy: ResolvedGradebookPolicy, rows: GradebookStudentRow[]): GradebookDistributionBucket[] {
  if (policy.engine === "SECONDARY_NUMERIC") return scoreDistribution(rows.map((row) => row.average)).map(({ label, count }) => ({ label, count }));
  const labels = policy.engine === "PRIMARY_REMARK_LEVEL" ? ["Hoàn thành tốt", "Hoàn thành", "Chưa hoàn thành"] : ["Đạt", "Chưa đạt", "Chưa đánh giá"];
  const counts = new Map(labels.map((label) => [label, 0]));
  for (const row of rows) {
    const label = policy.engine === "PRIMARY_REMARK_LEVEL"
      ? row.result === "EXCELLENT_COMPLETE" ? "Hoàn thành tốt" : row.result === "COMPLETE" ? "Hoàn thành" : row.result === "NOT_COMPLETE" ? "Chưa hoàn thành" : null
      : row.result === "PASS" ? "Đạt" : row.result === "NOT_PASS" ? "Chưa đạt" : "Chưa đánh giá";
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return labels.map((label) => ({ label, count: counts.get(label) ?? 0 }));
}

async function getAnnualGradebook(subjectId: string, first: GradebookView, second: GradebookView): Promise<GradebookView> {
  const columns: GradebookColumn[] = [
    { id: `${first.gradebook_id}:HK1`, name: "ĐTB HKI", assessment_type: "semester_average", max_score: 10, weight: null, sort_order: 0, kind: "REGULAR", sequence_no: 1, source_type: null, legacy_type: null, migration_status: "MIGRATED" },
    { id: `${second.gradebook_id}:HK2`, name: "ĐTB HKII", assessment_type: "semester_average", max_score: 10, weight: null, sort_order: 1, kind: "REGULAR", sequence_no: 2, source_type: null, legacy_type: null, migration_status: "MIGRATED" },
  ];
  const secondByStudent = new Map(second.rows.map((row) => [row.student_id, row]));
  const rows = first.rows.map((row) => {
    const other = secondByStudent.get(row.student_id);
    const average = calculateSecondaryAnnualAverage(row.average, other?.average ?? null);
    return {
      student_id: row.student_id, full_name: row.full_name, student_code: row.student_code,
      scores: { [columns[0]!.id]: row.average, [columns[1]!.id]: other?.average ?? null },
      remarkResults: {}, primaryLevels: {}, comments: {}, result: null, average, provisional: average === null,
    } satisfies GradebookStudentRow;
  });
  return {
    gradebook_id: first.gradebook_id, subject_id: subjectId, term: "CN", school_year: first.school_year,
    education_level: first.education_level, grade: first.grade, policy_version: first.policy_version,
    engine: first.engine, assessment_mode: first.assessment_mode, policy: first.policy, columns, rows,
    totalWeight: 0, distribution: buildDistribution(first.policy, rows),
    missingAssessmentCount: rows.filter((row) => row.provisional).length,
    reviewRequiredCount: first.reviewRequiredCount + second.reviewRequiredCount,
  };
}

/** Reads class level and subject policy before rendering any gradebook cells. */
export async function getGradebook(db: SupabaseClient, classId: string, subjectId: string | null, term: string): Promise<GradebookView> {
  const { cls, educationLevel, grade, policy } = await getClassPolicyContext(db, classId, subjectId);
  if (term === "CN" && subjectId && policy.engine === "SECONDARY_NUMERIC") {
    const [first, second] = await Promise.all([getGradebook(db, classId, subjectId, "HK1"), getGradebook(db, classId, subjectId, "HK2")]);
    return getAnnualGradebook(subjectId, first, second);
  }
  const schoolYear = cls.school_year as string;
  let query = db.from("homeroom_gradebooks").select("id, engine, assessment_mode, assessment_policy_version, annual_periods").eq("class_id", classId).eq("school_year", schoolYear).eq("term", term);
  query = subjectId ? query.eq("subject_id", subjectId) : query.is("subject_id", null);
  const { data: existing, error: findError } = await query.maybeSingle();
  if (findError) throw findError;
  let gradebookId = existing?.id as string | undefined;
  if (!gradebookId) {
    const { data: created, error: createError } = await db.from("homeroom_gradebooks").insert({ class_id: classId, subject_id: subjectId, school_year: schoolYear, term, engine: policy.engine, assessment_mode: policy.assessmentMode, assessment_policy_version: policy.policyVersion, annual_periods: policy.annualPeriods }).select("id").single();
    if (createError) throw createError;
    gradebookId = created.id as string;
  } else if (
    existing?.engine !== policy.engine ||
    existing?.assessment_mode !== policy.assessmentMode ||
    existing?.assessment_policy_version !== policy.policyVersion
  ) {
    const { error: policySyncError } = await db.from("homeroom_gradebooks").update({
      engine: policy.engine,
      assessment_mode: policy.assessmentMode,
      assessment_policy_version: policy.policyVersion,
      annual_periods: policy.annualPeriods,
    }).eq("id", gradebookId);
    if (policySyncError) throw policySyncError;
  }
  const [{ data: rawColumns, error: columnError }, { data: members, error: memberError }] = await Promise.all([
    db.from("homeroom_grade_columns").select("id, name, assessment_type, max_score, weight, sort_order, kind, sequence_no, source_type, legacy_type, migration_status").eq("gradebook_id", gradebookId).order("sort_order"),
    db.from("homeroom_class_memberships").select("student_id, homeroom_students(id, full_name, student_code)").eq("class_id", classId).eq("status", "active"),
  ]);
  if (columnError) throw columnError;
  if (memberError) throw memberError;
  const initialColumns = (rawColumns ?? []).map((row, index) => normalizeColumn(row as Record<string, unknown>, index));
  const allColumns = await ensurePolicyColumns(db, gradebookId, policy, term, initialColumns);
  // Legacy columns remain queryable for audit, but only policy-owned columns
  // are rendered. This prevents a migrated PRIMARY/35-period class from
  // leaking old Miệng/15 phút/1 tiết columns into the new table.
  const activeColumns = allColumns.filter((column) => column.migration_status !== "REVIEW_REQUIRED");
  const activeTxColumns = activeColumns.filter((column) => column.kind === "REGULAR").sort((a, b) => (a.sequence_no ?? a.sort_order) - (b.sequence_no ?? b.sort_order));
  const selectedColumnIds = policy.engine === "PRIMARY_REMARK_LEVEL"
    ? new Set(expectedColumns(policy, term).map((spec) => activeColumns.find((column) => column.kind === spec.kind && column.sequence_no === spec.sequenceNo)?.id).filter((id): id is string => Boolean(id)))
    : new Set([
      ...activeTxColumns.slice(0, policy.txCount).map((column) => column.id),
      ...activeColumns.filter((column) => column.kind === "MIDTERM" || column.kind === "FINAL").map((column) => column.id),
    ]);
  const columns: GradebookColumn[] = [];
  let txIndex = 0;
  for (const column of allColumns) {
    if (!selectedColumnIds.has(column.id)) continue;
    columns.push({ ...column, name: canonicalColumnName(column, txIndex) });
    if (column.kind === "REGULAR") txIndex += 1;
  }
  const columnIds = columns.map((column) => column.id);
  const { data: entries, error: entryError } = columnIds.length ? await db.from("homeroom_grade_entries").select("grade_column_id, student_id, score, remark_result, primary_level, comment").in("grade_column_id", columnIds) : { data: [], error: null };
  if (entryError) throw entryError;
  const entriesByStudent = new Map<string, Map<string, { score: number | null; remark: GradebookRemarkResult | null; level: GradebookPrimaryLevel | null; comment: string | null }>>();
  for (const entry of entries ?? []) {
    const sid = String(entry.student_id);
    if (!entriesByStudent.has(sid)) entriesByStudent.set(sid, new Map());
    entriesByStudent.get(sid)!.set(String(entry.grade_column_id), { score: entry.score == null ? null : Number(entry.score), remark: isRemarkResult(entry.remark_result) ? entry.remark_result : null, level: isPrimaryLevel(entry.primary_level) ? entry.primary_level : null, comment: (entry.comment as string | null) ?? null });
  }
  const txColumns = columns.filter((column) => column.kind === "REGULAR").sort((a, b) => (a.sequence_no ?? a.sort_order) - (b.sequence_no ?? b.sort_order));
  const midterm = columns.find((column) => column.kind === "MIDTERM");
  const final = columns.find((column) => column.kind === "FINAL");
  const primaryColumns = expectedColumns(policy, term).map((spec) => columns.find((column) => spec.kind === column.kind && spec.sequenceNo === column.sequence_no)).filter((column): column is GradebookColumn => Boolean(column));
  const rows: GradebookStudentRow[] = (members ?? []).map((member: Record<string, unknown>) => {
    const student = member.homeroom_students as { id: string; full_name: string; student_code: string | null };
    const entryMap = entriesByStudent.get(student.id) ?? new Map();
    const scores: Record<string, number | null> = {};
    const remarkResults: Record<string, GradebookRemarkResult | null> = {};
    const primaryLevels: Record<string, GradebookPrimaryLevel | null> = {};
    const comments: Record<string, string | null> = {};
    for (const column of columns) {
      const value = entryMap.get(column.id);
      scores[column.id] = value?.score ?? null;
      remarkResults[column.id] = value?.remark ?? null;
      primaryLevels[column.id] = value?.level ?? null;
      comments[column.id] = value?.comment ?? null;
    }
    let average: number | null = null;
    let result: GradebookStudentRow["result"] = null;
    let provisional = false;
    if (policy.engine === "SECONDARY_NUMERIC") {
      const txScores = txColumns.slice(0, policy.txCount).map((column) => scores[column.id]);
      average = calculateSecondarySemesterAverage({ tx: txScores, midterm: midterm ? scores[midterm.id] : null, final: final ? scores[final.id] : null });
      provisional = average === null;
    } else if (policy.engine === "SECONDARY_REMARK_ONLY") {
      const required = [...txColumns.slice(0, policy.txCount), ...(midterm ? [midterm] : []), ...(final ? [final] : [])];
      const remark = resolveRemarkOnlyResult(required.map((column) => remarkResults[column.id]));
      provisional = remark.provisional;
      result = remark.result;
    } else {
      const values = primaryColumns.map((column) => primaryLevels[column.id]);
      provisional = values.some((value) => !value);
      result = values.includes("NOT_COMPLETE") ? "NOT_COMPLETE" : values.includes("COMPLETE") ? "COMPLETE" : values.length > 0 && !provisional ? "EXCELLENT_COMPLETE" : null;
    }
    return { student_id: student.id, full_name: student.full_name, student_code: student.student_code, scores, remarkResults, primaryLevels, comments, result, average, provisional };
  });
  rows.sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name, a.student_code, b.student_code));
  return {
    gradebook_id: gradebookId, subject_id: subjectId, term, school_year: schoolYear, education_level: educationLevel, grade,
    policy_version: policy.policyVersion, engine: policy.engine, assessment_mode: policy.assessmentMode, policy, columns, rows,
    totalWeight: policy.engine === "SECONDARY_NUMERIC" ? columns.reduce((sum, column) => sum + (column.weight ?? 0), 0) : 0,
    distribution: buildDistribution(policy, rows), missingAssessmentCount: rows.filter((row) => row.provisional).length,
    reviewRequiredCount: allColumns.filter((column) => column.migration_status === "REVIEW_REQUIRED").length,
  };
}

/**
 * Kết quả môn chỉ nhận xét từ danh sách ô đánh giá bắt buộc.
 *
 * Danh sách rỗng phải là "chưa đánh giá", **không** phải "Đạt". Trước đây
 * `[].some(...)` trả false nên môn chưa có cột nào (lần đầu mở bảng điểm, cột
 * đang được sinh) bị báo là PASS — học sinh được ghi Đạt một môn chưa hề chấm,
 * và xếp loại TT22 ăn theo con số sai đó. Nhánh tiểu học vốn đã chặn bằng
 * `values.length > 0`; nhánh này thì chưa.
 */
export function resolveRemarkOnlyResult(
  values: Array<GradebookRemarkResult | null | undefined>,
): { provisional: boolean; result: GradebookRemarkResult } {
  const provisional = values.length === 0 || values.some((value) => !value || value === "NOT_ASSESSED");
  if (provisional) return { provisional: true, result: "NOT_ASSESSED" };
  return { provisional: false, result: values.includes("NOT_PASS") ? "NOT_PASS" : "PASS" };
}

export interface SaveGradeOptions { overrideReason?: string; }

async function loadColumnAssessment(db: SupabaseClient, columnId: string) {
  const { data, error } = await db.from("homeroom_grade_columns").select("max_score, kind, migration_status, homeroom_gradebooks(engine, assessment_mode)").eq("id", columnId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HomeroomNotFoundError("Không tìm thấy cột đánh giá");
  const book = Array.isArray(data.homeroom_gradebooks) ? data.homeroom_gradebooks[0] : data.homeroom_gradebooks;
  return { ...data, maxScore: Number(data.max_score), kind: String(data.kind ?? "REGULAR"), migrationStatus: String(data.migration_status ?? "MIGRATED"), engine: String((book as Record<string, unknown> | null)?.engine ?? "SECONDARY_NUMERIC") };
}

export async function saveGradeEntry(db: SupabaseClient, columnId: string, studentId: string, score: number | null, opts: SaveGradeOptions = {}): Promise<void> {
  const column = await loadColumnAssessment(db, columnId);
  if (column.engine !== "SECONDARY_NUMERIC") throw new HomeroomValidationError([{ field: "score", message: "Cột này không nhận điểm số" }]);
  if (column.migrationStatus === "REVIEW_REQUIRED") throw new HomeroomValidationError([{ field: "column", message: "Cột cũ cần được rà soát trước khi nhập điểm" }]);
  if (score !== null && !isScoreWithinRange(score, column.maxScore)) throw new HomeroomValidationError([{ field: "score", message: `Điểm phải trong khoảng 0–${column.maxScore}` }]);
  const { data: { user } } = await db.auth.getUser();
  const { error } = await db.from("homeroom_grade_entries").upsert({ grade_column_id: columnId, student_id: studentId, score, remark_result: null, primary_level: null, source: "manual", overridden: Boolean(opts.overrideReason), override_reason: opts.overrideReason ?? null, updated_by: user?.id ?? null }, { onConflict: "grade_column_id,student_id" });
  if (error) throw error;
}

export async function saveGradeRemark(db: SupabaseClient, columnId: string, studentId: string, value: GradebookRemarkResult | null, comment?: string | null): Promise<void> {
  const column = await loadColumnAssessment(db, columnId);
  if (column.engine !== "SECONDARY_REMARK_ONLY" || !isRemarkResult(value ?? "NOT_ASSESSED")) throw new HomeroomValidationError([{ field: "remark_result", message: "Giá trị phải là Đạt, Chưa đạt hoặc Chưa đánh giá" }]);
  const { data: { user } } = await db.auth.getUser();
  const { error } = await db.from("homeroom_grade_entries").upsert({ grade_column_id: columnId, student_id: studentId, score: null, remark_result: value, primary_level: null, comment: comment ?? null, source: "manual", updated_by: user?.id ?? null }, { onConflict: "grade_column_id,student_id" });
  if (error) throw error;
}

export async function savePrimaryAssessment(db: SupabaseClient, columnId: string, studentId: string, score: number | null, level: GradebookPrimaryLevel | null, comment?: string | null): Promise<void> {
  const column = await loadColumnAssessment(db, columnId);
  if (column.engine !== "PRIMARY_REMARK_LEVEL") throw new HomeroomValidationError([{ field: "primary_level", message: "Cột này không thuộc đánh giá Tiểu học" }]);
  if (score !== null && !isPrimaryPeriodicScoreValid(score)) throw new HomeroomValidationError([{ field: "score", message: "Điểm KTĐK phải là số nguyên từ 0 đến 10" }]);
  if (level !== null && !isPrimaryLevel(level)) throw new HomeroomValidationError([{ field: "primary_level", message: "Mức đánh giá không hợp lệ" }]);
  const { data: { user } } = await db.auth.getUser();
  const { error } = await db.from("homeroom_grade_entries").upsert({ grade_column_id: columnId, student_id: studentId, score, remark_result: null, primary_level: level, comment: comment ?? null, source: "manual", updated_by: user?.id ?? null }, { onConflict: "grade_column_id,student_id" });
  if (error) throw error;
}

export async function createAssessmentColumn(db: SupabaseClient, gradebookId: string, input: { source_type?: AssessmentSourceType; label?: string }): Promise<string> {
  const { data: book, error: bookError } = await db.from("homeroom_gradebooks").select("engine, assessment_mode, annual_periods, homeroom_classes(education_level)").eq("id", gradebookId).maybeSingle();
  if (bookError) throw bookError;
  if (!book || (book.engine !== "SECONDARY_NUMERIC" && book.engine !== "SECONDARY_REMARK_ONLY")) throw new HomeroomValidationError([{ field: "gradebook", message: "Cấp học này không dùng cột đánh giá TX kiểu trung học" }]);
  const classRow = Array.isArray(book.homeroom_classes) ? book.homeroom_classes[0] : book.homeroom_classes;
  if (input.source_type === "SPECIALIZED_TOPIC" && normalizeEducationLevel((classRow as { education_level?: unknown } | null)?.education_level) !== "UPPER_SECONDARY") {
    throw new HomeroomValidationError([{ field: "source_type", message: "Cụm chuyên đề chỉ áp dụng cho THPT" }]);
  }
  const { data: current, error } = await db.from("homeroom_grade_columns").select("sequence_no, sort_order").eq("gradebook_id", gradebookId).eq("kind", "REGULAR").order("sort_order");
  if (error) throw error;
  const maxTx = book.engine === "SECONDARY_REMARK_ONLY" ? 2 : resolveTxCount(book.annual_periods == null ? null : Number(book.annual_periods));
  if ((current ?? []).length >= maxTx) throw new HomeroomValidationError([{ field: "gradebook", message: `Đã đủ ${maxTx} cột đánh giá TX theo policy` }]);
  const sequenceNo = (current ?? []).reduce((max, column) => Math.max(max, Number(column.sequence_no ?? 0)), 0) + 1;
  const { data, error: insertError } = await db.from("homeroom_grade_columns").insert({ gradebook_id: gradebookId, name: `TX${sequenceNo}`, assessment_type: "regular", max_score: 10, weight: book.engine === "SECONDARY_NUMERIC" ? 1 : 0, sort_order: Number((current ?? []).at(-1)?.sort_order ?? -1) + 1, kind: "REGULAR", sequence_no: sequenceNo, source_type: input.source_type ?? "OTHER", migration_status: "MIGRATED", metadata: { label: input.label ?? null } }).select("id").single();
  if (insertError) throw insertError;
  return data.id as string;
}

/** Backward-compatible low-level insertion for assignment integrations. */
export async function createGradeColumn(db: SupabaseClient, gradebookId: string, input: { name: string; assessment_type?: string | null; max_score?: number; weight?: number; sort_order?: number }): Promise<string> {
  if (!input.name?.trim()) throw new HomeroomValidationError([{ field: "name", message: "Thiếu tên cột" }]);
  const { data, error } = await db.from("homeroom_grade_columns").insert({ gradebook_id: gradebookId, name: input.name.trim(), assessment_type: input.assessment_type ?? "regular", max_score: input.max_score ?? 10, weight: input.weight ?? 1, sort_order: input.sort_order ?? 0, kind: "REGULAR", sequence_no: null, source_type: "OTHER", migration_status: "MIGRATED" }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function deleteGradeColumn(db: SupabaseClient, columnId: string): Promise<void> {
  const { error } = await db.from("homeroom_grade_columns").delete().eq("id", columnId);
  if (error) throw error;
}
