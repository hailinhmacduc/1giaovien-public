"use client";

import { useState } from "react";
import { BookOpen, Bookmark, Check, Info, Loader2, Plus, Sparkles } from "../ui/icons.js";
import { CARD_CLASS, CARD_TITLE_CLASS, ICON_BADGE_CLASS, LABEL_CLASS, TEXTAREA_CLASS } from "./field-styles.js";
import type {
  CurriculumOutcomeOption,
  OutcomeSelectionItem,
  OutcomeSource,
  TeacherOutcomeOption,
  TextbookEditionOption,
  TextbookLessonOption,
  WizardFormState,
} from "./types.js";

/** A row rendered in the unified outcomes checklist. */
interface OutcomeRow {
  key: string;
  text_vi: string;
  code: string | null;
  source: OutcomeSource;
  refId: string | null;
  sourceRefs?: string[];
  /** Whether this row can be saved to teacher_outcomes for reuse (fresh draft). */
  savable: boolean;
}

const SOURCE_BADGE: Record<OutcomeSource, { label: string; className: string }> = {
  curriculum: { label: "tự nạp", className: "border-[#bfe6d3] bg-[#e7f6ef] text-[#0f9d6f]" },
  ai: { label: "AI đề xuất", className: "border-[#dccff8] bg-[#f2ecfe] text-[#7c53e6]" },
  manual: { label: "của bạn", className: "border-brand-200 bg-brand-50 text-brand-700" },
};

