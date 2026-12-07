"use client";

import type { LessonPlanV1 } from "@soanday/ai-contracts";
import type { BlockPath } from "../../hooks/use-lesson-autosave.js";
import { activityBlockId } from "../../lib/editor/block-id.js";
import { BlockToolbar } from "./block-toolbar.js";
import { FormulaTextarea } from "../math/formula-textarea.js";

type Activity = LessonPlanV1["activities"][number];

const TEXTAREA_CLASSNAME =
  "min-h-[4.5rem] w-full resize-y rounded-md border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-200";
const TH_CLASSNAME =
  "w-40 border-b border-r border-canvas-200 bg-canvas-100 px-3 py-2.5 text-left align-top text-xs font-semibold text-ink-700";
const TD_CLASSNAME = "border-b border-canvas-200 px-3 py-2.5 align-top";

/** Arrays are edited as one line per item — round-trips through `\n`. */
function linesToArray(value: string): string[] {
  return value.split("\n");
}
function arrayToLines(value: readonly string[]): string {
  return value.join("\n");
}

/**
 * One row of the activity table: a `<th>` row label wired to its `<textarea>`
 * via `aria-labelledby` (so the accessible name is exactly the label text,
 * with no separate hidden label to keep in sync).
 */
function Row({
  rowId,
  label,
  value,
  onChange,
}: {
  rowId: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const labelId = `${rowId}-label`;
  return (
    <tr>
      <th id={labelId} scope="row" className={TH_CLASSNAME}>
        {label}
      </th>
      <td className={TD_CLASSNAME}>
        <FormulaTextarea aria-labelledby={labelId} value={value} onValueChange={onChange} className={TEXTAREA_CLASSNAME} />
      </td>
    </tr>
  );
}

/**
 * The "Đánh giá" row: unlike the other three rows, `assessment` is a
 * `{method, evidence}` pair (both string arrays) rather than a single
 * array — so both AI-generated sub-fields need to be independently
 * editable/autosaved. The row label stays exactly "Đánh giá" (`<th>`, kept
 * for the existing row-label contract); "Phương pháp"/"Minh chứng" are each
 * their own `<label>`-wrapped textarea underneath it.
 */
function AssessmentRow({
  rowId,
  method,
  evidence,
  onChangeMethod,
  onChangeEvidence,
}: {
  rowId: string;
  method: string;
  evidence: string;
  onChangeMethod: (value: string) => void;
  onChangeEvidence: (value: string) => void;
}) {
  const labelId = `${rowId}-label`;
  return (
    <tr>
      <th id={labelId} scope="row" className={TH_CLASSNAME}>
        Đánh giá
      </th>
      <td className={TD_CLASSNAME}>
        <div className="flex flex-col gap-2">
          <FormulaTextarea label="Phương pháp" wrapperClassName="text-xs text-ink-600" value={method} onValueChange={onChangeMethod} className={TEXTAREA_CLASSNAME} />
          <FormulaTextarea label="Minh chứng" wrapperClassName="text-xs text-ink-600" value={evidence} onValueChange={onChangeEvidence} className={TEXTAREA_CLASSNAME} />
        </div>
      </td>
    </tr>
  );
}

/**
 * Center canvas, one activity: a card titled "N. <title> (X phút)" with an
 * editable title, a small (placeholder) block toolbar, and a table with the
 * four rows the quality inspector and downstream tooling key off of — labels
 * must match exactly ("Hoạt động của giáo viên", "Hoạt động của học sinh",
 * "Sản phẩm", "Đánh giá").
 *
 * "Đánh giá" covers the full `{method, evidence}` pair — see `AssessmentRow`
 * — so every AI-generated field on the activity is reachable/editable, not
 * just `method`. The selected activity gets a brand ring + "Đang chỉnh sửa"
 * badge.
 */
export function ActivityBlock({
  activity,
  index,
  onFieldChange,
  isSelected,
}: {
  activity: Activity;
  index: number;
  onFieldChange: (path: BlockPath, value: unknown) => void;
  isSelected: boolean;
}) {
  const blockId = activityBlockId(index);
  const titleLabelId = `${blockId}-title-label`;

  return (
    <section
      id={blockId}
      aria-labelledby={titleLabelId}
      className={`scroll-mt-24 rounded-2xl border bg-canvas-50 p-5 shadow-sm transition-colors ${
        isSelected ? "border-brand-400 ring-2 ring-brand-200" : "border-canvas-300"
      }`}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="shrink-0 text-base font-semibold text-ink-900">{index + 1}.</span>
          <input
            type="text"
            aria-label={`Tên hoạt động ${index + 1}`}
            value={activity.title}
            onChange={(event) => onFieldChange(["activities", index, "title"], event.target.value)}
            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-base font-semibold text-ink-900 outline-none transition hover:bg-canvas-100 focus:border-brand-500 focus:bg-canvas-50 focus-visible:ring-2 focus-visible:ring-brand-200"
          />
          <span className="shrink-0 text-sm text-ink-500">({activity.durationMinutes} phút)</span>
          {isSelected ? (
            <span className="shrink-0 rounded-full bg-[#fdf3e0] px-2 py-0.5 text-xs font-medium text-[#e8a020]">
              Đang chỉnh sửa
            </span>
          ) : null}
          <span id={titleLabelId} className="sr-only">
            Hoạt động {index + 1}: {activity.title}
          </span>
        </div>
        <BlockToolbar className="shrink-0" />
      </div>

      <div className="overflow-hidden rounded-xl border border-canvas-200">
        <table className="w-full table-fixed border-collapse text-sm">
          <tbody>
            <Row
              rowId={`${blockId}-teacher`}
              label="Hoạt động của giáo viên"
              value={arrayToLines(activity.teacherActions)}
              onChange={(value) => onFieldChange(["activities", index, "teacherActions"], linesToArray(value))}
            />
            <Row
              rowId={`${blockId}-student`}
              label="Hoạt động của học sinh"
              value={arrayToLines(activity.studentActions)}
              onChange={(value) => onFieldChange(["activities", index, "studentActions"], linesToArray(value))}
            />
            <Row
              rowId={`${blockId}-product`}
              label="Sản phẩm"
              value={arrayToLines(activity.expectedProducts)}
              onChange={(value) => onFieldChange(["activities", index, "expectedProducts"], linesToArray(value))}
            />
            <AssessmentRow
              rowId={`${blockId}-assessment`}
              method={arrayToLines(activity.assessment.method)}
              evidence={arrayToLines(activity.assessment.evidence)}
              onChangeMethod={(value) => onFieldChange(["activities", index, "assessment", "method"], linesToArray(value))}
              onChangeEvidence={(value) =>
                onFieldChange(["activities", index, "assessment", "evidence"], linesToArray(value))
              }
            />
          </tbody>
        </table>
      </div>
    </section>
  );
}
