"use client";

import React, { useState, type FormEvent } from "react";

export interface MaterialGradeOption {
  id: number;
  name_vi: string;
}

export interface MaterialSubjectOption {
  id: string;
  name_vi: string;
}

export interface EditableMaterial {
  id: string;
  filename: string;
  grade_id: number | null;
  subject_id: string | null;
}

export function MaterialForm({
  item,
  grades,
  subjects,
  onSaved,
  onCancel,
}: {
  item: EditableMaterial;
  grades: MaterialGradeOption[];
  subjects: MaterialSubjectOption[];
  onSaved: (item: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [filename, setFilename] = useState(item.filename);
  const [gradeId, setGradeId] = useState(item.grade_id === null ? "" : String(item.grade_id));
  const [subjectId, setSubjectId] = useState(item.subject_id ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/materials/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename, gradeId: gradeId ? Number(gradeId) : null, subjectId: subjectId || null }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) {
        setError(response.status === 400 ? "Tên file, lớp hoặc môn học chưa hợp lệ." : "Không lưu được thay đổi. Vui lòng thử lại.");
        return;
      }
      onSaved(body);
    } catch {
      setError("Không lưu được thay đổi. Vui lòng kiểm tra kết nối.");
    } finally {
      setSaving(false);
    }
  }

  const inputClass = "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4" role="presentation">
      <form aria-label="Chỉnh sửa học liệu" onSubmit={submit} className="w-full max-w-lg rounded-2xl border border-canvas-300 bg-canvas-50 p-6 shadow-xl">
        <h2 className="text-xl font-semibold text-ink-900">Chỉnh sửa học liệu</h2>
        <p className="mt-1 text-sm text-ink-500">Cập nhật tên hiển thị và phạm vi lớp, môn dùng khi tìm nguồn.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700 sm:col-span-2">Tên tài liệu<input aria-label="Tên tài liệu" className={inputClass} value={filename} onChange={(event) => setFilename(event.target.value)} maxLength={255} required /></label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Khối lớp<select aria-label="Khối lớp" className={inputClass} value={gradeId} onChange={(event) => setGradeId(event.target.value)}><option value="">Dùng chung</option>{grades.map((grade) => <option key={grade.id} value={grade.id}>{grade.name_vi}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-sm font-medium text-ink-700">Môn học<select aria-label="Môn học" className={inputClass} value={subjectId} onChange={(event) => setSubjectId(event.target.value)}><option value="">Tất cả môn</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name_vi}</option>)}</select></label>
        </div>
        {error ? <p className="mt-3 text-sm text-red-600" role="alert">{error}</p> : null}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} disabled={saving} className="rounded-lg border border-canvas-300 px-4 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100">Hủy</button>
          <button type="submit" disabled={saving} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-60">{saving ? "Đang lưu…" : "Lưu thay đổi"}</button>
        </div>
      </form>
    </div>
  );
}
