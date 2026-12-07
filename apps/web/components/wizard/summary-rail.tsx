"use client";

import type { LucideIcon } from "../ui/icons.js";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  ClipboardList,
  Clock,
  FileText,
  GraduationCap,
  Library,
  Sparkles,
  Users,
} from "../ui/icons.js";
import { CARD_CLASS, CARD_TITLE_CLASS, ICON_BADGE_CLASS } from "./field-styles.js";
import type { WizardFormState } from "./types.js";

const PLACEHOLDER = "—";

/** Static preview objectives — visual only, not persisted (SCREEN-SPECS §2: "preview, not persisted"). */
function SummaryRow({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <span className="flex shrink-0 items-center gap-2 text-ink-500">
        <Icon className="h-4 w-4" aria-hidden="true" />
        {label}
      </span>
      <span className="min-w-0 text-right font-medium text-ink-900">{value}</span>
    </div>
  );
}

/**
 * Sticky right rail: live input summary, AI-suggested objectives (preview
 * only), and the primary/secondary actions. The primary CTA is wired by the
 * parent to the real advance/create handler. "Lưu bản nháp" and "Nhập từ file
 * Word" used to sit here permanently disabled; a dead control a teacher keeps
 * clicking reads as a broken app, so they are removed until they do something.
 */
export function SummaryRail({
  form,
  educationLevelName,
  gradeName,
  subjectName,
  outcomeCount,
  primaryLabel,
  primaryBusy,
  primaryDisabled,
  onPrimary,
  onBack,
  submitError,
}: {
  form: WizardFormState;
  educationLevelName?: string;
  gradeName?: string;
  subjectName?: string;
  outcomeCount: number;
  primaryLabel: string;
  primaryBusy: boolean;
  primaryDisabled: boolean;
  onPrimary: () => void;
  onBack?: () => void;
  submitError: string | null;
}) {
  const sourceValue = form.textbookScope
    ? `${form.textbookScope.textbookLabel ?? "SGK"} · ${form.textbookScope.lessonTitle ?? "Bài SGK"} · ${outcomeCount} YCCĐ`
    : "Chưa chọn SGK";

  return (
    <div className="flex flex-col gap-4">
      <section className={CARD_CLASS}>
        <h2 className={CARD_TITLE_CLASS}>
          <span className={ICON_BADGE_CLASS}>
            <ClipboardList className="h-5 w-5" aria-hidden="true" />
          </span>
          Tóm tắt đầu vào
        </h2>

        <div className="mt-4 flex flex-col gap-3">
          <SummaryRow icon={GraduationCap} label="Cấp học" value={educationLevelName || PLACEHOLDER} />
          <SummaryRow icon={Users} label="Lớp" value={gradeName || PLACEHOLDER} />
          <SummaryRow icon={BookOpen} label="Môn học" value={subjectName || PLACEHOLDER} />
          <SummaryRow icon={FileText} label="Tên bài dạy" value={form.title.trim() || PLACEHOLDER} />
          <SummaryRow icon={Clock} label="Thời lượng" value={form.durationMinutes ? `${form.durationMinutes} phút` : PLACEHOLDER} />
          <SummaryRow icon={BarChart3} label="Mức độ" value={form.difficultyLevel || PLACEHOLDER} />
          <SummaryRow icon={Library} label="Nguồn" value={sourceValue} />
        </div>
      </section>

      <section className={CARD_CLASS}>
        <h2 className={CARD_TITLE_CLASS}>
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#f1ecfe] text-[#7c5cfc]">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          Mẹo soạn nhanh
        </h2>
        <p className="mt-3 text-sm leading-6 text-ink-700">
          Chọn đúng bài trong SGK để AI bám sát nội dung sách. Nếu bài của bạn không có trong SGK,
          chuyển sang <span className="font-medium text-ink-900">Tự soạn theo mô tả</span> và mô tả
          càng rõ thì giáo án càng sát ý bạn.
        </p>
      </section>

      <div className="flex flex-col gap-3">
        {submitError ? (
          <p className="text-sm text-[#de4c4c]" role="alert">
            {submitError}
          </p>
        ) : null}

        <button
          type="button"
          onClick={onPrimary}
          disabled={primaryDisabled}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-brand-500 px-5 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-ink-300 disabled:text-ink-500"
        >
          {primaryBusy ? "Đang tạo..." : primaryLabel}
          {!primaryBusy ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : null}
        </button>

        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            disabled={primaryBusy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-ink-700 transition hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Quay lại
          </button>
        ) : null}
      </div>
    </div>
  );
}
