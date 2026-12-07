"use client";

import React, { useState, type FormEvent } from "react";
import type { LessonPlanV1 } from "@soanday/ai-contracts";

export interface TemplateFormItem {
  id: string;
  name: string;
  description: string;
  grade_id: number;
  subject_id: string;
  duration_minutes: number;
  input_config?: Record<string, unknown> | null;
  content?: LessonPlanV1 | null;
}

export interface TemplateGradeOption {
  id: number;
  education_level_code: "primary" | "lower_secondary" | "upper_secondary";
  name_vi: string;
}

export interface TemplateSubjectOption {
  id: string;
  name_vi: string;
}

function issueByField(issues: string[]) {
  return Object.fromEntries(issues.map((issue) => {
    const [field, ...rest] = issue.split(":");
    return [field ?? "form", rest.join(":").trim() || issue];
  }));
}

export function TemplateForm({
  initial,
  grades,
  subjects,
  mode,
  onSaved,
  onCancel,
}: {
  initial: TemplateFormItem;
  grades: TemplateGradeOption[];
  subjects: TemplateSubjectOption[];
  mode: "create" | "edit";
  onSaved: (item: TemplateFormItem) => void;
  onCancel: () => void;
}) {
  const config = initial.input_config ?? {};
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [gradeId, setGradeId] = useState(String(initial.grade_id));
  const [subjectId, setSubjectId] = useState(initial.subject_id);
  const [durationMinutes, setDurationMinutes] = useState(String(initial.duration_minutes));
  const [topic, setTopic] = useState(typeof config.topic === "string" ? config.topic : "");
  const [difficultyLevel, setDifficultyLevel] = useState(typeof config.difficultyLevel === "string" ? config.difficultyLevel : "");
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [requestError, setRequestError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedGrade = grades.find((grade) => grade.id === Number(gradeId));
  const content = initial.content ?? null;
  const selectedSubject = subjects.find((subject) => subject.id === subjectId);
  const contentMatchesForm = content !== null &&
    content.metadata.grade === Number(gradeId) &&
    content.metadata.durationMinutes === Number(durationMinutes) &&
    (!content.metadata.educationLevel || content.metadata.educationLevel === selectedGrade?.education_level_code) &&
    content.metadata.subject === selectedSubject?.name_vi;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedGrade) {
      setIssues({ gradeId: "Hãy chọn khối lớp hợp lệ." });
      return;
    }

    setSaving(true);
    setIssues({});
    setRequestError(null);
    const { sourceDocumentIds: _legacySourceIds, ...storageOnlyConfig } = config;
    const inputConfig = {
      ...storageOnlyConfig,
      topicMode: "free_topic",
      topic: topic.trim() || undefined,
      difficultyLevel: difficultyLevel || undefined,
    };
    const payload = {
      name,
      description,
      gradeId: Number(gradeId),
      subjectId,
      educationLevelCode: selectedGrade.education_level_code,
      durationMinutes: Number(durationMinutes),
      inputConfig,
      content: contentMatchesForm ? content : null,
    };

    try {
      const response = await fetch(mode === "edit" ? `/api/templates/${initial.id}` : "/api/templates", {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const responseBody = await response.json().catch(() => ({})) as { id?: string; issues?: string[] };
      if (!response.ok) {
        if (Array.isArray(responseBody.issues)) setIssues(issueByField(responseBody.issues));
        else setRequestError("Không lưu được mẫu giáo án. Vui lòng thử lại.");
        return;
      }
      if (!responseBody.id) {
        setRequestError("Không nhận được mã mẫu giáo án. Vui lòng thử lại.");
        return;
      }
      onSaved({
        id: responseBody.id,
        name: name.trim(),
        description: description.trim(),
        grade_id: Number(gradeId),
        subject_id: subjectId,
        duration_minutes: Number(durationMinutes),
        input_config: inputConfig,
        content: contentMatchesForm ? content : null,
      });
    } catch {
      setRequestError("Không lưu được mẫu giáo án. Vui lòng kiểm tra kết nối và thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4" role="presentation">
      <form onSubmit={handleSubmit} aria-label={mode === "edit" ? "Chỉnh sửa mẫu giáo án" : "Tạo bản sao mẫu giáo án"} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-canvas-300 bg-canvas-50 p-6 shadow-xl">
        <h2 className="text-xl font-semibold text-ink-900">{mode === "edit" ? "Chỉnh sửa mẫu giáo án" : "Tạo bản sao mẫu giáo án"}</h2>
        <p className="mt-1 text-sm text-ink-500">Thông tin này sẽ được dùng làm mặc định khi bạn tạo giáo án mới từ mẫu.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="Tên mẫu giáo án" error={issues.name} className="sm:col-span-2"><input aria-label="Tên mẫu giáo án" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required className={inputClass} /></Field>
          <Field label="Mô tả" error={issues.description} className="sm:col-span-2"><textarea aria-label="Mô tả" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} rows={3} className={inputClass} /></Field>
          <Field label="Khối lớp" error={issues.gradeId ?? issues.educationLevelCode}><select aria-label="Khối lớp" value={gradeId} onChange={(event) => setGradeId(event.target.value)} required className={inputClass}><option value="">Chọn lớp</option>{grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name_vi}</option>)}</select></Field>
          <Field label="Môn học" error={issues.subjectId}><select aria-label="Môn học" value={subjectId} onChange={(event) => setSubjectId(event.target.value)} required className={inputClass}><option value="">Chọn môn học</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}</select></Field>
          <Field label="Thời lượng (phút)" error={issues.durationMinutes}><input aria-label="Thời lượng (phút)" value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} type="number" min={1} max={600} required className={inputClass} /></Field>
          <Field label="Mức độ"><select aria-label="Mức độ" value={difficultyLevel} onChange={(event) => setDifficultyLevel(event.target.value)} className={inputClass}><option value="">Chưa chọn</option><option value="basic">Cơ bản</option><option value="standard">Tiêu chuẩn</option><option value="advanced">Nâng cao</option></select></Field>
          <Field label="Chủ đề" className="sm:col-span-2"><input aria-label="Chủ đề" value={topic} onChange={(event) => setTopic(event.target.value)} className={inputClass} /></Field>
        </div>
        {content && contentMatchesForm ? <div className="mt-5 rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900"><p className="font-semibold">Nội dung giáo án đã lưu</p><p className="mt-1">{content.metadata.title} · {content.activities.length} hoạt động. Nội dung được kiểm tra lại trước khi áp dụng.</p></div> : content ? <div className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Nội dung đã lưu không còn khớp lớp, môn hoặc thời lượng. Nội dung này sẽ không được giữ khi bạn lưu thay đổi.</div> : <div className="mt-5 rounded-xl bg-canvas-100 p-4 text-sm text-ink-600">Mẫu này chưa lưu nội dung giáo án; hệ thống sẽ dùng các thiết lập trên để soạn bài mới.</div>}
        {issues.content ? <p role="alert" className="mt-3 text-sm text-red-600">{issues.content}</p> : null}
        {issues.form ? <p role="alert" className="mt-3 text-sm text-red-600">{issues.form}</p> : null}
        {requestError ? <p role="alert" className="mt-3 text-sm text-red-600">{requestError}</p> : null}
        <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={onCancel} disabled={saving} className="rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100">Hủy</button><button type="submit" disabled={saving} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60">{saving ? "Đang lưu…" : mode === "edit" ? "Lưu thay đổi" : "Tạo bản sao"}</button></div>
      </form>
    </div>
  );
}

const inputClass = "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Field({ label, error, className, children }: { label: string; error?: string; className?: string; children: React.ReactNode }) {
  return <label className={`flex flex-col gap-1 text-sm font-medium text-ink-700 ${className ?? ""}`}><span>{label}</span>{children}{error ? <span role="alert" className="text-xs font-normal text-red-600">{error}</span> : null}</label>;
}
