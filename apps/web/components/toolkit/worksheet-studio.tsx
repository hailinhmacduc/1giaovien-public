"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCircle2, Download, FileCheck2, FileText, Loader2, PencilLine, Sparkles, Users, X } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { buttonClassName } from "../ui/button.js";
import { pollWorksheetDocument } from "../../lib/worksheets/poll-document.js";
import { worksheetErrorMessage } from "../../lib/worksheets/error-messages.js";
import { requestQueuedAi } from "../../lib/ai/poll-interactive-job.js";

type WorksheetPurpose = "WARM_UP" | "DISCOVERY" | "PRACTICE" | "GROUP_ACTIVITY" | "EXIT_TICKET" | "HOMEWORK";
type WorksheetDifficulty = "BASIC" | "BASIC_TO_APPLY" | "STANDARD" | "ADVANCED";
type WorksheetSourceType = "LESSON_PLAN" | "TEXTBOOK" | "FREE_TEXT";
type WorksheetView = "student" | "teacher";
type Stage = "idle" | "planning" | "blueprint" | "generating" | "editing";

export interface WorksheetStudioLesson {
  id: string;
  title: string;
  current_version_id: string | null;
  version_number?: number;
}

interface WorksheetSettings {
  sourceType: WorksheetSourceType;
  lessonPlanVersionId: string | null;
  textbookScope?: { gradeId: number; subjectId: string; editionId: string; textbookLessonId: string };
  freeTitle?: string;
  freeGrade?: number;
  freeSubject?: string;
  freeText?: string;
  worksheetType: WorksheetPurpose;
  targetMinutes: number;
  questionRange: { min: number; max: number };
  difficulty: WorksheetDifficulty;
  variantMode: "SINGLE";
  includeTeacherAnswer: boolean;
}

interface BlueprintSection {
  id: string;
  title: string;
  purpose: string;
  questionCount: number;
  estimatedMinutes: number;
  learningOutcomeIds: string[];
  difficultyMix: Record<string, number>;
}

interface Blueprint {
  schemaVersion: "worksheet-blueprint-v1";
  sourceLessonPlanVersionId: string;
  worksheetType: WorksheetPurpose;
  sections: BlueprintSection[];
  totalQuestionCount: number;
  estimatedMinutes: number;
  learningOutcomeIds: string[];
  difficultyBalance: Record<string, number>;
}

interface WorksheetQuestion {
  id: string;
  type: string;
  prompt: string | Record<string, unknown>;
  answer?: unknown;
  explanation?: string;
  difficulty?: string;
  estimated_seconds: number;
  learning_outcome_ids: string[];
  points?: number | null;
  source_refs?: unknown[];
}

type WorksheetQuestionUpdate = Pick<WorksheetQuestion, "prompt" | "answer" | "explanation">;

interface RewriteSuggestion {
  sectionId: string;
  questionId: string;
  revisionNo: number;
  document: WorksheetDocument;
}

interface WorksheetDocument {
  version: "1.0";
  metadata: { title: string; subject: string; grade: string | number; worksheet_type: WorksheetPurpose; target_minutes: number; variant: string | null };
  sections: Array<{ id: string; title: string; purpose: string; questions: WorksheetQuestion[] }>;
  layout: { paper: "A4"; target_pages: number | null; student_name_field: boolean; class_field: boolean; show_vietnamese_ornament: boolean };
}

const PURPOSES: Array<{ value: WorksheetPurpose; label: string; helper: string }> = [
  { value: "WARM_UP", label: "Khởi động", helper: "Gợi nhớ kiến thức" },
  { value: "DISCOVERY", label: "Khám phá", helper: "Hình thành hiểu biết" },
  { value: "PRACTICE", label: "Luyện tập", helper: "Củng cố kĩ năng" },
  { value: "GROUP_ACTIVITY", label: "Hoạt động nhóm", helper: "Hợp tác tạo sản phẩm" },
  { value: "EXIT_TICKET", label: "Phiếu cuối giờ", helper: "Kiểm tra nhanh" },
  { value: "HOMEWORK", label: "Về nhà", helper: "Ôn tập và vận dụng" },
];

const SOURCE_OPTIONS: Array<{ value: WorksheetSourceType; label: string; helper: string }> = [
  { value: "LESSON_PLAN", label: "Giáo án", helper: "Nguồn đã ghim" },
  { value: "TEXTBOOK", label: "SGK", helper: "Bám sát bài đã kiểm duyệt" },
  { value: "FREE_TEXT", label: "Mô tả tự do", helper: "Tự mô tả nội dung bài" },
];

interface WorksheetSourceGrade { id: number; name_vi: string }
interface WorksheetSourceSubject { id: string; name_vi: string }
interface WorksheetTextbookEdition { id: string; textbookTitle: string; editionLabel: string; groundingReady?: boolean }
interface WorksheetTextbookLesson { id: string; edition_id: string; lesson_title: string; lesson_code: string | null; page_start: number | null; page_end: number | null }

