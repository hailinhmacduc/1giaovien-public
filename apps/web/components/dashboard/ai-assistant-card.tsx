"use client";

import Link from "next/link";
import type { LucideIcon } from "../ui/icons.js";
import { ArrowRight, Bot, ClipboardList, FileSpreadsheet, Presentation, Search, Sparkles } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { lessonWizardHref, useTeachingSuggestions } from "./use-teaching-suggestions.js";

/**
 * "Trợ lý 1giaovien" — the sidebar shortcut panel. Every row navigates to a
 * feature that exists today; the first one carries the teacher's subject +
 * grade into the wizard so the assistant starts where they teach.
 */
export function AiAssistantCard() {
  const { data } = useTeachingSuggestions();
  const context = data?.context ?? null;

  const actions: { icon: LucideIcon; label: string; hint: string; href: string; tint: string }[] = [
    {
      icon: Sparkles,
      label: "Gợi ý bài dạy theo chương trình",
      hint: context ? `${context.subjectName} · ${context.gradeName}` : "Soạn giáo án bám sát SGK",
      href: lessonWizardHref(context),
      tint: "bg-brand-50 text-brand-600",
    },
    {
      icon: ClipboardList,
      label: "Tạo đề kiểm tra nhanh",
      hint: "Trắc nghiệm, tự luận theo ma trận",
      href: "/toolkit/quizzes",
      tint: "bg-[#e7f6ee] text-[#16a668]",
    },
    {
      icon: Search,
      label: "Tìm học liệu theo chủ đề",
      hint: "Kho học liệu đã lưu",
      href: "/materials",
      tint: "bg-[#f1ecfe] text-[#7c5cfc]",
    },
    {
      icon: Presentation,
      label: "Tạo slide bài giảng",
      hint: "Trình chiếu từ giáo án có sẵn",
      href: "/toolkit/slides",
      tint: "bg-[#fdf3e0] text-[#e8a020]",
    },
  ];

  return (
    <Card decor>
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gold-gradient text-white shadow-sm">
          <Bot className="h-5 w-5" aria-hidden="true" />
        </span>
        <h2 className="font-display text-base font-bold text-ink-900">Trợ lý 1giaovien</h2>
      </div>
      <p className="mt-3 text-sm text-ink-500">Mình có thể giúp gì cho thầy cô hôm nay?</p>

      <ul className="mt-3 flex flex-col gap-2">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <li key={action.label}>
              <Link
                href={action.href}
                prefetch={false}
                className="flex w-full items-center gap-3 rounded-xl border border-canvas-300 px-3 py-2.5 text-left text-sm text-ink-700 transition hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100"
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${action.tint}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug">{action.label}</span>
                  <span className="block truncate text-xs text-ink-500">{action.hint}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-ink-300" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>

      <Link
        href="/toolkit/worksheets"
        prefetch={false}
        className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
      >
        <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
        Tạo phiếu học tập
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </Card>
  );
}
