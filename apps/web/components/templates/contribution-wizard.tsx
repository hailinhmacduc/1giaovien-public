"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { LessonTemplateEducationLevel } from "@soanday/domain";
import type { LessonTemplateTaxonomy } from "../../lib/lesson-templates/library-service.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { ArrowLeft, ArrowRight, CheckCircle2, FileCheck2, ShieldCheck, Upload } from "../ui/icons.js";

type SourceType = "LESSON_PLAN" | "UPLOAD";
type WizardStep = "source" | "metadata" | "review" | "submitted";
type LessonOption = {
  id: string;
  title: string;
  grade_id: number;
  subject_id: string;
  duration_minutes: number | null;
};

type MetadataForm = {
  educationLevel: LessonTemplateEducationLevel;
  grade: string;
  subjectId: string;
  title: string;
  topic: string;
  durationMinutes: string;
  curriculumVersion: string;
  textbookSeries: string;
  summary: string;
};

type ShareQuota = {
  used: number;
  limit: number;
  periodStart?: string;
};

const defaultMetadata: MetadataForm = {
  educationLevel: "PRIMARY",
  grade: "1",
  subjectId: "",
  title: "",
  topic: "",
  durationMinutes: "40",
  curriculumVersion: "default",
  textbookSeries: "",
  summary: "",
};

const declarations = {
  rightsConfirmed: true,
  privacyConfirmed: true,
  termsAccepted: true,
} as const;

