import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { LessonTemplatePreview } from "@soanday/domain";
import { Bookmark, CheckCircle2, Clock, FileCheck2, Presentation, X } from "../ui/icons.js";

/** Shapes we read out of the stored lesson-plan-v1 content. Everything is optional on purpose. */
type Objective = { text: string; category?: string };
type Activity = { title: string; durationMinutes?: number; teacherActions: string[]; studentActions: string[]; resources: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => typeof entry === "string" ? entry.trim() : "").filter((entry) => entry.length > 0);
}

function readObjectives(value: unknown): Objective[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === "string" && entry.trim()) return [{ text: entry.trim() }];
    if (isRecord(entry) && typeof entry.text === "string" && entry.text.trim()) {
      return [{ text: entry.text.trim(), category: typeof entry.category === "string" ? entry.category : undefined }];
    }
    return [];
  });
}

function readActivities(value: unknown): Activity[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    if (!title) return [];
    return [{
      title,
      durationMinutes: typeof entry.durationMinutes === "number" ? entry.durationMinutes : undefined,
      teacherActions: readStrings(entry.teacherActions),
      studentActions: readStrings(entry.studentActions),
      resources: readStrings(entry.resources),
    }];
  });
}

const objectiveCategoryLabel: Record<string, string> = {
  knowledge_skill: "Kiến thức – kĩ năng",
  competency: "Năng lực",
  attitude: "Phẩm chất",
};