const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export function WorksheetStudio({ lessons, initialVersionId, sourceGrades: initialSourceGrades = [], sourceSubjects: initialSourceSubjects = [], onVersionChange, sourceLoading = false }: { lessons: WorksheetStudioLesson[]; initialVersionId?: string; sourceGrades?: WorksheetSourceGrade[]; sourceSubjects?: WorksheetSourceSubject[]; onVersionChange?: (versionId: string) => void; sourceLoading?: boolean }) {
  const eligibleLessons = useMemo(() => lessons.filter((lesson) => lesson.current_version_id), [lessons]);
  const firstVersion = eligibleLessons[0]?.current_version_id ?? "";
  const startVersion = initialVersionId && eligibleLessons.some((lesson) => lesson.current_version_id === initialVersionId) ? initialVersionId : firstVersion;
  const [versionId, setVersionId] = useState(startVersion);
  const effectiveVersionId = eligibleLessons.some((lesson) => lesson.current_version_id === versionId) ? versionId : startVersion;
  const [sourceType, setSourceType] = useState<WorksheetSourceType>("LESSON_PLAN");
  const sourceGrades = initialSourceGrades;
  const sourceSubjects = initialSourceSubjects;
  const [sourceGrade, setSourceGrade] = useState(12);
  const [sourceSubjectId, setSourceSubjectId] = useState("");
  const [textbookEditions, setTextbookEditions] = useState<WorksheetTextbookEdition[]>([]);
  const [textbookLessons, setTextbookLessons] = useState<WorksheetTextbookLesson[]>([]);
  const [textbookEditionId, setTextbookEditionId] = useState("");
  const [textbookLessonId, setTextbookLessonId] = useState("");
  const [freeTitle, setFreeTitle] = useState("");
  const [freeGrade, setFreeGrade] = useState(12);
  const [freeSubject, setFreeSubject] = useState("Toán");
  const [freeText, setFreeText] = useState("");
  const [purpose, setPurpose] = useState<WorksheetPurpose>("PRACTICE");
  const [targetMinutes, setTargetMinutes] = useState(15);
  const [minQuestions, setMinQuestions] = useState(4);
  const [maxQuestions, setMaxQuestions] = useState(8);
  const [difficulty, setDifficulty] = useState<WorksheetDifficulty>("STANDARD");
  const [includeTeacherAnswer, setIncludeTeacherAnswer] = useState(true);
  const [stage, setStage] = useState<Stage>("idle");
  const [worksheetId, setWorksheetId] = useState<string | null>(null);
  const [revisionNo, setRevisionNo] = useState(1);
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [document, setDocument] = useState<WorksheetDocument | null>(null);
  const [view, setView] = useState<WorksheetView>("teacher");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [rewritingQuestionId, setRewritingQuestionId] = useState<string | null>(null);
  const [rewriteSuggestion, setRewriteSuggestion] = useState<RewriteSuggestion | null>(null);
  const rewritingQuestionRef = useRef<string | null>(null);
  const saveTimer = useRef<number | null>(null);
  const documentRef = useRef<WorksheetDocument | null>(null);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; if (saveTimer.current) window.clearTimeout(saveTimer.current); }, []);
  useEffect(() => { documentRef.current = document; }, [document]);
  useEffect(() => {
    if (versionId !== effectiveVersionId) setVersionId(effectiveVersionId);
  }, [effectiveVersionId, versionId]);

  useEffect(() => {
    if (sourceType !== "TEXTBOOK" || !sourceSubjectId) return;
    let cancelled = false;
    const editionQuery = textbookEditionId ? `&editionId=${encodeURIComponent(textbookEditionId)}` : "";
    void fetch(`/api/textbooks/grounding-options?grade=${sourceGrade}&subjectId=${encodeURIComponent(sourceSubjectId)}${editionQuery}`)
      .then(async (response) => response.ok ? response.json() as Promise<{ editions?: WorksheetTextbookEdition[]; lessons?: WorksheetTextbookLesson[] }> : null)
      .then((body) => {
        if (cancelled || !body) return;
        if (!textbookEditionId) setTextbookEditions(body.editions ?? []);
        // The endpoint already returns only certified, grounding-eligible lessons.
        setTextbookLessons(body.lessons ?? []);
        if (textbookLessonId && !(body.lessons ?? []).some((lesson) => lesson.id === textbookLessonId)) setTextbookLessonId("");
      })
      .catch(() => { if (!cancelled) { setTextbookEditions([]); setTextbookLessons([]); } });
    return () => { cancelled = true; };
  }, [sourceType, sourceGrade, sourceSubjectId, textbookEditionId]);

  useEffect(() => {
    if (!effectiveVersionId || sourceType !== "LESSON_PLAN") return;
    setStage("idle"); setWorksheetId(null); setBlueprint(null); setDocument(null); setError(null); setNotice(null);
    void loadExisting(effectiveVersionId);
  }, [effectiveVersionId, sourceType]);

  async function loadExisting(selectedVersion: string) {
    try {
      const listResponse = await fetch(`/api/worksheets?lessonPlanVersionId=${encodeURIComponent(selectedVersion)}`);
      if (!listResponse.ok) return;
      const list = await listResponse.json() as { items?: Array<{ id: string; status: string }> };
      const existing = list.items?.[0];
      if (!existing) return;
      const detailResponse = await fetch(`/api/worksheets/${encodeURIComponent(existing.id)}?view=teacher`);
      if (!detailResponse.ok) return;
      const detail = await detailResponse.json() as { worksheet: { status: string; current_revision_id?: string }; revision?: { revision_no: number; blueprint?: Blueprint | null; document?: WorksheetDocument | null } | null };
      if (!mounted.current) return;
      setWorksheetId(existing.id);
      const revision = detail.revision;
      if (revision?.revision_no) setRevisionNo(revision.revision_no);
      if (revision?.document) { setDocument(revision.document); setStage("editing"); }
      else if (revision?.blueprint) { setBlueprint(revision.blueprint); setStage("blueprint"); }
    } catch { /* An empty list is a valid first-run state. */ }
  }

  const selectedTextbookLesson = textbookLessons.find((lesson) => lesson.id === textbookLessonId);
  const sourceReady = sourceType === "LESSON_PLAN"
    ? Boolean(effectiveVersionId)
    : sourceType === "TEXTBOOK"
      ? Boolean(sourceSubjectId && textbookEditionId && selectedTextbookLesson)
      : Boolean(freeTitle.trim() && freeText.trim().length >= 20 && freeSubject.trim());
  const settings: WorksheetSettings = {
    sourceType, lessonPlanVersionId: sourceType === "LESSON_PLAN" ? effectiveVersionId : null, worksheetType: purpose, targetMinutes,
    questionRange: { min: Math.min(minQuestions, maxQuestions), max: Math.max(minQuestions, maxQuestions) },
    difficulty, variantMode: "SINGLE", includeTeacherAnswer,
    ...(sourceType === "TEXTBOOK" && selectedTextbookLesson && sourceSubjectId && textbookEditionId ? {
      textbookScope: { gradeId: sourceGrade, subjectId: sourceSubjectId, editionId: textbookEditionId, textbookLessonId: selectedTextbookLesson.id },
    } : {}),
    ...(sourceType === "FREE_TEXT" ? { freeTitle: freeTitle.trim(), freeGrade, freeSubject: freeSubject.trim(), freeText: freeText.trim() } : {}),
  };

  function changeSourceType(next: WorksheetSourceType) {
    setSourceType(next);
    setStage("idle");
    setWorksheetId(null);
    setBlueprint(null);
    setDocument(null);
    setRewriteSuggestion(null);
    setError(null);
    setNotice(null);
  }

  async function plan() {
    if (!sourceReady) {
      setError(sourceType === "LESSON_PLAN" ? "Hãy chọn một giáo án đã lưu." : sourceType === "TEXTBOOK" ? "Hãy chọn SGK và một bài đã được kiểm duyệt." : "Hãy nhập đủ tên bài, môn, lớp và mô tả ít nhất 20 ký tự.");
      return;
    }
    setStage("planning"); setError(null); setNotice(null); setDocument(null);
    try {
      const body = await requestQueuedAi<{ worksheetId: string; revisionNo: number; blueprint: Blueprint }>("/api/worksheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      setWorksheetId(body.worksheetId); setRevisionNo(Number(body.revisionNo ?? 1)); setBlueprint(body.blueprint as Blueprint); setStage("blueprint");
      setNotice("Đã tạo kế hoạch. Hãy xem lại mục tiêu và số lượng câu trước khi sinh phiếu.");
    } catch (planError) { setStage("idle"); setError(worksheetErrorMessage("plan", planError)); }
  }

  async function generate() {
    if (!worksheetId) return;
    setStage("generating"); setError(null); setNotice(null);
    try {
      const response = await fetch(`/api/worksheets/${encodeURIComponent(worksheetId)}/generate`, { method: "POST" });
      // A retry can legitimately return 409 while the original worker job is still
      // running or has just completed. The detail poll below is the source of truth.
      if (!response.ok && response.status !== 409) {
        const body = await response.json().catch(() => ({})) as { error?: unknown };
        throw new Error(typeof body.error === "string" ? body.error : "generate_failed");
      }
      const result = await pollWorksheetDocument<WorksheetDocument>(worksheetId);
      setDocument(result.document); setRevisionNo(result.revisionNo); setStage("editing"); setNotice("Phiếu học tập đã sẵn sàng để chỉnh sửa.");
    } catch (generateError) { setStage("blueprint"); setError(worksheetErrorMessage("generate", generateError)); }
  }

  function changeQuestion(sectionId: string, questionId: string, update: WorksheetQuestionUpdate) {
    setDocument((current) => {
      if (!current) return current;
      const next = { ...current, sections: current.sections.map((section) => section.id !== sectionId ? section : ({ ...section, questions: section.questions.map((question) => question.id === questionId ? { ...question, ...update } : question) })) };
      documentRef.current = next;
      return next;
    });
    scheduleSave();
  }

  function scheduleSave() {
    if (!worksheetId || !documentRef.current) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void saveDocument(); }, 800);
  }

  async function saveDocument(expectedRevisionNo = revisionNo, nextDocument = documentRef.current) {
    if (!worksheetId || !nextDocument) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/worksheets/${encodeURIComponent(worksheetId)}/document`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revisionNo: expectedRevisionNo, document: nextDocument }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "save_failed");
      setRevisionNo(Number(body.revisionNo ?? revisionNo)); setNotice("Đã lưu thay đổi.");
    } catch (saveError) {
      setError(worksheetErrorMessage("save", saveError));
    } finally { setSaving(false); }
  }

  async function rewriteQuestion(sectionId: string, questionId: string) {
    if (!worksheetId || rewritingQuestionRef.current) return;
    rewritingQuestionRef.current = questionId;
    setRewritingQuestionId(questionId);
    setError(null);
    try {
      const body = await requestQueuedAi<{ revisionNo: number; document: WorksheetDocument }>(
        `/api/worksheets/${encodeURIComponent(worksheetId)}/questions/${encodeURIComponent(questionId)}/rewrite`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revisionNo, mode: "suggest", instruction: "Diễn đạt rõ ràng, phù hợp với học sinh và giữ nguyên mục tiêu; trình bày câu hỏi bằng tiếng Việt tự nhiên, không trả về JSON trong phần nội dung hiển thị." }) },
      );
      setRewriteSuggestion({ sectionId, questionId, revisionNo: Number(body.revisionNo ?? revisionNo), document: body.document as WorksheetDocument });
      setNotice("AI đã tạo một đề xuất. Hãy xem và chấp nhận nếu phù hợp.");
    } catch (rewriteError) {
      setError(worksheetErrorMessage("rewrite", rewriteError));
    } finally {
      rewritingQuestionRef.current = null;
      setRewritingQuestionId(null);
    }
  }

  function acceptRewriteSuggestion() {
    if (!rewriteSuggestion) return;
    const suggestion = rewriteSuggestion;
    setRewriteSuggestion(null);
    documentRef.current = suggestion.document;
    setDocument(suggestion.document);
    setRevisionNo(suggestion.revisionNo);
    void saveDocument(suggestion.revisionNo, suggestion.document);
    setNotice("Đã áp dụng đề xuất của AI và đang lưu phiếu.");
  }

  async function exportDocument(exportView: "STUDENT" | "TEACHER") {
    if (!worksheetId) return;
    setExporting(true); setError(null);
    try {
      const response = await fetch(`/api/worksheets/${encodeURIComponent(worksheetId)}/exports`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ view: exportView === "STUDENT" ? "student" : "teacher" }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "export_failed");
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        const download = await fetch(`/api/worksheets/exports/${encodeURIComponent(body.exportId)}/download`);
        if (download.ok) { const result = await download.json() as { url: string }; window.location.assign(result.url); return; }
      }
      throw new Error("export_timeout");
    } catch (exportError) { setError(worksheetErrorMessage("export", exportError)); }
    finally { setExporting(false); }
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold text-ink-900">Phiếu học tập</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-ink-500">Thiết kế phiếu bám sát nguồn nội dung đã chọn, xem trước kế hoạch rồi chỉnh sửa trực tiếp trên khổ A4.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700"><FileCheck2 className="h-4 w-4" aria-hidden="true" /> {SOURCE_OPTIONS.find((item) => item.value === sourceType)?.label ?? "Nguồn"}</span>
      </header>

      <Card decor className="print:hidden">
        <div className="flex flex-col gap-5">
          <div>
            <p className="font-semibold text-ink-900">Chọn nguồn nội dung</p>
            <p className="mt-1 text-sm text-ink-500">Chọn đúng nguồn để AI tạo phiếu bám sát nội dung bạn muốn sử dụng.</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3" role="tablist" aria-label="Nguồn nội dung">
            {SOURCE_OPTIONS.map((item) => <button key={item.value} type="button" role="tab" aria-selected={sourceType === item.value} onClick={() => changeSourceType(item.value)} className={`rounded-xl border px-3 py-3 text-left text-sm transition ${sourceType === item.value ? "border-2 border-brand-400 bg-brand-50 font-semibold text-brand-800" : "border-canvas-200 bg-canvas-50 text-ink-700 hover:border-brand-200"}`}><span className="font-semibold">{item.label}</span><span className="block text-xs text-ink-500">{item.helper}</span></button>)}
          </div>
          {sourceType === "LESSON_PLAN" ? <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Giáo án đã lưu
            <select aria-label="Giáo án" value={effectiveVersionId} onChange={(event) => { setVersionId(event.target.value); onVersionChange?.(event.target.value); }} disabled={sourceLoading || stage === "planning" || stage === "generating"} className={inputClass}>
              {eligibleLessons.length === 0 ? <option value="">Chưa có giáo án đã lưu</option> : eligibleLessons.map((lesson) => <option key={lesson.current_version_id} value={lesson.current_version_id ?? ""}>{lesson.title}{lesson.version_number ? ` · phiên bản ${lesson.version_number}` : ""}</option>)}
            </select>
            {sourceLoading ? <span role="status" className="text-xs font-normal text-ink-500">Đang cập nhật lựa chọn giáo án…</span> : null}
          </label> : null}
          {sourceType === "TEXTBOOK" ? <div className="grid gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Lớp<select aria-label="Lớp SGK" value={sourceGrade} onChange={(event) => { setSourceGrade(Number(event.target.value)); setTextbookEditionId(""); setTextbookLessonId(""); }} className={inputClass}>{(sourceGrades.length > 0 ? sourceGrades : Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name_vi: `Lớp ${index + 1}` }))).map((grade) => <option key={grade.id} value={grade.id}>{grade.name_vi}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Môn<select aria-label="Môn SGK" value={sourceSubjectId} onChange={(event) => { setSourceSubjectId(event.target.value); setTextbookEditionId(""); setTextbookLessonId(""); }} className={inputClass}><option value="">Chọn môn</option>{sourceSubjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700 sm:col-span-2">Bộ SGK<select aria-label="Bộ SGK" value={textbookEditionId} onChange={(event) => { setTextbookEditionId(event.target.value); setTextbookLessonId(""); }} disabled={!sourceSubjectId || textbookEditions.length === 0} className={inputClass}><option value="">Chọn bộ SGK</option>{textbookEditions.map((edition) => <option key={edition.id} value={edition.id}>{edition.textbookTitle} · {edition.editionLabel}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700 sm:col-span-2">Bài trong SGK<select aria-label="Bài trong SGK" value={textbookLessonId} onChange={(event) => setTextbookLessonId(event.target.value)} disabled={!textbookEditionId || textbookLessons.length === 0} className={inputClass}><option value="">Chọn bài đã kiểm duyệt</option>{textbookLessons.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.lesson_code ? `${lesson.lesson_code}. ` : ""}{lesson.lesson_title}{lesson.page_start && lesson.page_end ? ` · tr. ${lesson.page_start}–${lesson.page_end}` : ""}</option>)}</select></label>
            <p className="text-xs text-ink-600 sm:col-span-2">Chỉ các bài SGK đã có phạm vi trang và nguồn kiểm duyệt mới được dùng để tạo phiếu.</p>
          </div> : null}
          {sourceType === "FREE_TEXT" ? <div className="grid gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700 sm:col-span-2">Tên bài<input aria-label="Tên bài mô tả tự do" className={inputClass} value={freeTitle} onChange={(event) => setFreeTitle(event.target.value)} placeholder="Ví dụ: Đường tiệm cận của đồ thị hàm số" /></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Lớp<select aria-label="Lớp mô tả tự do" className={inputClass} value={freeGrade} onChange={(event) => setFreeGrade(Number(event.target.value))}>{(sourceGrades.length > 0 ? sourceGrades : Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name_vi: `Lớp ${index + 1}` }))).map((grade) => <option key={grade.id} value={grade.id}>{grade.name_vi}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Môn<input aria-label="Môn mô tả tự do" className={inputClass} value={freeSubject} onChange={(event) => setFreeSubject(event.target.value)} placeholder="Toán" /></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700 sm:col-span-2">Mô tả nội dung<textarea aria-label="Mô tả nội dung tự do" rows={5} className={inputClass} value={freeText} onChange={(event) => setFreeText(event.target.value)} placeholder="Nêu kiến thức trọng tâm, đối tượng học sinh, yêu cầu cần đạt và bối cảnh bài học..." /><span className="text-xs font-normal text-ink-500">Tối thiểu 20 ký tự · {freeText.length}/20.000</span></label>
          </div> : null}
        </div>
      </Card>

      <Card className="print:hidden">
        <div className="flex flex-col gap-4">
          <div><p className="font-semibold text-ink-900">Mục đích phiếu</p><p className="mt-1 text-sm text-ink-500">Chọn hoạt động phù hợp với tiến trình dạy học.</p></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PURPOSES.map((item) => <button key={item.value} type="button" onClick={() => setPurpose(item.value)} className={`rounded-xl border p-3 text-left transition ${purpose === item.value ? "border-brand-400 bg-brand-50 ring-2 ring-brand-100" : "border-canvas-200 bg-canvas-50 hover:border-brand-200"}`}><span className="flex items-center justify-between text-sm font-semibold text-ink-900">{item.label}{purpose === item.value ? <CheckCircle2 className="h-4 w-4 text-brand-600" aria-hidden="true" /> : null}</span><span className="mt-1 block text-xs text-ink-500">{item.helper}</span></button>)}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Thời lượng dự kiến (phút)<input aria-label="Thời lượng dự kiến (phút)" className={inputClass} type="number" min={1} max={180} value={targetMinutes} onChange={(event) => setTargetMinutes(Math.max(1, Math.min(180, Number(event.target.value) || 1)))} /></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Số câu tối thiểu<input aria-label="Số câu tối thiểu" className={inputClass} type="number" min={1} max={60} value={minQuestions} onChange={(event) => setMinQuestions(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} /></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Số câu tối đa<input aria-label="Số câu tối đa" className={inputClass} type="number" min={1} max={60} value={maxQuestions} onChange={(event) => setMaxQuestions(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} /></label>
            <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Mức độ<select aria-label="Mức độ" className={inputClass} value={difficulty} onChange={(event) => setDifficulty(event.target.value as WorksheetDifficulty)}><option value="BASIC">Cơ bản</option><option value="BASIC_TO_APPLY">Cơ bản đến vận dụng</option><option value="STANDARD">Chuẩn</option><option value="ADVANCED">Nâng cao</option></select></label>
          </div>
          <label className="inline-flex w-fit items-center gap-2 rounded-lg border border-canvas-200 bg-canvas-50 px-3 py-2 text-sm text-ink-700"><input type="checkbox" checked={includeTeacherAnswer} onChange={(event) => setIncludeTeacherAnswer(event.target.checked)} />Kèm đáp án trong bản giáo viên</label>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-canvas-200 pt-4"><p className="text-xs text-ink-500">Nguồn đã chọn được chụp lại tại thời điểm lập kế hoạch; AI chỉ tạo nội dung bám theo nguồn đó.</p><button type="button" onClick={() => void plan()} disabled={sourceLoading || !sourceReady || stage === "planning" || stage === "generating"} className={buttonClassName("primary", "w-full sm:w-auto")}><Sparkles className="h-4 w-4" aria-hidden="true" />{stage === "planning" ? "Đang lập kế hoạch..." : "Lập kế hoạch phiếu học tập"}</button></div>
        </div>
      </Card>

      {error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 print:hidden">{error}</p> : null}
      {notice ? <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 print:hidden">{notice}</p> : null}
      {stage === "blueprint" && blueprint ? <div className="print:hidden"><BlueprintReview blueprint={blueprint} onGenerate={() => void generate()} generating={false} /></div> : null}
      {stage === "generating" ? <Card className="print:hidden"><div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-500"><Loader2 className="h-5 w-5 animate-spin text-brand-600" aria-hidden="true" />Đang tạo phiếu từ kế hoạch đã duyệt...</div></Card> : null}
      {stage === "editing" && document ? <WorksheetEditor document={document} view={view} onViewChange={setView} onQuestionChange={changeQuestion} onRewrite={rewriteQuestion} rewritingQuestionId={rewritingQuestionId} rewriteSuggestion={rewriteSuggestion} onAcceptRewriteSuggestion={acceptRewriteSuggestion} onDismissRewriteSuggestion={() => { setRewriteSuggestion(null); setNotice(null); }} saving={saving} exporting={exporting} onExport={exportDocument} onPrint={() => window.print()} /> : null}
      {sourceType === "LESSON_PLAN" && eligibleLessons.length === 0 ? <Card className="print:hidden"><div className="flex flex-col items-center gap-3 py-8 text-center"><Users className="h-8 w-8 text-ink-300" aria-hidden="true" /><p className="text-sm text-ink-600">Hãy lưu ít nhất một giáo án để bắt đầu tạo phiếu học tập, hoặc chọn một trong ba nguồn khác.</p></div></Card> : null}
    </div>
  );
}

function BlueprintReview({ blueprint, onGenerate, generating }: { blueprint: Blueprint; onGenerate: () => void; generating: boolean }) {
  const purpose = PURPOSES.find((item) => item.value === blueprint.worksheetType);
  return <Card decor><div className="flex flex-col gap-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Bước 2 · Xem lại kế hoạch</p><h2 className="mt-1 text-lg font-semibold text-ink-900">{purpose?.label ?? "Phiếu học tập"}</h2><p className="mt-1 text-sm text-ink-500">{blueprint.totalQuestionCount} câu · khoảng {blueprint.estimatedMinutes} phút · {blueprint.learningOutcomeIds.length} mục tiêu</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">Chờ duyệt</span></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{blueprint.sections.map((section, index) => <div key={section.id} className="rounded-xl border border-canvas-200 bg-canvas-50 p-3"><p className="text-xs font-semibold text-brand-700">Phần {index + 1}</p><p className="mt-1 text-sm font-semibold text-ink-900">{section.title}</p><p className="mt-1 text-xs text-ink-500">{section.questionCount} câu · {section.estimatedMinutes} phút</p><p className="mt-2 text-xs leading-5 text-ink-500">{section.purpose}</p></div>)}</div><div className="flex flex-wrap justify-end gap-3 border-t border-canvas-200 pt-4"><button type="button" onClick={onGenerate} disabled={generating} className={buttonClassName("primary")}><Check className="h-4 w-4" aria-hidden="true" />Duyệt kế hoạch & tạo phiếu</button></div></div></Card>;
}

interface PromptOption {
  label: string;
  text: string;
}

interface PromptViewModel {
  text: string;
  options: PromptOption[];
  note?: string;
  originalObject: Record<string, unknown> | null;
}

interface QuestionEditDraft {
  sectionId: string;
  questionId: string;
  promptText: string;
  options: PromptOption[];
  answer: string;
  explanation: string;
  originalPromptObject: Record<string, unknown> | null;
}

function promptViewModel(prompt: string | Record<string, unknown>): PromptViewModel {
  if (typeof prompt === "string") return { text: prompt, options: [], originalObject: null };
  const textKeys = ["question", "text", "prompt", "statement", "instruction", "content"];
  const textKey = textKeys.find((key) => typeof prompt[key] === "string");
  const text = textKey
    ? String(prompt[textKey])
    : Object.entries(prompt)
      .filter(([key, value]) => key !== "options" && key !== "choices" && key !== "answers" && key !== "note" && typeof value === "string")
      .map(([, value]) => String(value))
      .join(" ");
  const optionsValue = prompt.options ?? prompt.choices ?? prompt.answers;
  const options = Array.isArray(optionsValue)
    ? optionsValue.map((value, index) => ({ label: String.fromCharCode(65 + index), text: String(value) }))
    : optionsValue && typeof optionsValue === "object"
      ? Object.entries(optionsValue).map(([label, value]) => ({ label, text: String(value) }))
      : [];
  return { text: text || "Nội dung câu hỏi", options, note: typeof prompt.note === "string" ? prompt.note : undefined, originalObject: prompt };
}

function answerText(answer: unknown): string {
  if (answer === null || answer === undefined) return "";
  if (Array.isArray(answer)) return answer.map(answerText).join(", ");
  if (typeof answer === "object") {
    const object = answer as Record<string, unknown>;
    for (const key of ["label", "value", "answer", "correct", "correctAnswer"]) {
      if (object[key] !== undefined && object[key] !== null) return answerText(object[key]);
    }
    return Object.entries(object).map(([key, value]) => `${key}: ${answerText(value)}`).join("; ");
  }
  return String(answer);
}

function PromptPreview({ prompt }: { prompt: string | Record<string, unknown> }) {
  const view = promptViewModel(prompt);
  return <div className="min-w-0 flex-1">
    <p className="whitespace-pre-wrap text-sm leading-6 text-ink-900">{view.text}</p>
    {view.options.length > 0 ? <div className="mt-2 grid gap-1 text-sm leading-6 text-ink-800">{view.options.map((option) => <p key={option.label} className="font-semibold">{option.label}. {option.text}</p>)}</div> : null}
    {view.note ? <p className="mt-2 text-xs italic leading-5 text-ink-500">{view.note}</p> : null}
  </div>;
}

function questionEditDraft(sectionId: string, question: WorksheetQuestion): QuestionEditDraft {
  const prompt = promptViewModel(question.prompt);
  return { sectionId, questionId: question.id, promptText: prompt.text, options: prompt.options, answer: answerText(question.answer), explanation: question.explanation ?? "", originalPromptObject: prompt.originalObject };
}

function promptFromDraft(draft: QuestionEditDraft): string | Record<string, unknown> {
  if (!draft.originalPromptObject && draft.options.length === 0) return draft.promptText.trim();
  const prompt = { ...(draft.originalPromptObject ?? {}) };
  const textKey = Object.prototype.hasOwnProperty.call(prompt, "text") ? "text" : "question";
  prompt[textKey] = draft.promptText.trim();
  if (draft.options.length > 0) prompt.options = Object.fromEntries(draft.options.map((option) => [option.label, option.text.trim()]));
  return prompt;
}

function findQuestion(document: WorksheetDocument, questionId: string): WorksheetQuestion | null {
  for (const section of document.sections) {
    const question = section.questions.find((item) => item.id === questionId);
    if (question) return question;
  }
  return null;
}

function WorksheetEditor({
  document,
  view,
  onViewChange,
  onQuestionChange,
  onRewrite,
  rewritingQuestionId,
  rewriteSuggestion,
  onAcceptRewriteSuggestion,
  onDismissRewriteSuggestion,
  saving,
  exporting,
  onExport,
  onPrint,
}: {
  document: WorksheetDocument;
  view: WorksheetView;
  onViewChange: (view: WorksheetView) => void;
  onQuestionChange: (sectionId: string, questionId: string, update: WorksheetQuestionUpdate) => void;
  onRewrite: (sectionId: string, questionId: string) => void;
  rewritingQuestionId: string | null;
  rewriteSuggestion: RewriteSuggestion | null;
  onAcceptRewriteSuggestion: () => void;
  onDismissRewriteSuggestion: () => void;
  saving: boolean;
  exporting: boolean;
  onExport: (view: "STUDENT" | "TEACHER") => void;
  onPrint: () => void;
}) {
  const [editingQuestion, setEditingQuestion] = useState<QuestionEditDraft | null>(null);

  function saveEditedQuestion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingQuestion) return;
    onQuestionChange(editingQuestion.sectionId, editingQuestion.questionId, {
      prompt: promptFromDraft(editingQuestion),
      answer: editingQuestion.answer.trim(),
      explanation: editingQuestion.explanation.trim() || undefined,
    });
    setEditingQuestion(null);
  }

  return (
    <>
      <Card className="print:border-0 print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-canvas-200 pb-4 print:hidden">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Bước 3 · Chỉnh sửa phiếu</p>
            <h2 className="mt-1 text-lg font-semibold text-ink-900">{document.metadata.title}</h2>
            <p className="mt-1 text-xs text-ink-500">Tự động lưu sau khi bạn dừng gõ {saving ? "· đang lưu..." : "· đã sẵn sàng"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="inline-flex rounded-lg border border-canvas-300 p-1" role="group" aria-label="Chế độ xem">
              <button type="button" onClick={() => onViewChange("student")} className={"rounded-md px-3 py-1.5 text-xs font-semibold " + (view === "student" ? "bg-brand-50 text-brand-700" : "text-ink-500")}>Học sinh</button>
              <button type="button" onClick={() => onViewChange("teacher")} className={"rounded-md px-3 py-1.5 text-xs font-semibold " + (view === "teacher" ? "bg-brand-50 text-brand-700" : "text-ink-500")}>Giáo viên</button>
            </div>
            <button type="button" onClick={onPrint} className={buttonClassName("secondary", "px-3 py-1.5 text-xs")}><FileText className="h-4 w-4" aria-hidden="true" />In</button>
            <button type="button" onClick={() => onExport(view === "student" ? "STUDENT" : "TEACHER")} disabled={exporting} className={buttonClassName("primary", "px-3 py-1.5 text-xs")}><Download className="h-4 w-4" aria-hidden="true" />{exporting ? "Đang chuẩn bị..." : "Tải Word"}</button>
          </div>
        </div>
        <div data-worksheet-print-root className="mx-auto mt-5 max-w-[794px] rounded-lg border border-canvas-200 bg-white p-6 shadow-sm print:mt-0 print:max-w-none print:border-0 print:p-0 print:shadow-none">
          <div className="border-b-2 border-brand-200 pb-4 text-center">
            <FileText className="mx-auto h-7 w-7 text-brand-600" aria-hidden="true" />
            <h1 className="mt-2 text-xl font-bold text-ink-900">{document.metadata.title}</h1>
            <p className="mt-1 text-sm text-ink-600">{document.metadata.subject} · Lớp {document.metadata.grade} · {(PURPOSES.find((item) => item.value === document.metadata.worksheet_type)?.label ?? "Phiếu học tập")}</p>
            <p className="mt-3 text-left text-sm text-ink-700">Họ và tên: .................................................. &nbsp;&nbsp; Lớp: ................</p>
          </div>
          {document.sections.map((section, sectionIndex) => (
            <section key={section.id} className="mt-6 break-inside-avoid">
              <h3 className="border-l-4 border-brand-500 pl-3 text-base font-bold text-ink-900">{sectionIndex + 1}. {section.title}</h3>
              <p className="mt-1 text-xs italic text-ink-500">{section.purpose}</p>
              <div className="mt-3 flex flex-col gap-4">
                {section.questions.map((question, questionIndex) => {
                  const prompt = promptViewModel(question.prompt);
                  const suggestedQuestion = rewriteSuggestion?.questionId === question.id ? findQuestion(rewriteSuggestion.document, question.id) : null;
                  return <div key={question.id} className="rounded-lg border border-canvas-200 p-3">
                    <div className="flex items-start gap-2">
                      <span className="font-semibold text-ink-700">{questionIndex + 1}.</span>
                      <textarea readOnly aria-label={"Nội dung câu hỏi " + (sectionIndex + 1) + "." + (questionIndex + 1)} value={prompt.text} rows={2} className="min-h-12 flex-1 resize-y cursor-default border-0 bg-transparent p-0 text-sm leading-6 text-ink-900 outline-none print:block" />
                    </div>
                    {prompt.options.length > 0 ? <div className="mt-1 ml-7 grid gap-1 text-sm leading-6 text-ink-800">{prompt.options.map((option) => <p key={option.label} className="font-semibold">{option.label}. {option.text}</p>)}</div> : null}
                    <div className="mt-2 flex items-center justify-between print:hidden">
                      <span className="text-[11px] text-ink-400">{question.estimated_seconds} giây · {question.learning_outcome_ids.length} mục tiêu</span>
                      <div className="flex flex-wrap justify-end gap-2">
                        <button type="button" onClick={() => setEditingQuestion(questionEditDraft(section.id, question))} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-ink-700 hover:bg-canvas-100"><PencilLine className="h-3.5 w-3.5" aria-hidden="true" />Chỉnh sửa câu hỏi</button>
                        <button type="button" onClick={() => onRewrite(section.id, question.id)} disabled={rewritingQuestionId !== null || rewriteSuggestion !== null} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:cursor-wait disabled:opacity-60"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{rewritingQuestionId === question.id ? "Đang viết lại..." : "AI đề xuất viết lại"}</button>
                      </div>
                    </div>
                    {suggestedQuestion ? <div role="region" aria-label="Đề xuất từ AI" className="mt-3 rounded-lg border border-brand-200 bg-brand-50/60 p-3 print:hidden">
                      <div className="flex items-start justify-between gap-3"><p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Đề xuất từ AI</p><button type="button" onClick={onDismissRewriteSuggestion} aria-label="Đóng đề xuất" className="rounded-md p-1 text-brand-700 hover:bg-brand-100"><X className="h-4 w-4" aria-hidden="true" /></button></div>
                      <div className="mt-2 rounded-md bg-white p-3"><PromptPreview prompt={suggestedQuestion.prompt} />{view === "teacher" && suggestedQuestion.answer !== undefined ? <p className="mt-2 text-xs text-ink-700"><strong>Đáp án:</strong> {answerText(suggestedQuestion.answer)}</p> : null}</div>
                      <div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" onClick={onDismissRewriteSuggestion} className={buttonClassName("secondary", "px-3 py-1.5 text-xs")}>Bỏ qua</button><button type="button" onClick={onAcceptRewriteSuggestion} className={buttonClassName("primary", "px-3 py-1.5 text-xs")}>Áp dụng đề xuất AI</button></div>
                    </div> : null}
                    {view === "teacher" && question.answer !== undefined ? (
                      <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900 print:bg-transparent print:px-0"><strong>Đáp án:</strong> {answerText(question.answer)}{question.explanation ? <><br /><strong>Giải thích:</strong> {question.explanation}</> : null}</div>
                    ) : <div className="mt-3 space-y-2 print:mt-4"><div className="h-5 border-b border-dashed border-ink-300" /><div className="h-5 border-b border-dashed border-ink-300" /></div>}
                  </div>;
                })}
              </div>
            </section>
          ))}
        </div>
      </Card>
      {editingQuestion ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 print:hidden" role="presentation">
        <form role="dialog" aria-modal="true" aria-label="Chỉnh sửa câu hỏi" onSubmit={saveEditedQuestion} className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3"><div><h3 className="text-lg font-semibold text-ink-900">Chỉnh sửa câu hỏi</h3><p className="mt-1 text-xs text-ink-500">Giáo viên có thể chỉnh nội dung và đáp án trước khi lưu phiếu.</p></div><button type="button" onClick={() => setEditingQuestion(null)} aria-label="Đóng chỉnh sửa" className="rounded-md p-1 text-ink-500 hover:bg-canvas-100"><X className="h-5 w-5" aria-hidden="true" /></button></div>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Câu hỏi<textarea aria-label="Câu hỏi" rows={4} value={editingQuestion.promptText} onChange={(event) => setEditingQuestion({ ...editingQuestion, promptText: event.target.value })} className={inputClass} autoFocus /></label>
          {editingQuestion.options.length > 0 ? <div className="grid gap-3 sm:grid-cols-2">{editingQuestion.options.map((option, index) => <label key={option.label} className="flex flex-col gap-1 text-sm font-medium text-ink-700">Lựa chọn {option.label}<input aria-label={`Lựa chọn ${option.label}`} value={option.text} onChange={(event) => setEditingQuestion({ ...editingQuestion, options: editingQuestion.options.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item) })} className={inputClass} /></label>)}</div> : null}
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Đáp án<input aria-label="Đáp án" value={editingQuestion.answer} onChange={(event) => setEditingQuestion({ ...editingQuestion, answer: event.target.value })} className={inputClass} /></label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Giải thích<textarea aria-label="Giải thích" rows={3} value={editingQuestion.explanation} onChange={(event) => setEditingQuestion({ ...editingQuestion, explanation: event.target.value })} className={inputClass} /></label>
          <div className="flex flex-wrap justify-end gap-2 border-t border-canvas-200 pt-4"><button type="button" onClick={() => setEditingQuestion(null)} className={buttonClassName("secondary", "px-3 py-1.5 text-sm")}>Hủy</button><button type="submit" className={buttonClassName("primary", "px-3 py-1.5 text-sm")}>Lưu chỉnh sửa</button></div>
        </form>
      </div> : null}
    </>
  );
}
