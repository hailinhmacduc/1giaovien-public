"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { normalizeEducationLevel } from "@soanday/domain/src/homeroom/gradebook-policy.js";
import { filterSubjectsByLevel } from "@soanday/domain/src/homeroom/subject-catalog.js";
import { CheckCircle2, FileText } from "../ui/icons.js";
import { AdvancedSettings } from "./advanced-settings.js";
import { CARD_CLASS, CARD_TITLE_CLASS, FIELD_CLASS, ICON_BADGE_CLASS, LABEL_CLASS, TEXTAREA_CLASS } from "./field-styles.js";
import {
  ADDITIONAL_REQUIREMENTS_MAX,
  DESCRIPTION_MAX,
  CLASS_LEVEL_OPTIONS,
  DURATION_MINUTES_OPTIONS,
  type EducationLevelOption,
  type GradeOption,
  type SubjectOption,
  type TextbookEditionOption,
  type TextbookLessonOption,
  type WizardFormState,
} from "./types.js";
import { filterTextbookLessonSuggestions } from "./textbook-lesson-search.js";

/**
 * Step 1 — thông tin bài dạy. Renders the left-column form cards (bài dạy info +
 * advanced settings). Field names/state/handlers are unchanged; step navigation
 * lives in the summary rail, so this component no longer renders a Next button.
 */