export function ContributionWizard({ initialStep = "source" }: { initialStep?: "source" | "guide" | "policy" }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<WizardStep>(initialStep === "source" ? "source" : "source");
  const [sourceType] = useState<SourceType>("LESSON_PLAN");
  const [lessonPlans, setLessonPlans] = useState<LessonOption[]>([]);
  const [lessonPlansLoading, setLessonPlansLoading] = useState(true);
  const [taxonomy, setTaxonomy] = useState<LessonTemplateTaxonomy>({ levels: [], grades: [], subjects: [], gradeSubjects: [] });
  const [lessonPlanId, setLessonPlanId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [metadata, setMetadata] = useState<MetadataForm>(defaultMetadata);
  const [accepted, setAccepted] = useState({ rightsConfirmed: false, privacyConfirmed: false, termsAccepted: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ templateId: string; revisionId: string } | null>(null);
  const [quota, setQuota] = useState<ShareQuota>({ used: 0, limit: 10 });

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch("/api/lesson-plans").then(async (response) => response.ok ? response.json() : { items: [] }),
      fetch("/api/lesson-templates?limit=1").then(async (response) => response.ok ? response.json() : { taxonomy: null }),
      fetch("/api/lesson-template-contributions").then(async (response) => response.ok ? response.json() : { quota: null }),
    ]).then(([lessons, library, contributions]) => {
      if (!active) return;
      setLessonPlans(Array.isArray(lessons?.items) ? lessons.items : []);
      setLessonPlansLoading(false);
      if (library?.taxonomy) setTaxonomy(library.taxonomy as LessonTemplateTaxonomy);
      if (contributions?.quota && Number.isInteger(contributions.quota.used) && Number.isInteger(contributions.quota.limit)) {
        setQuota({ used: contributions.quota.used, limit: contributions.quota.limit, periodStart: contributions.quota.periodStart });
      }
    }).catch(() => { if (active) setLessonPlansLoading(false); });
    return () => { active = false; };
  }, []);

  const grades = useMemo(() => taxonomy.grades.filter((grade) => grade.educationLevel === metadata.educationLevel), [metadata.educationLevel, taxonomy.grades]);
  const subjects = useMemo(() => {
    const allowed = new Set(taxonomy.gradeSubjects.filter((row) => row.gradeId === Number(metadata.grade)).map((row) => row.subjectId));
    return allowed.size > 0 ? taxonomy.subjects.filter((subject) => allowed.has(subject.id)) : taxonomy.subjects;
  }, [metadata.grade, taxonomy.gradeSubjects, taxonomy.subjects]);
  const selectedSubjectLabel = useMemo(() => {
    const selected = taxonomy.subjects.find((subject) => subject.id === metadata.subjectId);
    return selected?.nameVi || (metadata.subjectId ? "Môn học đã chọn" : "Chưa chọn môn");
  }, [metadata.subjectId, taxonomy.subjects]);

  function updateMetadata<K extends keyof MetadataForm>(key: K, value: MetadataForm[K]) {
    setMetadata((current) => ({ ...current, [key]: value }));
  }

  function selectLesson(id: string) {
    setLessonPlanId(id);
    const lesson = lessonPlans.find((item) => item.id === id);
    if (!lesson) return;
    const educationLevel = educationLevelForGrade(lesson.grade_id);
    setMetadata((current) => ({
      ...current,
      educationLevel,
      grade: String(lesson.grade_id),
      subjectId: lesson.subject_id,
      title: lesson.title || current.title,
      topic: current.topic,
      durationMinutes: lesson.duration_minutes ? String(lesson.duration_minutes) : current.durationMinutes,
    }));
  }

  function canContinueFromSource() {
    return sourceType === "LESSON_PLAN" ? Boolean(lessonPlanId) : Boolean(file);
  }

  function canContinueFromMetadata() {
    return Boolean(metadata.title.trim() && metadata.subjectId.trim() && Number(metadata.grade) > 0 && Number(metadata.durationMinutes) > 0);
  }

  async function createDraft() {
    setBusy(true);
    setError(null);
    try {
      let response: Response;
      if (sourceType === "LESSON_PLAN") {
        response = await fetch("/api/lesson-template-contributions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sourceType, lessonPlanId, metadata: serializeMetadata(metadata), declarations }),
        });
      } else {
        if (!file) throw new Error("Hãy chọn file PDF hoặc DOCX trước khi tiếp tục.");
        const form = new FormData();
        form.append("file", file);
        form.append("metadata", JSON.stringify(serializeMetadata(metadata)));
        form.append("declarations", JSON.stringify(declarations));
        response = await fetch("/api/lesson-template-contributions", { method: "POST", body: form });
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok || typeof body.template_id !== "string" || typeof body.revision_id !== "string") throw new Error(errorMessage(body));
      setCreated({ templateId: body.template_id, revisionId: body.revision_id });
      await submitCreated(body.template_id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không thể tạo bản đóng góp. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCreated(templateId: string) {
    const response = await fetch(`/api/lesson-template-contributions/${templateId}/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ declarations }),
    });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(errorMessage(body));
      if (body?.quota && Number.isInteger(body.quota.used) && Number.isInteger(body.quota.limit)) setQuota({ used: body.quota.used, limit: body.quota.limit, periodStart: body.quota.periodStart });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplateContributions, refetchType: "active" });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lessonTemplatesRoot, refetchType: "active" });
      setStep("submitted");
  }

  return (
    <section className="lesson-template-contribution mx-auto max-w-5xl space-y-4 font-sans">
      <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm sm:p-6">
        <a href="/templates" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Quay lại Thư viện chia sẻ</a>
        <p className="mt-2 text-xs font-semibold uppercase tracking-[0.12em] text-brand-600">ĐÓNG GÓP GIÁO ÁN</p>
        <h1 className="mt-2 text-xl font-semibold tracking-tight text-ink-900 sm:text-2xl">Chia sẻ giáo án với cộng đồng</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">Chọn giáo án bạn đã soạn hoặc tải lên PDF/DOCX. Xem lại nội dung, xác nhận quyền chia sẻ và công khai ngay khi bạn sẵn sàng.</p>
      </div>

      <div className="grid grid-cols-4 gap-2" aria-label="Tiến trình đóng góp">
        {([ ["source", "Nguồn"], ["metadata", "Thông tin"], ["review", "Xem lại"], ["submitted", "Đã chia sẻ"] ] as const).map(([value, label], index) => {
          const active = value === step || (step === "submitted" && value === "submitted");
          const done = ["metadata", "review", "submitted"].indexOf(step) >= index;
          return <div key={value} className={`rounded-xl border px-3 py-2 text-center text-xs font-semibold ${active ? "border-brand-300 bg-brand-50 text-brand-700" : done ? "border-canvas-300 bg-canvas-100 text-ink-500" : "border-canvas-300 bg-canvas-50 text-ink-300"}`}><span className="mr-1">{index + 1}.</span>{label}</div>;
        })}
      </div>

      {step === "source" ? <SourceStep sourceType={sourceType} lessonPlans={lessonPlans} lessonPlansLoading={lessonPlansLoading} lessonPlanId={lessonPlanId} onLessonChange={selectLesson} file={file} onFileChange={setFile} onNext={() => { setError(null); setStep("metadata"); }} disabled={!canContinueFromSource()} /> : null}
      {step === "metadata" ? <MetadataStep metadata={metadata} grades={grades} subjects={subjects} onChange={updateMetadata} onBack={() => setStep("source")} onNext={() => { setError(null); setStep("review"); }} disabled={!canContinueFromMetadata()} /> : null}
      {step === "review" ? <ReviewStep sourceType={sourceType} lessonPlanId={lessonPlanId} file={file} metadata={metadata} subjectLabel={selectedSubjectLabel} quota={quota} accepted={accepted} onAcceptedChange={(key, checked) => setAccepted((current) => ({ ...current, [key]: checked }))} onBack={() => setStep("metadata")} onSubmit={createDraft} busy={busy} disabled={quota.used >= quota.limit || !accepted.rightsConfirmed || !accepted.privacyConfirmed || !accepted.termsAccepted} /> : null}
      {step === "submitted" ? <SubmittedStep created={created} /> : null}

      {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{errorMessageForTeacher(error)}</p> : null}
    </section>
  );
}

function SourceStep({ sourceType, lessonPlans, lessonPlansLoading = false, lessonPlanId, onLessonChange, file, onFileChange, onNext, disabled }: {
  sourceType: SourceType;
  lessonPlans: LessonOption[];
  lessonPlansLoading?: boolean;
  lessonPlanId: string;
  onLessonChange: (value: string) => void;
  file: File | null;
  onFileChange: (value: File | null) => void;
  onNext: () => void;
  disabled: boolean;
}) {
  return <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 sm:p-6"><h2 className="text-lg font-semibold text-ink-900 sm:text-xl">Bạn muốn chia sẻ từ đâu?</h2><p className="mt-1 text-sm leading-6 text-ink-500">Giáo án trong 1giaovien được chụp đúng phiên bản hiện tại; file tải lên được giữ riêng tư cho đến khi có nội dung LessonPlanV1.</p><div className="mt-5 grid gap-3 sm:grid-cols-2"><div className="rounded-xl border border-brand-300 bg-brand-50 p-4 text-left"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-100 text-brand-700"><FileCheck2 className="h-5 w-5" aria-hidden="true" /></span><span className="mt-3 block text-sm font-semibold text-ink-900">Giáo án trong 1giaovien</span><span className="mt-1 block text-sm leading-5 text-ink-500">Giữ nguyên nội dung đã soạn và nguồn phiên bản để bạn xem lại trước khi chia sẻ.</span></div><div aria-disabled="true" className="rounded-xl border border-canvas-300 bg-canvas-100 p-4 text-left opacity-70"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-canvas-200 text-ink-400"><Upload className="h-5 w-5" aria-hidden="true" /></span><span className="mt-3 flex items-center gap-2 text-sm font-semibold text-ink-500">Tải PDF hoặc DOCX <span className="rounded-full bg-canvas-200 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-500">Sắp có</span></span><span className="mt-1 block text-sm leading-5 text-ink-500">Hệ thống chưa đọc được file thành giáo án nên chưa chia sẻ được. Bạn hãy soạn hoặc mở giáo án trong 1giaovien rồi chia sẻ từ đó.</span></div></div>{sourceType === "LESSON_PLAN" ? <label className="mt-5 block text-sm font-semibold text-ink-700">Chọn giáo án<select aria-label="Giáo án nguồn" value={lessonPlanId} onChange={(event) => onLessonChange(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-medium text-ink-900 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"><option value="">Chọn giáo án bạn muốn chia sẻ…</option>{lessonPlans.map((lesson) => <option key={lesson.id} value={lesson.id}>{lesson.title} · Lớp {lesson.grade_id}</option>)}</select>{lessonPlansLoading ? <span className="mt-2 block text-xs font-medium text-ink-500">Đang tải danh sách giáo án của bạn…</span> : lessonPlans.length === 0 ? <span className="mt-2 block text-xs font-medium text-ink-500">Chưa có giáo án phù hợp trong tài khoản này.</span> : null}</label> : <label className="mt-5 block rounded-xl border-2 border-dashed border-canvas-300 bg-canvas-100 p-5 text-center"><Upload className="mx-auto h-7 w-7 text-brand-600" aria-hidden="true" /><span className="mt-2 block text-sm font-semibold text-ink-700">Chọn file PDF hoặc DOCX</span><span className="mt-1 block text-xs text-ink-500">{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "Kéo thả hoặc bấm để chọn file"}</span><input aria-label="File giáo án" type="file" accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" className="sr-only" onChange={(event) => onFileChange(event.target.files?.[0] ?? null)} /></label>}<div className="mt-6 flex justify-end"><button type="button" disabled={disabled} onClick={onNext} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-40">Tiếp tục <ArrowRight className="h-4 w-4" aria-hidden="true" /></button></div></div>;
}

function MetadataStep({ metadata, grades, subjects, onChange, onBack, onNext, disabled }: {
  metadata: MetadataForm;
  grades: LessonTemplateTaxonomy["grades"];
  subjects: LessonTemplateTaxonomy["subjects"];
  onChange: <K extends keyof MetadataForm>(key: K, value: MetadataForm[K]) => void;
  onBack: () => void;
  onNext: () => void;
  disabled: boolean;
}) {
  const fallbackGrades = metadataFallbackGrades(metadata.educationLevel);
  return <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 sm:p-6"><h2 className="text-lg font-semibold text-ink-900 sm:text-xl">Xác nhận thông tin giáo án</h2><p className="mt-2 text-sm leading-6 text-ink-500">Bạn là người xác nhận metadata cuối cùng trước khi chia sẻ công khai.</p><div className="mt-5 grid gap-4 sm:grid-cols-2"><Field label="Tên giáo án" required><input aria-label="Tên giáo án" value={metadata.title} onChange={(event) => onChange("title", event.target.value)} className={inputClass} placeholder="Ví dụ: Phép cộng phân số" /></Field><Field label="Chủ đề / chương"><input aria-label="Chủ đề" value={metadata.topic} onChange={(event) => onChange("topic", event.target.value)} className={inputClass} placeholder="Ví dụ: Phân số" /><span className="mt-1 block text-xs font-medium text-ink-500">Không bắt buộc. Ghi chủ đề hoặc chương (đừng lặp lại tên bài) để thầy cô khác lọc đúng mẫu.</span></Field><Field label="Cấp học" required><select aria-label="Cấp học đóng góp" value={metadata.educationLevel} onChange={(event) => { const level = event.target.value as LessonTemplateEducationLevel; onChange("educationLevel", level); onChange("grade", ""); }} className={inputClass}><option value="PRIMARY">Tiểu học</option><option value="LOWER_SECONDARY">THCS</option><option value="UPPER_SECONDARY">THPT</option></select></Field><Field label="Lớp" required><select aria-label="Lớp đóng góp" value={metadata.grade} onChange={(event) => onChange("grade", event.target.value)} className={inputClass}><option value="">Chọn lớp…</option>{(grades.length > 0 ? grades : fallbackGrades).map((grade) => <option key={grade.id} value={grade.id}>{grade.nameVi}</option>)}</select></Field><Field label="Môn học" required><select aria-label="Môn học đóng góp" value={metadata.subjectId} onChange={(event) => onChange("subjectId", event.target.value)} className={inputClass}><option value="">Chọn môn…</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.nameVi}</option>)}</select>{subjects.length === 0 ? <span className="mt-1 block text-xs text-rose-600">Chưa tải được danh mục môn học.</span> : null}</Field><Field label="Thời lượng (phút)" required><input aria-label="Thời lượng" type="number" min="1" max="600" value={metadata.durationMinutes} onChange={(event) => onChange("durationMinutes", event.target.value)} className={inputClass} /></Field><Field label="Bộ sách / phiên bản chương trình"><input aria-label="Bộ sách" value={metadata.textbookSeries} onChange={(event) => onChange("textbookSeries", event.target.value)} className={inputClass} placeholder="Không bắt buộc" /></Field><Field label="Mô tả ngắn" className="sm:col-span-2"><textarea aria-label="Mô tả ngắn" value={metadata.summary} onChange={(event) => onChange("summary", event.target.value)} rows={3} className={`${inputClass} h-auto py-3`} placeholder="Giáo án giúp học sinh…" /></Field></div><div className="mt-6 flex justify-between gap-3"><button type="button" onClick={onBack} className="inline-flex h-11 items-center gap-2 rounded-lg border border-canvas-300 px-4 text-sm font-semibold text-ink-700"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Quay lại</button><button type="button" disabled={disabled} onClick={onNext} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">Xem lại <ArrowRight className="h-4 w-4" aria-hidden="true" /></button></div></div>;
}

function ReviewStep({ sourceType, lessonPlanId, file, metadata, subjectLabel, quota, accepted, onAcceptedChange, onBack, onSubmit, busy, disabled }: {
  sourceType: SourceType;
  lessonPlanId: string;
  file: File | null;
  metadata: MetadataForm;
  subjectLabel: string;
  quota: ShareQuota;
  accepted: Record<keyof typeof declarations, boolean>;
  onAcceptedChange: (key: keyof typeof declarations, value: boolean) => void;
  onBack: () => void;
  onSubmit: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  return <div className="rounded-2xl border border-canvas-300 bg-canvas-50 p-5 sm:p-6"><div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start"><div><h2 className="text-lg font-semibold text-ink-900 sm:text-xl">Xem lại trước khi chia sẻ</h2><p className="mt-1 text-sm leading-6 text-ink-500">Kiểm tra lần cuối. Khi bấm chia sẻ, giáo án sẽ xuất hiện công khai trong thư viện.</p></div><span className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-xs font-semibold ${quota.used >= quota.limit ? "bg-rose-50 text-rose-700" : "bg-brand-50 text-brand-700"}`}>Đã chia sẻ tháng này: {quota.used}/{quota.limit}</span></div><div className="mt-5 grid gap-3 sm:grid-cols-2"><Summary label="Nguồn" value={sourceType === "LESSON_PLAN" ? `Giáo án trong 1giaovien (${lessonPlanId.slice(0, 8)}…)` : file?.name ?? "File tải lên"} /><Summary label="Tên giáo án" value={metadata.title} /><Summary label="Môn · lớp" value={`${subjectLabel} · Lớp ${metadata.grade || "—"}`} /><Summary label="Thời lượng" value={`${metadata.durationMinutes} phút`} /></div><div className="mt-5 rounded-xl border border-canvas-300 bg-canvas-100 p-4"><p className="text-sm font-semibold text-ink-900">Ba xác nhận bắt buộc</p><label className="mt-3 flex gap-3 text-sm leading-5 text-ink-700"><input type="checkbox" checked={accepted.rightsConfirmed} onChange={(event) => onAcceptedChange("rightsConfirmed", event.target.checked)} /> Tôi có quyền chia sẻ tài liệu này.</label><label className="mt-3 flex gap-3 text-sm leading-5 text-ink-700"><input type="checkbox" checked={accepted.privacyConfirmed} onChange={(event) => onAcceptedChange("privacyConfirmed", event.target.checked)} /> Tôi đã loại bỏ dữ liệu cá nhân học sinh.</label><label className="mt-3 flex gap-3 text-sm leading-5 text-ink-700"><input type="checkbox" checked={accepted.termsAccepted} onChange={(event) => onAcceptedChange("termsAccepted", event.target.checked)} /> Tôi đồng ý quy định cộng đồng và trách nhiệm chia sẻ.</label></div><div className="mt-5 flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-700"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /><span>{sourceType === "UPLOAD" ? "File gốc chỉ được lưu trong vùng riêng tư; nội dung chưa thành LessonPlanV1 sẽ không thể chia sẻ công khai." : "Bạn đang chia sẻ bản sao bất biến của giáo án. Bạn có thể báo cáo hoặc lưu trữ mẫu sau khi chia sẻ."}</span></div>{quota.used >= quota.limit ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700">Bạn đã dùng hết {quota.limit} lượt chia sẻ trong tháng này. Hãy thử lại vào tháng sau.</p> : null}<div className="mt-6 flex justify-between gap-3"><button type="button" onClick={onBack} disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-lg border border-canvas-300 px-4 text-sm font-semibold text-ink-700 disabled:opacity-40"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Quay lại</button><button type="button" disabled={disabled || busy} onClick={onSubmit} className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-40">{busy ? "Đang chia sẻ…" : "Chia sẻ ngay"} <CheckCircle2 className="h-4 w-4" aria-hidden="true" /></button></div></div>;
}

function SubmittedStep({ created }: { created: { templateId: string; revisionId: string } | null }) {
  return <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center sm:p-10"><span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><CheckCircle2 className="h-8 w-8" aria-hidden="true" /></span><h2 className="mt-4 text-xl font-semibold text-emerald-900 sm:text-2xl">Đã chia sẻ giáo án</h2><p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-emerald-800">Giáo án đã được công khai trong thư viện. Bạn vẫn có thể mở lại để kiểm tra hoặc lưu trữ bản chia sẻ của mình.</p>{created ? <p className="mt-4 text-xs font-medium text-emerald-700">Revision {created.revisionId.slice(0, 8)}…</p> : null}<div className="mt-6 flex flex-wrap items-center justify-center gap-2"><a href="/templates/contributions?status=published" className="inline-flex h-11 items-center gap-2 rounded-lg bg-brand-500 px-5 text-sm font-semibold text-white hover:bg-brand-600">Xem giáo án đã chia sẻ <ArrowRight className="h-4 w-4" aria-hidden="true" /></a><a href="/templates" className="inline-flex h-11 items-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-5 text-sm font-semibold text-ink-700 hover:bg-canvas-100">Về Thư viện chia sẻ</a></div></div>;
}

function Summary({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-canvas-300 bg-canvas-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</p><p className="mt-1 text-sm font-semibold text-ink-900">{value}</p></div>; }
function Field({ label, required, className = "", children }: { label: string; required?: boolean; className?: string; children: React.ReactNode }) { return <label className={`block text-sm font-semibold text-ink-700 ${className}`}>{label}{required ? <span className="ml-1 text-rose-600">*</span> : null}{children}</label>; }
function serializeMetadata(metadata: MetadataForm) { return { educationLevel: metadata.educationLevel, grade: Number(metadata.grade), subjectId: metadata.subjectId, title: metadata.title.trim(), topic: metadata.topic.trim(), durationMinutes: Number(metadata.durationMinutes), curriculumVersion: metadata.curriculumVersion.trim() || null, textbookSeries: metadata.textbookSeries.trim() || null, ...(metadata.summary.trim() ? { summary: metadata.summary.trim() } : {}) }; }
function educationLevelForGrade(grade: number): LessonTemplateEducationLevel { return grade <= 5 ? "PRIMARY" : grade <= 9 ? "LOWER_SECONDARY" : "UPPER_SECONDARY"; }
function metadataFallbackGrades(level: LessonTemplateEducationLevel): Array<{ id: number; nameVi: string }> {
  const [start, end] = level === "PRIMARY" ? [1, 5] : level === "LOWER_SECONDARY" ? [6, 9] : [10, 12];
  return Array.from({ length: end - start + 1 }, (_, offset) => ({ id: start + offset, nameVi: `Lớp ${start + offset}` }));
}
function errorMessage(body: unknown): string { if (body && typeof body === "object" && "issues" in body && Array.isArray((body as { issues?: unknown }).issues)) return (body as { issues: unknown[] }).issues.map(String).slice(0, 2).join("; "); if (body && typeof body === "object" && "error" in body && typeof (body as { error?: unknown }).error === "string") return String((body as { error: string }).error); return "Không thể hoàn tất đóng góp. Vui lòng kiểm tra lại thông tin."; }
function errorMessageForTeacher(error: string): string {
  if (error === "share_quota_exceeded") return "Bạn đã dùng hết 10 lượt chia sẻ trong tháng này.";
  if (error === "invalid_source") return "Giáo án chưa có nội dung chuẩn để chia sẻ. Hãy chọn giáo án đã soạn trong 1giaovien.";
  if (error === "invalid_state") return "Giáo án này đã được chia sẻ hoặc không còn ở trạng thái có thể chia sẻ.";
  if (error === "not_found") return "Không tìm thấy giáo án này. Hãy tải lại trang rồi thử lại.";
  if (error === "unauthorized") return "Phiên đăng nhập đã hết hạn. Hãy tải lại trang rồi thử lại.";
  // Raw API codes such as "internal_error" used to reach the teacher verbatim.
  if (/^[a-z_]+$/u.test(error)) return "Chưa chia sẻ được giáo án. Vui lòng thử lại sau ít phút.";
  return error;
}
const inputClass = "mt-2 h-11 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm font-medium text-ink-900 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