export function TemplatePreviewDialog({ open, templateId: _templateId, title: _title, preview, loading = false, onClose, onUse, saved = false, onSave, using = false }: {
  open: boolean;
  templateId: string;
  title: string;
  preview: LessonTemplatePreview | null;
  loading?: boolean;
  onClose: () => void;
  onUse: () => void;
  saved?: boolean;
  onSave?: () => void;
  using?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  // Hold the page still while the teacher reads the plan. Pad by the scrollbar width
  // that hiding overflow reclaims, otherwise the whole layout jumps sideways on open.
  useEffect(() => {
    if (!open) return undefined;
    const { body, documentElement } = document;
    const scrollbarWidth = window.innerWidth - documentElement.clientWidth;
    const previousOverflow = body.style.overflow;
    const previousPaddingRight = body.style.paddingRight;
    body.style.overflow = "hidden";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPaddingRight;
    };
  }, [open]);
  if (!open || !mounted) return null;

  const content = preview?.structuredContent ?? {};
  const objectives = readObjectives(content.objectives);
  const activities = readActivities(content.activities);
  const assessment = isRecord(content.assessment) ? content.assessment : {};
  const duringLesson = readStrings(assessment.duringLesson);
  const afterLesson = readStrings(assessment.afterLesson);
  const preparation = isRecord(content.preparation) ? content.preparation : {};
  const teacherPrep = readStrings(preparation.teacher);
  const studentPrep = readStrings(preparation.students);
  const metadata = isRecord(content.metadata) ? content.metadata : {};
  const textbookLabel = typeof metadata.textbookLabel === "string" ? metadata.textbookLabel.trim() : "";
  const totalActivityMinutes = activities.reduce((sum, activity) => sum + (activity.durationMinutes ?? 0), 0);

  // Every (app) page is wrapped in .page-transition, whose animation settles on
  // `transform: translateY(0)` with fill-mode both. That transform makes the wrapper
  // the containing block for `position: fixed`, so an inline dialog lands partway
  // down the scrolled list instead of the viewport and only dims the content column.
  // Portal to document.body, like the homeroom dialogs already do.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <button type="button" aria-label="Đóng bản xem trước" onClick={onClose} className="absolute inset-0 h-full w-full cursor-default bg-ink-900/50 backdrop-blur-sm" />
      <div role="dialog" aria-modal="true" aria-label="Xem trước giáo án" className="relative max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-canvas-300 bg-canvas-50 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-canvas-200 bg-canvas-50/95 px-5 py-4 backdrop-blur sm:px-7">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Bản xem trước</p><h2 id="lesson-template-preview-title" className="mt-1 text-lg font-semibold text-ink-900 sm:text-xl">{preview?.title ?? _title}</h2>{textbookLabel ? <p className="mt-1 text-xs font-medium text-ink-500">{textbookLabel}</p> : null}</div>
          <button type="button" onClick={onClose} aria-label="Đóng xem trước" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        {loading || !preview ? <div className="px-6 py-16 text-center text-sm text-ink-500">Đang tải bản xem trước…</div> : <>
          <div className="grid gap-3 px-5 py-5 sm:grid-cols-3 sm:px-7"><Stat icon={FileCheck2} label="Môn · lớp" value={`${preview.subjectName ?? "Môn học"} · Lớp ${preview.grade}`} /><Stat icon={Clock} label="Thời lượng" value={`${preview.durationMinutes ?? "—"} phút`} /><Stat icon={Presentation} label="Tài nguyên" value={preview.hasSlide ? "Có slide đi kèm" : "Giáo án mẫu"} /></div>

          {preview.summary ? <div className="mx-5 rounded-xl border border-canvas-300 bg-canvas-100 p-4 sm:mx-7"><p className="text-sm leading-6 text-ink-700">{preview.summary}</p></div> : null}

          <Section title="Mục tiêu bài dạy" count={objectives.length}>
            {objectives.length === 0 ? <Empty>Mẫu này chưa ghi mục tiêu.</Empty> : (
              <ul className="grid gap-2">
                {objectives.map((objective, index) => (
                  <li key={index} className="rounded-xl bg-canvas-100 px-3 py-2.5 text-sm leading-6 text-ink-700">
                    {objective.category && objectiveCategoryLabel[objective.category] ? <span className="mr-2 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700">{objectiveCategoryLabel[objective.category]}</span> : null}
                    {objective.text}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Tiến trình tiết dạy" count={activities.length} note={totalActivityMinutes > 0 ? `${totalActivityMinutes} phút` : undefined}>
            {activities.length === 0 ? <Empty>Mẫu này chưa ghi các hoạt động.</Empty> : (
              <ol className="grid gap-2">
                {activities.map((activity, index) => (
                  <li key={index} className="overflow-hidden rounded-xl border border-canvas-300 bg-canvas-50">
                    <details>
                      <summary className="flex cursor-pointer list-none items-start gap-3 px-3 py-3 text-sm font-semibold text-ink-900 hover:bg-canvas-100">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">{index + 1}</span>
                        <span className="min-w-0 flex-1 leading-6">{activity.title}</span>
                        {activity.durationMinutes ? <span className="shrink-0 rounded-full bg-canvas-100 px-2 py-1 text-[11px] font-semibold text-ink-500">{activity.durationMinutes}′</span> : null}
                      </summary>
                      <div className="grid gap-3 border-t border-canvas-200 px-3 py-3">
                        <ActionList label="Giáo viên làm gì" items={activity.teacherActions} />
                        <ActionList label="Học sinh làm gì" items={activity.studentActions} />
                        <ActionList label="Học liệu cần chuẩn bị" items={activity.resources} />
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {teacherPrep.length > 0 || studentPrep.length > 0 ? (
            <Section title="Chuẩn bị">
              <div className="grid gap-3 sm:grid-cols-2">
                <ActionList label="Giáo viên" items={teacherPrep} />
                <ActionList label="Học sinh" items={studentPrep} />
              </div>
            </Section>
          ) : null}

          <Section title="Đánh giá">
            {duringLesson.length === 0 && afterLesson.length === 0 ? <Empty>Mẫu này chưa ghi cách đánh giá.</Empty> : (
              <div className="grid gap-3">
                <ActionList label="Trong tiết dạy" items={duringLesson} />
                <ActionList label="Sau tiết dạy" items={afterLesson} />
              </div>
            )}
          </Section>

          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-canvas-200 bg-canvas-50/95 px-5 py-4 backdrop-blur sm:px-7">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Phiên bản {preview.revisionNo} · giữ nguyên khi tác giả sửa</span>
            <div className="flex gap-2">
              <button type="button" onClick={onSave} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-canvas-300 px-3 text-xs font-semibold text-ink-700 hover:bg-canvas-100"><Bookmark className="h-4 w-4" weight={saved ? "fill" : undefined} aria-hidden="true" /> {saved ? "Đã lưu" : "Lưu mẫu"}</button>
              <button type="button" onClick={onUse} disabled={using} aria-busy={using} className="h-10 rounded-lg bg-brand-500 px-5 text-xs font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60">{using ? "Đang tạo giáo án…" : "Dùng mẫu"}</button>
            </div>
          </div>
        </>}
      </div>
    </div>,
    document.body,
  );
}

function Section({ title, count, note, children }: { title: string; count?: number; note?: string; children: React.ReactNode }) {
  return (
    <section className="px-5 py-5 sm:px-7">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-base font-semibold text-ink-900">{title}</h3>
        {count !== undefined ? <span className="text-xs font-semibold text-ink-500">{count.toLocaleString("vi-VN")} mục</span> : null}
        {note ? <span className="text-xs font-semibold text-ink-500">· {note}</span> : null}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function ActionList({ label, items }: { label: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</p>
      <ul className="mt-1.5 grid list-disc gap-1.5 pl-5 text-sm leading-6 text-ink-700">
        {items.map((entry, index) => <li key={index}>{entry}</li>)}
      </ul>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-canvas-100 px-3 py-3 text-sm text-ink-500">{children}</p>;
}

function Stat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return <div className="rounded-xl border border-canvas-300 bg-canvas-50 p-3"><Icon className="h-5 w-5 text-brand-600" aria-hidden="true" /><p className="mt-2 text-xs font-semibold uppercase tracking-wide text-ink-500">{label}</p><p className="mt-1 text-sm font-semibold text-ink-900">{value}</p></div>;
}
