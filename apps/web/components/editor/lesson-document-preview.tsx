"use client";

import React from "react";
import type { LessonActivityV2, LessonPlanV1, LessonPlanV2 } from "@soanday/ai-contracts";
import { humanizeTeacherLines } from "@soanday/domain/src/quality/teacher-text.js";
import { activityBlockId } from "../../lib/editor/block-id.js";
import { MathText } from "./math-text.js";

export type PreviewLineItem = { text: string; key: string };

/**
 * Converts the canonical string arrays into stable, non-empty list items for
 * the read-only document surface. The source array is never mutated.
 */
export function linesToItems(lines: readonly string[]): PreviewLineItem[] {
  return lines.flatMap((line, index) => {
    const text = line.trim();
    return text ? [{ text, key: `${index}-${text}` }] : [];
  });
}

export function objectiveCategoryLabel(category: LessonPlanV1["objectives"][number]["category"]): string {
  switch (category) {
    case "knowledge_skill":
      return "Kiến thức, kĩ năng";
    case "competency":
      return "Năng lực";
    case "quality":
      return "Phẩm chất";
    case "digital_competency":
      return "Năng lực số";
    case "other":
      return "Mục tiêu khác";
    default: {
      const _exhaustive: never = category;
      return _exhaustive;
    }
  }
}

function ListBlock({ label, lines }: { label: string; lines: readonly string[] }) {
  const items = linesToItems(lines);
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-ink-700">{label}</h3>
      <ul aria-label={label} className="flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-7 text-ink-700">
        {items.map((item) => (
          <li key={item.key}><MathText value={item.text} /></li>
        ))}
      </ul>
    </div>
  );
}

function CellContent({ lines }: { lines: readonly string[] }) {
  const items = linesToItems(lines);
  if (items.length === 0) {
    return <span className="text-sm italic text-ink-500">Chưa có nội dung</span>;
  }

  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm leading-6 text-ink-700">
      {items.map((item) => (
        <li key={item.key}><MathText value={item.text} /></li>
      ))}
    </ul>
  );
}

