"use client";

import Link from "next/link";
import React, { useMemo, useState } from "react";
import { Copy, Eye, FileText, Pencil, Search, Trash2, X } from "../ui/icons.js";
import { DEMO_TEMPLATES } from "../demo-content.js";
import { Card } from "../ui/card.js";
import { TemplateForm, type TemplateFormItem, type TemplateGradeOption, type TemplateSubjectOption } from "./template-form.js";
import { ShareBanner } from "./share-banner.js";

export interface TemplateListItem extends TemplateFormItem {
  id: string;
  name: string;
  description: string;
  grade_id: number;
  subject_id: string;
  subject_name?: string;
  updated_at: string;
  isDemo?: boolean;
}

export function TemplateList({ items, subjectNames, grades = [], subjects = [] }: { items: TemplateListItem[]; subjectNames: Record<string, string>; grades?: TemplateGradeOption[]; subjects?: TemplateSubjectOption[] }) {
  const isDemo = items.length === 0;
  const sourceItems = useMemo<TemplateListItem[]>(
    () => (isDemo ? DEMO_TEMPLATES : items),
    [isDemo, items],
  );
  const [templates, setTemplates] = useState(sourceItems);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [grade, setGrade] = useState("all");
  const [subject, setSubject] = useState("all");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [demoMessage, setDemoMessage] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "edit"; template: TemplateListItem } | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<TemplateListItem | null>(null);

  const gradeOptions = useMemo(
    () => Array.from(new Set(templates.map((template) => template.grade_id).filter((value) => value > 0))).sort((a, b) => a - b),
    [templates],
  );
  const subjectOptions = useMemo(
    () => Array.from(new Map(templates.map((template) => [template.subject_id, template.subject_name ?? subjectNames[template.subject_id] ?? "Môn học"])).entries()),
    [subjectNames, templates],
  );
  const filteredTemplates = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("vi-VN");
    return templates.filter((template) => {
      const matchesQuery = !normalizedQuery || `${template.name} ${template.description} ${template.subject_name ?? subjectNames[template.subject_id] ?? ""}`.toLocaleLowerCase("vi-VN").includes(normalizedQuery);
      const matchesGrade = grade === "all" || String(template.grade_id) === grade;
      const matchesSubject = subject === "all" || template.subject_id === subject;
      return matchesQuery && matchesGrade && matchesSubject;
    });
  }, [grade, query, subject, templates]);

  async function handleDelete(template: TemplateListItem) {
    if (template.isDemo) {
      setDemoMessage("Đây là mẫu minh họa — dữ liệu demo không bị xóa.");
      return;
    }
    setDeletingId(template.id);
    setError(null);
    try {
      const response = await fetch(`/api/templates/${template.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error("delete failed");
      setTemplates((current) => current.filter((currentTemplate) => currentTemplate.id !== template.id));
    } catch {
      setError("Không xóa được mẫu giáo án. Vui lòng thử lại.");
    } finally {
      setDeletingId(null);
    }
  }

  function handleDemoApply(template: TemplateListItem) {
    setDemoMessage(`Đã chọn “${template.name}”. Đây là thao tác minh họa, chưa tạo dữ liệu thật.`);
  }

  function handleSaved(saved: TemplateFormItem) {
    const next: TemplateListItem = { ...saved, subject_name: subjectNames[saved.subject_id], updated_at: new Date().toISOString() };
    setTemplates((current) => form?.mode === "edit"
      ? current.map((template) => template.id === saved.id ? { ...template, ...next } : template)
      : [next, ...current]);
    setForm(null);
  }

  const previewTemplate = previewId ? templates.find((template) => template.id === previewId) ?? null : null;

  return (
    <div className="flex flex-col gap-4">
      <ShareBanner />
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink-900">Khám phá giáo án và tài liệu</p>
            <p className="mt-1 text-sm text-ink-500">Lọc nhanh theo lớp hoặc môn để bắt đầu tiết dạy.</p>
          </div>
          {isDemo ? <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Mẫu minh họa</span> : null}
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_150px_190px]">
          <label className="relative block">
            <span className="sr-only">Tìm kiếm giáo án và tài liệu</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm theo tên hoặc mô tả…"
              aria-label="Tìm kiếm giáo án và tài liệu"
              className="h-10 w-full rounded-lg border border-canvas-300 bg-canvas-50 pl-9 pr-3 text-sm text-ink-900 outline-none transition placeholder:text-ink-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
          </label>
          <label className="flex items-center">
            <span className="sr-only">Lọc theo lớp</span>
            <select value={grade} onChange={(event) => setGrade(event.target.value)} aria-label="Lọc theo lớp" className="h-10 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              <option value="all">Tất cả lớp</option>
              {gradeOptions.map((value) => <option key={value} value={value}>Lớp {value}</option>)}
            </select>
          </label>
          <label className="flex items-center">
            <span className="sr-only">Lọc theo môn</span>
            <select value={subject} onChange={(event) => setSubject(event.target.value)} aria-label="Lọc theo môn" className="h-10 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              <option value="all">Tất cả môn</option>
              {subjectOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
      </Card>

      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      {demoMessage ? <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700">{demoMessage}</p> : null}

      {filteredTemplates.length === 0 ? (
        <Card>
          <div className="py-8 text-center">
            <FileText className="mx-auto h-8 w-8 text-ink-300" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ink-700">Không tìm thấy mẫu phù hợp</p>
            <p className="mt-1 text-sm text-ink-500">Hãy thử đổi từ khóa hoặc bộ lọc.</p>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {filteredTemplates.map((template) => {
            const subjectLabel = template.subject_name ?? subjectNames[template.subject_id] ?? "Môn học";
            return (
              <Card key={template.id} className="flex h-full flex-col justify-between gap-5 transition hover:border-brand-200 hover:shadow-md">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                      <FileText className="h-5 w-5" aria-hidden="true" />
                    </span>
                    {template.isDemo ? <span className="rounded-full bg-canvas-100 px-2.5 py-1 text-[11px] font-semibold text-ink-500">Bản demo</span> : null}
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-ink-900">{template.name}</h2>
                  <p className="mt-1 text-sm leading-6 text-ink-500">{template.description || "Không có mô tả"}</p>
                  <div className="mt-4 flex flex-wrap gap-2 text-xs font-medium text-ink-500">
                    <span className="rounded-full bg-canvas-100 px-2.5 py-1">Lớp {template.grade_id}</span>
                    <span className="rounded-full bg-canvas-100 px-2.5 py-1">{subjectLabel}</span>
                    <span className="rounded-full bg-canvas-100 px-2.5 py-1">{template.duration_minutes} phút</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-canvas-200 pt-4">
                  <button type="button" onClick={() => setPreviewId(template.id)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                    <Eye className="h-4 w-4" aria-hidden="true" /> Xem trước
                  </button>
                  <div className="flex items-center gap-2">
                    {template.isDemo ? (
                      <button type="button" onClick={() => handleDemoApply(template)} className="rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Dùng mẫu</button>
                    ) : (
                      <Link href={`/lessons/new?templateId=${encodeURIComponent(template.id)}`} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100">Dùng mẫu</Link>
                    )}
                    {!template.isDemo ? <button type="button" onClick={() => setForm({ mode: "edit", template })} aria-label={`Chỉnh sửa mẫu ${template.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100"><Pencil className="h-4 w-4" aria-hidden="true" /></button> : null}
                    {!template.isDemo ? <button type="button" onClick={() => setForm({ mode: "create", template: { ...template, id: "", name: `Bản sao ${template.name}` } })} aria-label={`Nhân bản mẫu ${template.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100"><Copy className="h-4 w-4" aria-hidden="true" /></button> : null}
                    <button type="button" onClick={() => setDeleteCandidate(template)} disabled={deletingId === template.id} aria-label={`Xóa mẫu ${template.name}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-50">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {previewTemplate ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewId(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="template-preview-title" className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-canvas-300 bg-canvas-50 p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">{previewTemplate.isDemo ? "Bản demo" : "Nội dung thư viện"}</p>
                <h2 id="template-preview-title" className="mt-1 text-xl font-semibold text-ink-900">{previewTemplate.name}</h2>
              </div>
              <button type="button" onClick={() => setPreviewId(null)} aria-label="Đóng xem trước" className="inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><X className="h-5 w-5" aria-hidden="true" /></button>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <PreviewStat label="Khối lớp" value={`Lớp ${previewTemplate.grade_id}`} />
              <PreviewStat label="Môn học" value={previewTemplate.subject_name ?? subjectNames[previewTemplate.subject_id] ?? "Môn học"} />
              <PreviewStat label="Thời lượng" value={`${previewTemplate.duration_minutes} phút`} />
            </div>
            <p className="mt-5 text-sm leading-6 text-ink-700">{previewTemplate.description || "Mẫu này giúp bạn bắt đầu nhanh một tiết dạy có mục tiêu, hoạt động và đánh giá rõ ràng."}</p>
            {previewTemplate.content ? <div className="mt-5 rounded-xl bg-brand-50 p-4 text-sm text-brand-800"><p className="font-semibold">Nội dung giáo án đã lưu</p><p className="mt-1">{previewTemplate.content.metadata.title} · {previewTemplate.content.activities.length} hoạt động.</p></div> : <div className="mt-5 rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
              <p className="font-semibold">Gợi ý cấu trúc</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Khởi động và kết nối kiến thức nền</li>
                <li>Hình thành kiến thức qua nhiệm vụ ngắn</li>
                <li>Luyện tập, vận dụng và đánh giá cuối tiết</li>
              </ul>
            </div>}
          </div>
        </div>
      ) : null}
      {form ? <TemplateForm initial={form.template} grades={grades} subjects={subjects} mode={form.mode} onSaved={handleSaved} onCancel={() => setForm(null)} /> : null}
      {deleteCandidate ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4" role="presentation"><div role="dialog" aria-modal="true" aria-label="Xác nhận xóa mẫu giáo án" className="w-full max-w-md rounded-2xl bg-canvas-50 p-6 shadow-xl"><h2 className="text-lg font-semibold text-ink-900">Xóa mẫu giáo án?</h2><p className="mt-2 text-sm text-ink-600">{deleteCandidate.isDemo ? "Mẫu minh họa chỉ tồn tại trên màn hình này." : `Mẫu “${deleteCandidate.name}” sẽ bị xóa khỏi tổ chức của bạn.`}</p><div className="mt-5 flex justify-end gap-3"><button type="button" onClick={() => setDeleteCandidate(null)} className="rounded-lg border border-canvas-300 px-4 py-2 text-sm font-medium text-ink-700">Hủy</button><button type="button" onClick={() => { const candidate = deleteCandidate; setDeleteCandidate(null); void handleDelete(candidate); }} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">Xóa mẫu</button></div></div></div> : null}
    </div>
  );
}

function PreviewStat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-canvas-100 p-3"><p className="text-xs text-ink-500">{label}</p><p className="mt-1 text-sm font-semibold text-ink-900">{value}</p></div>;
}
