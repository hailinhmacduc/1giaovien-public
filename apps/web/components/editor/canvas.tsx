"use client";

import type { LessonPlanV1 } from "@soanday/ai-contracts";
import type { BlockPath } from "../../hooks/use-lesson-autosave.js";
import { ActivityBlock } from "./activity-block.js";
import { BlockToolbar } from "./block-toolbar.js";
import { FormulaTextarea } from "../math/formula-textarea.js";

const TEXTAREA_CLASSNAME =
  "min-h-[3.5rem] w-full resize-y rounded-md border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-200";
const LABEL_CLASSNAME = "flex flex-col gap-1 text-xs font-medium text-ink-700";
const CARD_CLASSNAME = "scroll-mt-24 rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm";

function linesToArray(value: string): string[] {
  return value.split("\n");
}
function arrayToLines(value: readonly string[]): string {
  return value.join("\n");
}

/** Block card header: a roman-numeral section title + the placeholder toolbar. */
function BlockHeader({ title }: { title: string }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <h2 className="text-base font-semibold text-ink-900">{title}</h2>
      <BlockToolbar className="shrink-0" />
    </div>
  );
}

/**
 * Center column: the lesson content itself — objectives ("I. Yêu cầu cần
 * đạt"), preparation ("II. Đồ dùng dạy học"), the activity timeline ("Tiến
 * trình bài dạy"), and the lesson-level assessment plan
 * (`assessment.duringLesson`/`assessment.afterLesson` — distinct from each
 * activity's own `assessment.method`/`.evidence`, edited in
 * `activity-block.tsx`), each an editable block card.
 */
export function Canvas({
  content,
  onFieldChange,
  activeActivityIndex,
}: {
  content: LessonPlanV1;
  onFieldChange: (path: BlockPath, value: unknown) => void;
  activeActivityIndex: number | null;
}) {
  return (
    <div className="flex flex-col gap-6">
      <section id="block-objectives" className={CARD_CLASSNAME}>
        <BlockHeader title="I. Yêu cầu cần đạt" />
        <ul className="flex flex-col gap-2">
          {content.objectives.map((objective, index) => (
            <li key={objective.id}>
              <FormulaTextarea
                label={`Yêu cầu cần đạt ${index + 1}`}
                wrapperClassName={LABEL_CLASSNAME}
                value={objective.text}
                onValueChange={(value) => onFieldChange(["objectives", index, "text"], value)}
                className={TEXTAREA_CLASSNAME}
              />
            </li>
          ))}
        </ul>
      </section>

      <section id="block-preparation" className={CARD_CLASSNAME}>
        <BlockHeader title="II. Đồ dùng dạy học" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormulaTextarea
            label={"Giáo viên chuẩn bị"}
            wrapperClassName={LABEL_CLASSNAME}
            value={arrayToLines(content.preparation.teacher)}
            onValueChange={(value) => onFieldChange(["preparation", "teacher"], linesToArray(value))}
            className={TEXTAREA_CLASSNAME}
          />
          <FormulaTextarea
            label={"Học sinh chuẩn bị"}
            wrapperClassName={LABEL_CLASSNAME}
            value={arrayToLines(content.preparation.students)}
            onValueChange={(value) => onFieldChange(["preparation", "students"], linesToArray(value))}
            className={TEXTAREA_CLASSNAME}
          />
        </div>
      </section>

      <section id="block-activities-heading" className="scroll-mt-24 flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-ink-900">Tiến trình bài dạy</h2>
        {content.activities.map((activity, index) => (
          <ActivityBlock
            key={activity.id}
            activity={activity}
            index={index}
            onFieldChange={onFieldChange}
            isSelected={activeActivityIndex === index}
          />
        ))}
      </section>

      <section id="block-assessment" className={CARD_CLASSNAME}>
        <BlockHeader title="Đánh giá" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormulaTextarea
            label={"Đánh giá thường xuyên / trong giờ"}
            wrapperClassName={LABEL_CLASSNAME}
            value={arrayToLines(content.assessment.duringLesson)}
            onValueChange={(value) => onFieldChange(["assessment", "duringLesson"], linesToArray(value))}
            className={TEXTAREA_CLASSNAME}
          />
          <FormulaTextarea
            label={"Đánh giá sau bài / định kỳ"}
            wrapperClassName={LABEL_CLASSNAME}
            value={arrayToLines(content.assessment.afterLesson)}
            onValueChange={(value) => onFieldChange(["assessment", "afterLesson"], linesToArray(value))}
            className={TEXTAREA_CLASSNAME}
          />
        </div>
      </section>
    </div>
  );
}
