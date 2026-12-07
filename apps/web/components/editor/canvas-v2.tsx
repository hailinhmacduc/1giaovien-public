"use client";

import React from "react";
import type { LessonPlanV2 } from "@soanday/ai-contracts";
import type { BlockPath } from "../../hooks/use-lesson-autosave.js";
import { activityBlockId } from "../../lib/editor/block-id.js";
import { FormulaTextarea } from "../math/formula-textarea.js";

export interface CanvasV2Props {
  content: LessonPlanV2;
  onFieldChange: (path: BlockPath, value: unknown) => void;
  activeActivityIndex: number | null;
}

const TEXTAREA_CLASSNAME =
  "min-h-[3.5rem] w-full resize-y rounded-md border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-200";
const INPUT_CLASSNAME =
  "w-full rounded-md border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-200";
const LABEL_CLASSNAME = "flex flex-col gap-1 text-xs font-medium text-ink-700";
const CARD_CLASSNAME = "scroll-mt-24 rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-sm";

const lines = (value: string): string[] => value.split("\n");
const text = (value: readonly string[]): string => value.join("\n");

function SectionHeader({ title }: { title: string }) {
  return <h2 className="mb-4 text-base font-semibold text-ink-900">{title}</h2>;
}

function LinesField({ label, value, onChange }: { label: string; value: readonly string[]; onChange: (value: string[]) => void }) {
  return (
    <FormulaTextarea label={label} wrapperClassName={LABEL_CLASSNAME} value={text(value)} onValueChange={(next) => onChange(lines(next))} className={TEXTAREA_CLASSNAME} />
  );
}

function NamedItemsFields({
  label,
  items,
  path,
  onFieldChange,
}: {
  label: string;
  items: readonly { name: string; text: string }[];
  path: BlockPath;
  onFieldChange: CanvasV2Props["onFieldChange"];
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-semibold text-ink-700">{label}</legend>
      {items.map((item, index) => (
        <div key={`${item.name}-${index}`} className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <label className={LABEL_CLASSNAME}>
            {`${label} ${index + 1} — tên`}
            <input value={item.name} onChange={(event) => onFieldChange([...path, index, "name"], event.target.value)} className={INPUT_CLASSNAME} />
          </label>
          <FormulaTextarea
            label={`${label} ${index + 1} — mô tả`}
            wrapperClassName={LABEL_CLASSNAME}
            value={item.text}
            onValueChange={(next) => onFieldChange([...path, index, "text"], next)}
            className={TEXTAREA_CLASSNAME}
          />
        </div>
      ))}
    </fieldset>
  );
}

function phaseLabel(phase: LessonPlanV2["activities"][number]["phase"]): string {
  switch (phase) {
    case "khoi_dong": return "Khởi động";
    case "hinh_thanh": return "Hình thành kiến thức";
    case "luyen_tap": return "Luyện tập";
    case "van_dung": return "Vận dụng";
  }
}

export function CanvasV2({ content, onFieldChange, activeActivityIndex }: CanvasV2Props) {
  return (
    <div className="flex flex-col gap-6">
      <section id="block-objectives" className={CARD_CLASSNAME}>
        <SectionHeader title="I. MỤC TIÊU" />
        <div className="flex flex-col gap-5">
          {content.objectives.knowledge.map((item, index) => (
            <FormulaTextarea
              key={index}
              label={`Kiến thức ${index + 1}`}
              wrapperClassName={LABEL_CLASSNAME}
              value={item}
              onValueChange={(next) => onFieldChange(["objectives", "knowledge", index], next)}
              className={TEXTAREA_CLASSNAME}
            />
          ))}
          <NamedItemsFields label="Năng lực chung" items={content.objectives.competencies.general} path={["objectives", "competencies", "general"]} onFieldChange={onFieldChange} />
          <NamedItemsFields label="Năng lực đặc thù" items={content.objectives.competencies.specific} path={["objectives", "competencies", "specific"]} onFieldChange={onFieldChange} />
          <NamedItemsFields label="Phẩm chất" items={content.objectives.qualities} path={["objectives", "qualities"]} onFieldChange={onFieldChange} />
        </div>
      </section>

      <section id="block-preparation" className={CARD_CLASSNAME}>
        <SectionHeader title="II. THIẾT BỊ DẠY HỌC VÀ HỌC LIỆU" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <LinesField label="Giáo viên" value={content.materials.teacher} onChange={(value) => onFieldChange(["materials", "teacher"], value)} />
          <LinesField label="Học sinh" value={content.materials.students} onChange={(value) => onFieldChange(["materials", "students"], value)} />
        </div>
      </section>

      <section id="block-activities-heading" className="scroll-mt-24 flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-ink-900">III. TIẾN TRÌNH DẠY HỌC</h2>
        {content.activities.map((activity, index) => (
          <section key={activity.id} id={activityBlockId(index)} className={`${CARD_CLASSNAME} ${activeActivityIndex === index ? "border-brand-400 ring-1 ring-brand-300" : ""}`}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <label className={`${LABEL_CLASSNAME} min-w-0 flex-1`}>
                {`Hoạt động ${index + 1}`}
                <input value={activity.title} onChange={(event) => onFieldChange(["activities", index, "title"], event.target.value)} className={INPUT_CLASSNAME} />
              </label>
              <p className="pt-5 text-xs text-ink-500">{phaseLabel(activity.phase)} · {activity.durationMinutes} phút</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <LinesField label="Mục tiêu" value={activity.objective} onChange={(value) => onFieldChange(["activities", index, "objective"], value)} />
              <LinesField label="Nội dung" value={activity.content} onChange={(value) => onFieldChange(["activities", index, "content"], value)} />
              <LinesField label="Sản phẩm" value={activity.product} onChange={(value) => onFieldChange(["activities", index, "product"], value)} />
            </div>
            <fieldset className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold text-ink-700">Tổ chức thực hiện</legend>
              <LinesField label="Chuyển giao nhiệm vụ" value={activity.organization.transfer} onChange={(value) => onFieldChange(["activities", index, "organization", "transfer"], value)} />
              <LinesField label="Thực hiện nhiệm vụ" value={activity.organization.perform} onChange={(value) => onFieldChange(["activities", index, "organization", "perform"], value)} />
              <LinesField label="Báo cáo, thảo luận" value={activity.organization.report} onChange={(value) => onFieldChange(["activities", index, "organization", "report"], value)} />
              <LinesField label="Kết luận, nhận định" value={activity.organization.conclude} onChange={(value) => onFieldChange(["activities", index, "organization", "conclude"], value)} />
            </fieldset>
            <p className="mt-4 text-xs text-ink-500">Nguồn: {activity.sourceRefs.join(", ") || "Không có"}</p>
          </section>
        ))}
      </section>

      <section className={CARD_CLASSNAME}>
        <SectionHeader title="Lưu ý khi sử dụng" />
        <LinesField label="Lưu ý" value={content.assumptions} onChange={(value) => onFieldChange(["assumptions"], value)} />
      </section>
    </div>
  );
}