function SourceBadge({ source }: { source: OutcomeSource }) {
  const badge = SOURCE_BADGE[source];
  return (
    <span
      className={`ml-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}

export function textbookLessonOptionLabel(lesson: TextbookLessonOption): string {
  const titleAlreadyIncludesCode = lesson.lesson_code !== null
    && lesson.lesson_title.toLocaleLowerCase("vi-VN").startsWith(lesson.lesson_code.toLocaleLowerCase("vi-VN"));
  const title = lesson.lesson_code && !titleAlreadyIncludesCode
    ? `${lesson.lesson_code}. ${lesson.lesson_title}`
    : lesson.lesson_title;
  const pages = `tr. ${lesson.page_start}–${lesson.page_end}`;
  const readiness = lesson.grounding_ready === false ? " · Chưa sẵn sàng AI" : "";
  return `${title} · ${pages}${readiness}`;
}

/**
 * Step 2 — nguồn tham chiếu (combined design). Learning outcomes ("yêu cầu cần
 * đạt") come from three origins in one checklist: the curriculum catalog, the
 * teacher's own saved outcomes, and fresh AI-suggested / manually-typed drafts.
 * Every item is tagged with its source; drafts can be saved for reuse. Data +
 * handlers are owned by LessonWizard (this component is presentational).
 */
export function StepSource({
  form,
  curriculumOutcomes,
  curriculumLoading,
  curriculumError,
  savedOutcomes,
  draftOutcomes,
  textbookEditions,
  textbookLessons,
  selectedTextbookEditionId,
  selectedTextbookLessonId,
  textbookLoading,
  textbookError,
  aiLoading,
  outcomeError,
  onChangeField,
  onToggleOutcome,
  onSuggestOutcomes,
  onSelectTextbookEdition,
  onSelectTextbookLesson,
  onAddManualOutcome,
  onSaveOutcomeForReuse,
}: {
  form: WizardFormState;
  curriculumOutcomes: CurriculumOutcomeOption[];
  curriculumLoading: boolean;
  curriculumError: string | null;
  savedOutcomes: TeacherOutcomeOption[];
  draftOutcomes: OutcomeSelectionItem[];
  textbookEditions: TextbookEditionOption[];
  textbookLessons: TextbookLessonOption[];
  selectedTextbookEditionId: string;
  selectedTextbookLessonId: string;
  textbookLoading: boolean;
  textbookError: string | null;
  aiLoading: boolean;
  outcomeError: string | null;
  onChangeField: <K extends keyof WizardFormState>(key: K, value: WizardFormState[K]) => void;
  onToggleOutcome: (item: Omit<OutcomeSelectionItem, "saved">) => void;
  onSuggestOutcomes: () => void;
  onSelectTextbookEdition: (editionId: string) => void;
  onSelectTextbookLesson: (lessonId: string) => void;
  onAddManualOutcome: (text: string) => void;
  onSaveOutcomeForReuse: (key: string) => void;
}) {
  const [manualText, setManualText] = useState("");

  const selectedKeys = new Set(form.selectedOutcomes.map((s) => s.key));

  // Merge the three origins into one ordered checklist. Drafts already carry the
  // exact keys the selection uses; catalog/saved rows derive stable keys.
  const rows: OutcomeRow[] = [
    ...curriculumOutcomes.map((o) => ({
      key: `cur:${o.id}`,
      text_vi: o.text_vi,
      code: o.code,
      source: "curriculum" as const,
      refId: o.id,
      savable: false,
    })),
    ...savedOutcomes.map((o) => ({
      key: `saved:${o.id}`,
      text_vi: o.text_vi,
      code: o.code,
      source: o.source,
      refId: o.id,
      savable: false,
    })),
    ...draftOutcomes.map((d) => ({
      key: d.key,
      text_vi: d.text_vi,
      code: d.code,
      source: d.source,
      refId: d.refId,
      sourceRefs: d.sourceRefs,
      savable: true,
    })),
  ];

  const selectedCount = form.selectedOutcomes.length;
  const canSuggest = Boolean(form.textbookScope) && (form.title.trim().length > 0 || form.freeTopicText.trim().length > 0);

  function handleAddManual() {
    if (!manualText.trim()) return;
    onAddManualOutcome(manualText);
    setManualText("");
  }

  return (
    <section className={CARD_CLASS}>
      <h2 className={CARD_TITLE_CLASS}>
        <span className={ICON_BADGE_CLASS}>
          <BookOpen className="h-5 w-5" aria-hidden="true" />
        </span>
        Nguồn tham chiếu
      </h2>

      <p className="mt-2 text-sm text-ink-500">
        {form.freeformMode
          ? "Mô tả bài dạy rồi tự nhập yêu cầu cần đạt (không bắt buộc). Nêu càng rõ thì AI soạn càng sát ý bạn."
          : "Mô tả bài dạy, rồi chọn yêu cầu cần đạt: có sẵn theo chương trình, hoặc để AI đề xuất, hoặc tự nhập. Chọn yêu cầu cần đạt giúp AI soạn bám đúng chương trình."}
      </p>

      <div className="mt-5 flex flex-col gap-6">
        <label className={LABEL_CLASS}>
          Nội dung bài dạy
          <textarea
            value={form.freeTopicText}
            onChange={(event) => onChangeField("freeTopicText", event.target.value)}
            placeholder="Mô tả ngắn gọn nội dung, trọng tâm bài dạy..."
            rows={3}
            className={TEXTAREA_CLASS}
          />
        </label>

        {/* ---- Exact lesson and edition from the server-filtered SGK catalog ---- */}
        {/* Hidden in freeform mode: a freeform lesson must never carry an SGK scope. */}
        {form.freeformMode ? (
          <div className="rounded-xl border border-canvas-300 bg-canvas-100/60 p-4 text-xs text-ink-600">
            Chế độ tự do: AI soạn theo tên bài và mô tả bạn đã nhập, không dùng nguồn SGK. Bạn có thể thêm yêu cầu cần đạt bên dưới (không bắt buộc).
          </div>
        ) : (
        <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-4">
          <div className="flex items-start gap-2">
            <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-ink-900">SGK bám sát khi AI soạn <span className="text-[#de4c4c]">*</span></h3>
              <p className="mt-1 text-xs text-ink-600">
                Tìm và chọn đúng bài, đúng sách và đúng khoảng trang trong kho SGK.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-ink-700">
              Bộ SGK / phiên bản
              <select
                value={selectedTextbookEditionId}
                onChange={(event) => onSelectTextbookEdition(event.target.value)}
                disabled={textbookLoading && textbookEditions.length === 0}
                className="mt-1 block h-10 w-full rounded-lg border border-canvas-300 bg-canvas-0 px-3 text-sm text-ink-900 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Chọn bộ SGK</option>
                {textbookEditions.map((edition) => (
                  <option key={edition.id} value={edition.id}>{edition.textbookTitle}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-ink-700">
              Bài trong SGK
              <select
                value={selectedTextbookLessonId}
                onChange={(event) => onSelectTextbookLesson(event.target.value)}
                disabled={!selectedTextbookEditionId || textbookLoading}
                className="mt-1 block h-10 w-full rounded-lg border border-canvas-300 bg-canvas-0 px-3 text-sm text-ink-900 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="">Chọn bài SGK</option>
                {textbookLessons.map((lesson) => (
                  <option key={lesson.id} value={lesson.id}>
                    {textbookLessonOptionLabel(lesson)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {textbookLoading ? <p className="mt-2 text-xs text-ink-500">Đang tải mục lục SGK...</p> : null}
          {textbookError ? <p className="mt-2 text-xs text-[#de4c4c]" role="alert">{textbookError}</p> : null}
          {selectedTextbookEditionId && !textbookLoading && textbookLessons.length === 0 ? (
            <p className="mt-2 text-xs text-[#8a5a12]">SGK này chưa có dữ liệu mục lục bài học.</p>
          ) : null}
          {form.textbookScope ? (
            <div className="mt-2 rounded-lg border border-brand-100 bg-canvas-0 px-3 py-2 text-xs text-brand-700">
              <p className="font-medium">Đã chọn: {form.textbookScope.textbookLabel ?? "SGK"} · {form.textbookScope.lessonTitle ?? "Bài SGK"}</p>
              <p className="mt-0.5 text-ink-600">Tên bài dạy đã được đồng bộ theo bài SGK này để AI không dùng nhầm nguồn.</p>
            </div>
          ) : null}
        </div>
        )}

        {/* ---- Yêu cầu cần đạt: unified checklist ---- */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink-900">Yêu cầu cần đạt</h3>
            {selectedCount > 0 ? (
              <span className="rounded-full border border-brand-100 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                Đã chọn {selectedCount}
              </span>
            ) : null}
          </div>

          {curriculumLoading ? <p className="text-sm text-ink-500">Đang tải yêu cầu cần đạt...</p> : null}
          {curriculumError ? (
            <p
              className="mb-2 rounded-lg border border-[#f4d7a6] bg-[#fdf3e0] px-3 py-2 text-sm text-[#8a5a12]"
              role="alert"
            >
              {curriculumError}
            </p>
          ) : null}

          {rows.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {rows.map((row) => {
                const checked = selectedKeys.has(row.key);
                const showSave = row.savable && checked && row.refId === null;
                return (
                  <li key={row.key}>
                    <div
                      className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition ${
                        checked ? "border-brand-200 bg-brand-50" : "border-canvas-300 bg-canvas-50 hover:bg-canvas-100"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onToggleOutcome({
                            key: row.key,
                            text_vi: row.text_vi,
                            code: row.code,
                            source: row.source,
                            refId: row.refId,
                            sourceRefs: row.sourceRefs,
                          })
                        }
                        aria-pressed={checked}
                        className="flex flex-1 items-start gap-3 text-left"
                      >
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                            checked ? "border-brand-500 bg-brand-500 text-white" : "border-ink-300 bg-canvas-50 text-transparent"
                          }`}
                          aria-hidden="true"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-ink-700">
                          {row.code ? <span className="font-medium text-ink-900">{row.code}. </span> : null}
                          {row.text_vi}
                          <SourceBadge source={row.source} />
                          {row.sourceRefs?.length ? <span className="ml-1 text-[11px] font-medium text-brand-700">SGK: {row.sourceRefs.join(", ")}</span> : null}
                        </span>
                      </button>
                      {showSave ? (
                        <button
                          type="button"
                          onClick={() => onSaveOutcomeForReuse(row.key)}
                          className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-canvas-300 bg-canvas-0 px-2 py-1 text-[11px] font-semibold text-ink-700 transition hover:bg-canvas-100"
                          title="Lưu để dùng lại cho các giáo án sau"
                        >
                          <Bookmark className="h-3 w-3" aria-hidden="true" />
                          Lưu dùng lại
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : !curriculumLoading ? (
            <p className="text-sm text-ink-500">
              Chưa có yêu cầu cần đạt cho lớp/môn này. Hãy để AI đề xuất hoặc tự nhập bên dưới.
            </p>
          ) : null}

          {/* actions */}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onSuggestOutcomes}
              disabled={aiLoading || !canSuggest}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#7c53e6] px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-[#6a44cf] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {aiLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {aiLoading ? "Đang đề xuất (tối đa 75 giây)..." : "Nhờ AI đề xuất"}
            </button>
          </div>

          {!canSuggest ? (
            <p className="mt-1.5 text-[11px] text-ink-400">
              {form.freeformMode
                ? "Chế độ Tự soạn theo mô tả chưa dùng được AI đề xuất — bạn hãy tự nhập yêu cầu cần đạt ở ô bên dưới."
                : !form.textbookScope
                  ? "Chọn bộ SGK và bài SGK trước khi AI đề xuất."
                  : "Nhập tên bài dạy hoặc mô tả nội dung để AI đề xuất."}
            </p>
          ) : null}
          {outcomeError ? (
            <p className="mt-2 text-sm text-[#de4c4c]" role="alert">
              {outcomeError}
            </p>
          ) : null}

          {/* manual add */}
          <div className="mt-3 flex items-start gap-2">
            <input
              type="text"
              value={manualText}
              onChange={(event) => setManualText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddManual();
                }
              }}
              maxLength={1000}
              placeholder="Tự nhập một yêu cầu cần đạt..."
              className="h-10 min-w-0 flex-1 rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100"
            />
            <button
              type="button"
              onClick={handleAddManual}
              disabled={!manualText.trim()}
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border border-canvas-300 bg-canvas-0 px-3 text-[13px] font-semibold text-ink-700 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Thêm
            </button>
          </div>

          <p className="mt-3 flex items-start gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-[12px] text-ink-700">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" aria-hidden="true" />
            <span>
              Yêu cầu cần đạt do AI đề xuất là bản nháp — hãy kiểm tra và chỉnh trước khi dùng. Bấm{" "}
              <span className="font-medium">Lưu dùng lại</span> để tái sử dụng cho các giáo án sau.
            </span>
          </p>
        </div>

      </div>
    </section>
  );
}
