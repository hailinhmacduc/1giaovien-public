"use client";

import Link from "next/link";
import type { LucideIcon } from "../ui/icons.js";
import { ArrowRight, BookOpen, Calculator, FlaskConical, History, MessageSquare, Palette } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { lessonWizardHref, useTeachingSuggestions, type LessonSuggestion, type TeachingContext } from "./use-teaching-suggestions.js";

const TINTS = [
  "bg-[#fdecec] text-[#de4c4c]",
  "bg-brand-50 text-brand-600",
  "bg-[#f1ecfe] text-[#7c5cfc]",
  "bg-[#e7f6ee] text-[#16a668]",
];

/** Subject-appropriate glyph, matched on the Vietnamese subject name. */
function iconForSubject(subjectName: string): LucideIcon {
  const name = subjectName.toLowerCase();
  if (name.includes("toán")) return Calculator;
  if (name.includes("lý") || name.includes("hoá") || name.includes("hóa") || name.includes("sinh") || name.includes("khoa học")) return FlaskConical;
  if (name.includes("sử")) return History;
  if (name.includes("anh") || name.includes("ngoại ngữ")) return MessageSquare;
  if (name.includes("nhạc") || name.includes("thuật")) return Palette;
  return BookOpen;
}

function SuggestionRow({ suggestion, context, index }: { suggestion: LessonSuggestion; context: TeachingContext; index: number }) {
  const Icon = iconForSubject(context.subjectName);
  return (
    <li className="flex items-start gap-3 py-3">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${TINTS[index % TINTS.length]}`}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium text-ink-500">
          {context.subjectName} · {context.gradeName}
        </p>
        <Link
          href={lessonWizardHref(context, suggestion.title)}
          prefetch={false}
          className="block text-sm font-semibold text-ink-900 hover:text-brand-600"
        >
          {suggestion.lessonCode ? `${suggestion.lessonCode}. ` : ""}
          {suggestion.title}
        </Link>
        <p className="mt-0.5 truncate text-xs text-ink-500">{suggestion.chapterTitle ?? suggestion.textbookTitle}</p>
      </div>
    </li>
  );
}

/**
 * "Gợi ý bài dạy" — the next SGK lessons for the subject and grade this
 * teacher actually teaches (saved default, else their latest lesson plan).
 * Lessons they already have a plan for drop out of the list.
 */
export function SuggestionsCard() {
  const { data, error, isPending } = useTeachingSuggestions();
  const context = data?.context ?? null;
  const suggestions = data?.suggestions ?? [];

  return (
    <Card decor>
      <h2 className="font-display text-base font-bold text-ink-900">Gợi ý bài dạy</h2>
      <p className="mt-0.5 text-xs text-ink-500">
        {context
          ? `${context.subjectName} · ${context.gradeName}${context.source === "recent_lesson" ? " (theo giáo án gần đây)" : ""}`
          : "Dựa trên môn và lớp thầy cô đang dạy"}
      </p>

      {isPending ? (
        <ul className="mt-3 flex flex-col divide-y divide-canvas-200" aria-hidden="true">
          {[0, 1, 2].map((row) => (
            <li key={row} className="flex items-start gap-3 py-3">
              <span className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-canvas-200" />
              <span className="flex-1 space-y-2 py-1">
                <span className="block h-3 w-20 animate-pulse rounded bg-canvas-200" />
                <span className="block h-3.5 w-full animate-pulse rounded bg-canvas-200" />
              </span>
            </li>
          ))}
        </ul>
      ) : error ? (
        <p className="py-6 text-center text-sm text-[#de4c4c]" role="alert">
          Không tải được gợi ý bài dạy. Vui lòng tải lại trang.
        </p>
      ) : !context ? (
        <div className="mt-3">
          <p className="text-sm text-ink-500">
            Chưa biết thầy cô dạy môn và lớp nào. Soạn giáo án đầu tiên để 1giaovien gợi ý các bài tiếp theo đúng SGK.
          </p>
          {/* Deliberately not "chọn môn & lớp trong Cài đặt": save_teacher_settings
              rejects any pair without curriculum_outcomes rows, and production has
              almost none — that CTA would be a dead end. Creating a lesson sets the
              same context and works today. */}
          <Link href="/lessons/new" prefetch={false} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline">
            Soạn giáo án đầu tiên
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      ) : suggestions.length === 0 ? (
        <div className="mt-3">
          <p className="text-sm text-ink-500">
            Chưa có dữ liệu SGK cho {context.subjectName} {context.gradeName.toLowerCase()}. Thầy cô vẫn có thể tự nhập tên bài.
          </p>
          <Link
            href={lessonWizardHref(context)}
            prefetch={false}
            className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
          >
            Soạn giáo án mới
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <>
          <ul className="mt-3 flex flex-col divide-y divide-canvas-200">
            {suggestions.map((suggestion, index) => (
              <SuggestionRow key={suggestion.id} suggestion={suggestion} context={context} index={index} />
            ))}
          </ul>
          <Link
            href={lessonWizardHref(context)}
            prefetch={false}
            className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
          >
            Xem tất cả gợi ý
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </>
      )}
    </Card>
  );
}