function ActivityTable({ activity, index }: { activity: LessonPlanV1["activities"][number]; index: number }) {
  const rows = [
    { label: "Hoạt động của giáo viên", lines: activity.teacherActions },
    { label: "Hoạt động của học sinh", lines: activity.studentActions },
    { label: "Sản phẩm", lines: activity.expectedProducts },
    {
      label: "Đánh giá",
      lines: [...activity.assessment.method, ...activity.assessment.evidence],
    },
  ];

  return (
    <section id={activityBlockId(index)} className="lesson-document-preview__activity scroll-mt-24 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-canvas-200 pb-2">
        <h3 className="text-base font-bold text-ink-900">
          {index + 1}. {activity.title}
        </h3>
        <span className="text-sm font-medium text-ink-500">{activity.durationMinutes} phút</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-canvas-300">
        <table className="min-w-[680px] w-full border-collapse text-left">
          <caption className="sr-only">
            Nội dung hoạt động {index + 1}: {activity.title}
          </caption>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-canvas-200 last:border-b-0">
                <th
                  scope="row"
                  className="w-48 bg-canvas-100 px-4 py-3 align-top text-xs font-semibold leading-5 text-ink-700"
                >
                  {row.label}
                </th>
                <td className="px-4 py-3 align-top">
                  <CellContent lines={row.lines} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DocumentHeader({
  metadata,
}: {
  metadata: { title: string; subject: string; grade: number; durationMinutes: number; textbookLabel?: string | null };
}) {
  return (
    <header className="border-b border-ink-700 pb-6">
      <h1 className="text-xs font-bold uppercase tracking-[0.22em] text-brand-600">GIÁO ÁN</h1>
      <h2 className="mt-3 text-2xl font-bold leading-tight text-ink-900 sm:text-3xl">{metadata.title}</h2>
      <dl className="mt-5 grid grid-cols-1 gap-x-8 gap-y-2 text-sm leading-6 text-ink-700 sm:grid-cols-2">
        <div>
          <dt className="inline font-semibold">Môn học: </dt>
          <dd className="inline">{metadata.subject}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Lớp: </dt>
          <dd className="inline">{metadata.grade}</dd>
        </div>
        <div>
          <dt className="inline font-semibold">Thời lượng: </dt>
          <dd className="inline">{metadata.durationMinutes} phút</dd>
        </div>
        {metadata.textbookLabel ? (
          <div>
            <dt className="inline font-semibold">Nguồn: </dt>
            <dd className="inline">{metadata.textbookLabel}</dd>
          </div>
        ) : null}
      </dl>
    </header>
  );
}

type PreviewCitation = {
  ref: string;
  pageStart?: number | null;
  pageEnd?: number | null;
};

/**
 * Human-readable citation list. It intentionally renders only the issued ref
 * and page range — never backend source/chunk identifiers — while retaining a
 * visible audit trail from each generated lesson back to the selected SGK.
 */
function CitationList({ citations }: { citations: readonly PreviewCitation[] }) {
  if (citations.length === 0) return null;
  const isGrounded = citations.some((citation) => /^[TV][1-9]\d*$/u.test(citation.ref));
  return (
    <section className="rounded-xl border border-brand-100 bg-brand-50/50 p-4 text-sm text-ink-700">
      <h2 className="font-semibold text-ink-900">{isGrounded ? "Nguồn SGK đã kiểm chứng" : "Nguồn tham khảo"}</h2>
      <ul className="mt-2 flex flex-wrap gap-2" aria-label={isGrounded ? "Nguồn SGK đã kiểm chứng" : "Nguồn tham khảo"}>
        {citations.map((citation) => (
          <li key={citation.ref} className="rounded-md border border-brand-100 bg-canvas-0 px-2 py-1 text-xs font-medium text-brand-800">
            {citation.ref}{formatCitationPage(citation)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function formatCitationPage(citation: PreviewCitation): string {
  if (citation.pageStart === null || citation.pageStart === undefined) return "";
  if (citation.pageEnd === null || citation.pageEnd === undefined || citation.pageEnd === citation.pageStart) {
    return ` · tr. ${citation.pageStart}`;
  }
  return ` · tr. ${citation.pageStart}–${citation.pageEnd}`;
}

/** Read-only, document-like view derived directly from the canonical lesson JSON. */
export function LessonDocumentPreview({ content }: { content: LessonPlanV1 | LessonPlanV2 }) {
  if (content.schemaVersion === "lesson-plan-v2") {
    return <LessonDocumentPreviewV2 content={content} />;
  }
  return <LessonDocumentPreviewV1 content={content} />;
}

function LessonDocumentPreviewV1({ content }: { content: LessonPlanV1 }) {
  const categories = Array.from(
    content.objectives.reduce((groups, objective) => {
      const current = groups.get(objective.category) ?? [];
      current.push(objective);
      groups.set(objective.category, current);
      return groups;
    }, new Map<LessonPlanV1["objectives"][number]["category"], LessonPlanV1["objectives"]>()),
  );

  return (
    <article
      aria-label="Bản xem trước giáo án"
      className="lesson-document-preview rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm sm:p-8"
    >
      <DocumentHeader metadata={content.metadata} />

      <div className="lesson-document-preview__body flex flex-col gap-8 pt-7">
        <section id="block-objectives" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-ink-900">I. Yêu cầu cần đạt</h2>
          <div className="flex flex-col gap-4">
            {categories.map(([category, objectives]) => (
              <div key={category} className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-brand-700">{objectiveCategoryLabel(category)}</h3>
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-7 text-ink-700">
                  {objectives.map((objective) => (
                    <li key={objective.id}>{objective.text}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="block-preparation" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-ink-900">II. Đồ dùng dạy học</h2>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <ListBlock label="Giáo viên chuẩn bị" lines={content.preparation.teacher} />
            <ListBlock label="Học sinh chuẩn bị" lines={content.preparation.students} />
          </div>
        </section>

        <section id="block-activities-heading" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-bold text-ink-900">III. Tiến trình bài dạy</h2>
            <span className="text-sm text-ink-500">Tổng thời lượng: {content.metadata.durationMinutes} phút</span>
          </div>
          <div className="flex flex-col gap-7">
            {content.activities.map((activity, index) => (
              <ActivityTable key={activity.id} activity={activity} index={index} />
            ))}
          </div>
        </section>

        <section id="block-assessment" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-ink-900">IV. Đánh giá</h2>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <ListBlock label="Đánh giá trong giờ" lines={content.assessment.duringLesson} />
            <ListBlock label="Đánh giá sau bài" lines={content.assessment.afterLesson} />
          </div>
        </section>

        <CitationList citations={content.citations} />

        {humanizeTeacherLines(content.assumptions).length > 0 ? (
          <aside className="rounded-xl border border-[#f0d9ad] bg-[#fffaf0] p-4 text-sm leading-6 text-ink-700">
            <h2 className="font-semibold text-ink-900">Lưu ý khi sử dụng</h2>
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
              {linesToItems(humanizeTeacherLines(content.assumptions)).map((item) => (
                <li key={item.key}><MathText value={item.text} /></li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// v2 (Công văn 5512 / KHBD) rendering
// ---------------------------------------------------------------------------

type NamedItem = { name: string; text: string };

function NamedListBlock({ items }: { items: readonly NamedItem[] }) {
  if (items.length === 0) return null;

  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-7 text-ink-700">
      {items.map((item, index) => (
        <li key={`${item.name}-${index}`}>
          <span className="font-semibold">{item.name}: </span>
          <MathText value={item.text} />
        </li>
      ))}
    </ul>
  );
}

function OrganizationSteps({ organization }: { organization: LessonActivityV2["organization"] }) {
  const steps = [
    { label: "Chuyển giao nhiệm vụ", lines: organization.transfer },
    { label: "Thực hiện nhiệm vụ", lines: organization.perform },
    { label: "Báo cáo, thảo luận", lines: organization.report },
    { label: "Kết luận, nhận định", lines: organization.conclude },
  ];

  return (
    <div className="flex flex-col gap-3">
      {steps.map((step) => (
        <div key={step.label} className="flex flex-col gap-1">
          <h4 className="text-xs font-semibold text-ink-700">{step.label}</h4>
          <CellContent lines={step.lines} />
        </div>
      ))}
    </div>
  );
}

function ActivityTableV2({ activity, index }: { activity: LessonActivityV2; index: number }) {
  return (
    <section id={activityBlockId(index)} className="lesson-document-preview__activity scroll-mt-24 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-canvas-200 pb-2">
        <h3 className="text-base font-bold text-ink-900">{activity.title}</h3>
        <span className="text-sm font-medium text-ink-500">{activity.durationMinutes} phút</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-canvas-300">
        <table className="min-w-[680px] w-full border-collapse text-left">
          <caption className="sr-only">
            Nội dung hoạt động {index + 1}: {activity.title}
          </caption>
          <tbody>
            <tr className="border-b border-canvas-200">
              <th scope="row" className="w-48 bg-canvas-100 px-4 py-3 align-top text-xs font-semibold leading-5 text-ink-700">
                a) Mục tiêu
              </th>
              <td className="px-4 py-3 align-top">
                <CellContent lines={activity.objective} />
              </td>
            </tr>
            <tr className="border-b border-canvas-200">
              <th scope="row" className="w-48 bg-canvas-100 px-4 py-3 align-top text-xs font-semibold leading-5 text-ink-700">
                b) Nội dung
              </th>
              <td className="px-4 py-3 align-top">
                <CellContent lines={activity.content} />
              </td>
            </tr>
            <tr className="border-b border-canvas-200">
              <th scope="row" className="w-48 bg-canvas-100 px-4 py-3 align-top text-xs font-semibold leading-5 text-ink-700">
                c) Sản phẩm
              </th>
              <td className="px-4 py-3 align-top">
                <CellContent lines={activity.product} />
              </td>
            </tr>
            <tr className="last:border-b-0">
              <th scope="row" className="w-48 bg-canvas-100 px-4 py-3 align-top text-xs font-semibold leading-5 text-ink-700">
                d) Tổ chức thực hiện
              </th>
              <td className="px-4 py-3 align-top">
                <OrganizationSteps organization={activity.organization} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Read-only 5512 (KHBD) view, mirroring `toDocumentModelV2`'s section layout. */
function LessonDocumentPreviewV2({ content }: { content: LessonPlanV2 }) {
  return (
    <article
      aria-label="Bản xem trước giáo án"
      className="lesson-document-preview rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm sm:p-8"
    >
      <DocumentHeader metadata={content.metadata} />

      <div className="lesson-document-preview__body flex flex-col gap-8 pt-7">
        <section id="block-objectives" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-ink-900">I. MỤC TIÊU</h2>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-brand-700">1. Về kiến thức</h3>
              <ul className="flex list-disc flex-col gap-1.5 pl-5 text-[15px] leading-7 text-ink-700">
                {linesToItems(content.objectives.knowledge).map((item) => (
                  <li key={item.key}><MathText value={item.text} /></li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-brand-700">2. Về năng lực</h3>
              <div className="flex flex-col gap-1">
                <h4 className="text-xs font-semibold text-ink-700">Năng lực chung:</h4>
                <NamedListBlock items={content.objectives.competencies.general} />
              </div>
              <div className="flex flex-col gap-1">
                <h4 className="text-xs font-semibold text-ink-700">Năng lực đặc thù:</h4>
                <NamedListBlock items={content.objectives.competencies.specific} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-brand-700">3. Về phẩm chất</h3>
              <NamedListBlock items={content.objectives.qualities} />
            </div>
          </div>
        </section>

        <section id="block-preparation" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <h2 className="text-lg font-bold text-ink-900">II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU</h2>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <ListBlock label="Giáo viên" lines={content.materials.teacher} />
            <ListBlock label="Học sinh" lines={content.materials.students} />
          </div>
        </section>

        <section id="block-activities-heading" className="lesson-document-preview__section scroll-mt-24 flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-bold text-ink-900">III. TIẾN TRÌNH DẠY HỌC</h2>
            <span className="text-sm text-ink-500">Tổng thời lượng: {content.metadata.durationMinutes} phút</span>
          </div>
          <div className="flex flex-col gap-7">
            {content.activities.map((activity, index) => (
              <ActivityTableV2 key={activity.id} activity={activity} index={index} />
            ))}
          </div>
        </section>

        <CitationList citations={content.citations} />

        {humanizeTeacherLines(content.assumptions).length > 0 ? (
          <aside className="rounded-xl border border-[#f0d9ad] bg-[#fffaf0] p-4 text-sm leading-6 text-ink-700">
            <h2 className="font-semibold text-ink-900">Lưu ý khi sử dụng</h2>
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-5">
              {linesToItems(humanizeTeacherLines(content.assumptions)).map((item) => (
                <li key={item.key}><MathText value={item.text} /></li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </article>
  );
}
