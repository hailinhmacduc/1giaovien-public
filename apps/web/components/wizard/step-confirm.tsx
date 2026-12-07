"use client";

import { CheckCircle2, ListChecks } from "../ui/icons.js";
import { CARD_CLASS, CARD_TITLE_CLASS, ICON_BADGE_CLASS } from "./field-styles.js";
import type { EducationLevelOption, GradeOption, OutcomeSelectionItem, SubjectOption, WizardFormState } from "./types.js";

/**
 * Must mirror what `lesson-plan-v2` actually produces. It used to promise
 * "Đánh giá trong & sau tiết học", which only exists in the v1 schema — every
 * lesson generated since v2 shipped left that tab empty, so the confirm screen
 * was selling a section the output never contains. In v2 the assessment lives
 * inside each activity's "c) Sản phẩm" + "d) Tổ chức thực hiện", which is what
 * Công văn 5512 actually asks for.
 */
const GENERATED_SECTIONS_VI = [
  "Mục tiêu (kiến thức, năng lực, phẩm chất)",
  "Thiết bị dạy học & học liệu",
  "Tiến trình hoạt động theo Công văn 5512",
  "Sản phẩm học tập dự kiến của từng hoạt động",
  "Ví dụ minh hoạ kèm lời giải",
  "Trích dẫn nguồn SGK đã chọn",
];

/**
 * Step 3 — xem lại: tóm tắt metadata + nguồn đã chọn, và các mục sẽ được sinh.
 * The confirm/back actions live in the summary rail; this component is the
 * read-only review surface.
 */
export function StepConfirm({
  form,
  educationLevels,
  grades,
  subjects,
  selectedOutcomes,
}: {
  form: WizardFormState;
  educationLevels: EducationLevelOption[];
  grades: GradeOption[];
  subjects: SubjectOption[];
  selectedOutcomes: OutcomeSelectionItem[];
}) {
  const educationLevelName = educationLevels.find((level) => level.code === form.educationLevelCode)?.name_vi;
  const gradeName = grades.find((grade) => String(grade.id) === form.gradeId)?.name_vi ?? form.gradeId;
  const subjectName = subjects.find((subject) => subject.id === form.subjectId)?.name_vi ?? form.subjectId;

  return (
    <section className={CARD_CLASS}>
      <h2 className={CARD_TITLE_CLASS}>
        <span className={ICON_BADGE_CLASS}>
          <ListChecks className="h-5 w-5" aria-hidden="true" />
        </span>
        Xem lại thông tin
      </h2>

      <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs font-medium text-ink-500">Tên bài dạy</dt>
          <dd className="mt-0.5 font-medium text-ink-900">{form.title || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-ink-500">Cấp / Lớp</dt>
          <dd className="mt-0.5 font-medium text-ink-900">
            {educationLevelName ? `${educationLevelName} · ` : ""}
            {gradeName || "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-ink-500">Môn học</dt>
          <dd className="mt-0.5 font-medium text-ink-900">{subjectName || "—"}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-ink-500">Thời lượng</dt>
          <dd className="mt-0.5 font-medium text-ink-900">{form.durationMinutes} phút</dd>
        </div>
        {form.difficultyLevel ? (
          <div>
            <dt className="text-xs font-medium text-ink-500">Mức độ lớp học</dt>
            <dd className="mt-0.5 font-medium text-ink-900">{form.difficultyLevel}</dd>
          </div>
        ) : null}
        {form.additionalRequirements ? (
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium text-ink-500">Mục tiêu / yêu cầu thêm</dt>
            <dd className="mt-0.5 font-medium text-ink-900">{form.additionalRequirements}</dd>
          </div>
        ) : null}
      </dl>

      <div className="mt-6 border-t border-canvas-300 pt-5">
        <h3 className="mb-2 text-sm font-semibold text-ink-900">Nguồn tham chiếu</h3>
        {form.textbookScope ? (
          <p className="mb-2 text-sm text-ink-700">
            SGK: <span className="font-medium text-ink-900">{form.textbookScope.textbookLabel ?? "SGK đã chọn"}</span>
            {" · "}<span className="font-medium text-ink-900">{form.textbookScope.lessonTitle ?? "Bài đã chọn"}</span>
          </p>
        ) : (
          <p className="mb-2 text-sm text-[#de4c4c]">Chưa chọn SGK và bài SGK để bám sát.</p>
        )}
        <p className="text-sm text-ink-700">
          {form.freeformMode ? "Mô tả giáo án" : "Chủ đề tự do"}:{" "}
          <span className="text-ink-900">
            {(form.freeformMode ? form.description : form.freeTopicText)
              || form.freeTopicText
              || "(chưa mô tả — sẽ dựa vào tên bài dạy)"}
          </span>
        </p>
        {selectedOutcomes.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1.5 text-sm text-ink-700">
            {selectedOutcomes.map((outcome) => (
              <li key={outcome.key} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" aria-hidden="true" />
                <span>
                  {outcome.code ? <span className="font-medium text-ink-900">{outcome.code}. </span> : null}
                  {outcome.text_vi}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="mt-6 border-t border-canvas-300 pt-5">
        <h3 className="mb-2 text-sm font-semibold text-ink-900">1giaovien sẽ soạn các mục</h3>
        <ul className="grid grid-cols-1 gap-1.5 text-sm text-ink-700 sm:grid-cols-2">
          {GENERATED_SECTIONS_VI.map((section) => (
            <li key={section} className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16a668]" aria-hidden="true" />
              {section}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