export function StepInfo({
  form,
  educationLevels,
  grades,
  subjects,
  textbookEditions,
  textbookLessons,
  textbookLoading,
  onChangeEducationLevel,
  onChangeGrade,
  onChangeSubject,
  onChangeField,
  onChangeTitle,
  onToggleFreeform,
  onSelectTextbookLesson,
}: {
  form: WizardFormState;
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
  textbookEditions: TextbookEditionOption[];
  textbookLessons: TextbookLessonOption[];
  textbookLoading: boolean;
  onChangeEducationLevel: (value: string) => void;
  onChangeGrade: (value: string) => void;
  onChangeSubject: (value: string) => void;
  onChangeField: <K extends keyof WizardFormState>(key: K, value: WizardFormState[K]) => void;
  onChangeTitle: (value: string) => void;
  onToggleFreeform: (next: boolean) => void;
  onSelectTextbookLesson: (lesson: TextbookLessonOption) => void;
}) {
  const suggestionListId = useId();
  const titleInputId = useId();
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(0);
  const optionRefs = useRef(new Map<string, HTMLButtonElement>());
  // Cascade: cấp học → lớp → môn. No level chosen yet ⇒ no grades/subjects
  // offered, so the teacher must pick the level first.
  const availableGrades = useMemo(
    () =>
      form.educationLevelCode
        ? grades.filter((grade) => grade.education_level_code === form.educationLevelCode)
        : [],
    [grades, form.educationLevelCode],
  );
  // Only the subjects taught at the chosen level (MOET 2018 catalog), matching
  // the "điểm số" (Sổ chủ nhiệm) behavior. No level ⇒ empty until one is picked.
  const availableSubjects = useMemo(
    () =>
      form.educationLevelCode
        ? filterSubjectsByLevel(subjects, normalizeEducationLevel(form.educationLevelCode))
        : [],
    [subjects, form.educationLevelCode],
  );
  const titleSuggestions = useMemo(
    () => filterTextbookLessonSuggestions(form.title, textbookLessons),
    [form.title, textbookLessons],
  );
  const editionById = useMemo(
    () => new Map(textbookEditions.map((edition) => [edition.id, edition])),
    [textbookEditions],
  );
  const safeActiveSuggestionIndex = titleSuggestions.length > 0
    ? Math.min(activeSuggestionIndex, titleSuggestions.length - 1)
    : 0;
  const activeSuggestion = titleSuggestions[safeActiveSuggestionIndex];
  const activeSuggestionId = activeSuggestion?.id ?? null;

  useEffect(() => {
    if (!suggestionsOpen || activeSuggestionId === null) return;
    optionRefs.current.get(activeSuggestionId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeSuggestionId, suggestionsOpen]);

  function chooseSuggestion(lesson: TextbookLessonOption) {
    onSelectTextbookLesson(lesson);
    setSuggestionsOpen(false);
    setActiveSuggestionIndex(0);
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestionsOpen || titleSuggestions.length === 0) {
      if (event.key === "ArrowDown" && titleSuggestions.length > 0) setSuggestionsOpen(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveSuggestionIndex((current) => (Math.min(current, titleSuggestions.length - 1) + 1) % titleSuggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSuggestionIndex((current) => (Math.min(current, titleSuggestions.length - 1) - 1 + titleSuggestions.length) % titleSuggestions.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeSuggestion) chooseSuggestion(activeSuggestion);
    } else if (event.key === "Escape") {
      setSuggestionsOpen(false);
    }
  }

  return (
    <>
      <section className={CARD_CLASS}>
        <h2 className={CARD_TITLE_CLASS}>
          <span className={ICON_BADGE_CLASS}>
            <FileText className="h-5 w-5" aria-hidden="true" />
          </span>
          Thông tin bài dạy
        </h2>

        <div className="mt-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className={LABEL_CLASS}>
              Cấp học
              <select
                value={form.educationLevelCode}
                onChange={(event) => onChangeEducationLevel(event.target.value)}
                className={FIELD_CLASS}
              >
                <option value="">Chọn cấp học</option>
                {educationLevels.map((level) => (
                  <option key={level.code} value={level.code}>
                    {level.name_vi}
                  </option>
                ))}
              </select>
            </label>

            <label className={LABEL_CLASS}>
              Lớp
              <select
                value={form.gradeId}
                onChange={(event) => onChangeGrade(event.target.value)}
                disabled={!form.educationLevelCode}
                className={`${FIELD_CLASS} disabled:cursor-not-allowed disabled:opacity-60`}
              >
                <option value="">{form.educationLevelCode ? "Chọn lớp" : "Chọn cấp học trước"}</option>
                {availableGrades.map((grade) => (
                  <option key={grade.id} value={grade.id}>
                    {grade.name_vi}
                  </option>
                ))}
              </select>
            </label>

            <label className={LABEL_CLASS}>
              Môn học
              <select
                value={form.subjectId}
                onChange={(event) => onChangeSubject(event.target.value)}
                disabled={!form.educationLevelCode}
                className={`${FIELD_CLASS} disabled:cursor-not-allowed disabled:opacity-60`}
              >
                <option value="">{form.educationLevelCode ? "Chọn môn học" : "Chọn cấp học trước"}</option>
                {availableSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name_vi}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className={`${LABEL_CLASS} relative min-w-0 sm:col-span-2`}>
              <label htmlFor={titleInputId}>Tên bài dạy</label>
              <input
                id={titleInputId}
                type="text"
                value={form.title}
                onChange={(event) => {
                  onChangeTitle(event.target.value);
                  setSuggestionsOpen(true);
                  setActiveSuggestionIndex(0);
                }}
                onFocus={() => setSuggestionsOpen(true)}
                onBlur={() => setSuggestionsOpen(false)}
                onKeyDown={handleTitleKeyDown}
                placeholder={form.freeformMode ? "Nhập tên bài tùy chỉnh..." : "Nhập để tìm tên bài trong SGK..."}
                className={FIELD_CLASS}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={suggestionsOpen && titleSuggestions.length > 0}
                aria-controls={suggestionListId}
                aria-activedescendant={suggestionsOpen && activeSuggestion
                  ? `${suggestionListId}-${activeSuggestion.id}`
                  : undefined}
                autoComplete="off"
              />
              {!form.freeformMode && suggestionsOpen && titleSuggestions.length > 0 ? (
                <ul
                  id={suggestionListId}
                  role="listbox"
                  className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 w-full max-w-full overflow-y-auto overflow-x-hidden rounded-xl border border-canvas-300 bg-canvas-50 p-1 shadow-xl"
                >
                  {titleSuggestions.map((lesson, index) => {
                    const edition = editionById.get(lesson.edition_id);
                    return (
                      <li key={lesson.id} role="presentation">
                        <button
                          ref={(node) => {
                            if (node) optionRefs.current.set(lesson.id, node);
                            else optionRefs.current.delete(lesson.id);
                          }}
                          id={`${suggestionListId}-${lesson.id}`}
                          type="button"
                          role="option"
                          aria-selected={index === safeActiveSuggestionIndex}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => chooseSuggestion(lesson)}
                          className={`block min-h-11 w-full overflow-hidden rounded-lg px-3 py-2 text-left ${
                            index === safeActiveSuggestionIndex ? "bg-brand-50" : "hover:bg-canvas-100"
                          }`}
                        >
                          <span className="block truncate text-sm font-medium text-ink-900">{lesson.lesson_title}</span>
                          <span className="mt-0.5 block truncate text-xs text-ink-500">
                            {/* Show only the book/edition name + page range — never the
                                Drive source id (teachers shouldn't see where it's stored). */}
                            {edition ? edition.textbookTitle : "SGK"}
                            {` · tr. ${lesson.page_start}–${lesson.page_end}`}
                            {lesson.grounding_ready === false ? " · Chưa sẵn sàng AI" : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {form.gradeId && form.subjectId && textbookLoading ? (
                <span className="text-xs font-normal text-ink-500">Đang tải mục lục SGK...</span>
              ) : null}
              {!form.freeformMode && suggestionsOpen && form.title.trim().length >= 2 && !textbookLoading && titleSuggestions.length === 0 ? (
                <span className="text-xs font-normal text-ink-500">
                  Không tìm thấy tên bài trong SGK. Nếu giáo án không có sẵn, hãy bật “Tự soạn theo tên & mô tả” bên dưới.
                </span>
              ) : null}
              {/* Confirmation that a specific SGK lesson is now selected (textbookScope is
                  set only when a suggestion is picked and the title still matches it). */}
              {!form.freeformMode && form.textbookScope ? (
                <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Đã chọn bài trong SGK{form.textbookScope.pageStart ? ` · tr. ${form.textbookScope.pageStart}–${form.textbookScope.pageEnd}` : ""}
                </span>
              ) : null}
            </div>

            <label className={LABEL_CLASS}>
              Thời lượng
              <select
                value={form.durationMinutes}
                onChange={(event) => onChangeField("durationMinutes", Number(event.target.value))}
                className={FIELD_CLASS}
              >
                {DURATION_MINUTES_OPTIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} phút
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Two equal ways to author, not a checkbox buried under the form.
              Freeform used to be an opt-in at the bottom of the step while the
              "Tiếp tục" button stayed disabled until an SGK bài was picked, so a
              teacher whose bài is not in the catalogue simply got stuck. */}
          <div className="flex flex-col gap-2 rounded-xl border border-canvas-300 bg-canvas-100/60 p-3">
            <span className="text-xs font-medium text-ink-500">Cách soạn</span>
            <div
              role="radiogroup"
              aria-label="Cách soạn giáo án"
              className="inline-flex w-full rounded-lg border border-canvas-300 bg-canvas-100 p-1"
            >
              {[
                { freeform: false, label: "Bám sát SGK", hint: "Chọn đúng bài trong sách giáo khoa" },
                { freeform: true, label: "Tự soạn theo mô tả", hint: "Bài không có trong SGK" },
              ].map((option) => {
                const active = form.freeformMode === option.freeform;
                return (
                  <button
                    key={option.label}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={option.hint}
                    onClick={() => onToggleFreeform(option.freeform)}
                    className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100 ${
                      active ? "bg-canvas-50 text-brand-600 shadow-sm" : "text-ink-700 hover:text-ink-900"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <span className="text-xs font-normal text-ink-500">
              {form.freeformMode
                ? "AI soạn theo tên bài và mô tả bạn nhập, không trích dẫn SGK."
                : "AI bám nội dung bài trong bộ SGK bạn chọn ở ô Tên bài dạy."}
            </span>
            {form.freeformMode ? (
              <label className={LABEL_CLASS}>
                Mô tả giáo án
                <textarea
                  value={form.description}
                  onChange={(event) => onChangeField("description", event.target.value)}
                  placeholder="Mô tả nội dung, mục tiêu và phạm vi bài dạy để AI soạn giáo án theo ý bạn..."
                  rows={4}
                  maxLength={DESCRIPTION_MAX}
                  className={TEXTAREA_CLASS}
                />
                <span className="self-end text-xs text-ink-500">
                  {form.description.length}/{DESCRIPTION_MAX}
                </span>
              </label>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-ink-500">Mức độ lớp học</span>
            <div className="inline-flex w-full max-w-md rounded-lg border border-canvas-300 bg-canvas-100 p-1">
              {CLASS_LEVEL_OPTIONS.map((option) => {
                const active = form.difficultyLevel === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeField("difficultyLevel", active ? "" : option)}
                    className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-100 ${
                      active ? "bg-canvas-50 text-brand-600 shadow-sm" : "text-ink-700 hover:text-ink-900"
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>

          <label className={LABEL_CLASS}>
            Mục tiêu / yêu cầu thêm
            <textarea
              value={form.additionalRequirements}
              onChange={(event) => onChangeField("additionalRequirements", event.target.value)}
              placeholder="Ví dụ: nhấn mạnh hoạt động nhóm, có ví dụ thực tế, tăng phần luyện tập..."
              rows={3}
              maxLength={ADDITIONAL_REQUIREMENTS_MAX}
              className={TEXTAREA_CLASS}
            />
            <span className="self-end text-xs text-ink-500">
              {form.additionalRequirements.length}/{ADDITIONAL_REQUIREMENTS_MAX}
            </span>
          </label>
        </div>
      </section>

      <AdvancedSettings value={form.advancedSettings} onChange={(value) => onChangeField("advancedSettings", value)} />
    </>
  );
}
