"use client";
import React, { useState } from "react";
import type { PlanVisual } from "@soanday/ai-contracts/src/preschool.js";
import { AGE_GROUPS } from "../../lib/preschool/workspace.js";
import { DOMAINS, joinLines, splitLines, type PlanInput, type VisualPlanInput } from "../../lib/preschool/plans.js";
import { DOMAIN_ICONS } from "../../lib/preschool/illustrations.js";
import { ImageIcon, Plus, Trash2 } from "../ui/icons.js";
import { PreschoolIllustration } from "./illustration.js";
import { VisualPicker } from "./visual-picker.js";

type Content = VisualPlanInput["content"];
type Step = Content["steps"][number];
type Material = Content["materials"]["teacher"][number];

function LinesField({ label, value, onChange, rows = 3 }: { label: string; value: readonly string[]; onChange: (next: string[]) => void; rows?: number }) {
  return (
    <label>
      {label}
      <textarea rows={rows} value={joinLines(value)} onChange={(event) => onChange(splitLines(event.target.value))} placeholder="Mỗi dòng một ý" />
    </label>
  );
}

function MaterialsField({ label, value, onChange }: { label: string; value: readonly Material[]; onChange: (next: Material[]) => void }) {
  return (
    <label>
      {label}
      <textarea
        rows={3}
        value={value.map((item) => item.name).join("\n")}
        placeholder="Mỗi dòng một đồ dùng"
        onChange={(event) => onChange(splitLines(event.target.value).map((name, index) => ({
          name,
          illustration: value[index]?.name === name ? value[index]!.illustration : null,
        })))}
      />
    </label>
  );
}

function VisualField({
  testId,
  caption,
  label,
  pickerTitle,
  value,
  defaultQuery,
  domain,
  onChange,
}: {
  testId: string;
  caption: string;
  label: string;
  pickerTitle: string;
  value: PlanVisual;
  defaultQuery: string;
  domain: Content["domain"];
  onChange: (next: PlanVisual) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ps-visual-field" data-testid={testId}>
      <span className="ps-visual-caption">{caption}</span>
      <PreschoolIllustration name={value} fallback={DOMAIN_ICONS[domain]} size="step" />
      <button type="button" className="ps-secondary" aria-label={label} onClick={() => setOpen(true)}>
        <ImageIcon size={16} /> <span>Đổi tranh</span>
      </button>
      {open ? (
        <VisualPicker
          title={pickerTitle}
          current={value}
          defaultQuery={defaultQuery}
          onPick={(next) => {
            onChange(next);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

const DETAIL_FIELDS = [
  ["childContext", "Đặc điểm của trẻ"],
  ["organization", "Hình thức tổ chức"],
  ["safetyAndInclusion", "An toàn và hỗ trợ cá nhân"],
  ["evaluationAndAdjustment", "Đánh giá và điều chỉnh"],
  ["familyConnection", "Phối hợp với gia đình"],
] as const;

export function PlanFormV3({ draft, onChange }: { draft: VisualPlanInput; onChange: (next: VisualPlanInput) => void }) {
  const content = draft.content;
  const set = <K extends keyof Content>(key: K, value: Content[K]) => onChange({ ...draft, content: { ...content, [key]: value } });
  const setStep = (index: number, patch: Partial<Step>) => set("steps", content.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)));
  return (
    <>
      <p className="ps-notice">Giáo viên biên soạn và điều chỉnh theo lớp. Mẫu tham khảo không phải văn bản quy định hay nội dung đã được thẩm định.</p>
      <label>
        Tên kế hoạch
        <input required maxLength={160} value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} placeholder="VD: Bé khám phá thế giới động vật" />
      </label>
      <div className="ps-form-grid">
        <label>
          Độ tuổi
          <select value={draft.ageGroup} onChange={(e) => onChange({ ...draft, ageGroup: e.target.value as PlanInput["ageGroup"] })}>
            {AGE_GROUPS.map((age) => <option key={age.code} value={age.code}>{age.label}</option>)}
          </select>
        </label>
        <label>
          Lĩnh vực phát triển
          <select value={content.domain} onChange={(e) => set("domain", e.target.value as Content["domain"])}>
            {DOMAINS.map((domain) => <option key={domain.value} value={domain.value}>{domain.label}</option>)}
          </select>
        </label>
      </div>
      <div className="ps-form-grid">
        <label>
          Chủ đề
          <input maxLength={120} value={content.theme} onChange={(e) => set("theme", e.target.value)} placeholder="VD: Thế giới động vật" />
        </label>
        <label>
          Thời lượng (phút)
          <input type="number" min={5} max={120} required value={content.durationMinutes} onChange={(e) => set("durationMinutes", Number(e.target.value))} />
        </label>
      </div>
      <div className="ps-form-grid">
        <label>
          {draft.kind === "week" ? "Ngày bắt đầu tuần (tùy chọn)" : "Ngày tổ chức (tùy chọn)"}
          <input type="date" value={draft.scheduledDate ?? ""} onChange={(e) => onChange({ ...draft, scheduledDate: e.target.value || null, scheduledTime: e.target.value ? draft.scheduledTime : null })} />
        </label>
        <label>
          Giờ bắt đầu (tùy chọn)
          <input type="time" disabled={!draft.scheduledDate} value={draft.scheduledTime ?? ""} onChange={(e) => onChange({ ...draft, scheduledTime: e.target.value || null })} />
        </label>
      </div>
      <VisualField
        testId="visual-cover"
        caption="Tranh bìa"
        label="Đổi tranh bìa"
        pickerTitle="Chọn tranh bìa"
        value={content.cover}
        defaultQuery={content.coverPhotoQuery ?? (content.theme || draft.title)}
        domain={content.domain}
        onChange={(next) => set("cover", next)}
      />
      <label>
        Tóm tắt
        <textarea rows={2} maxLength={300} value={content.summary} onChange={(e) => set("summary", e.target.value)} placeholder="1–2 câu giới thiệu hoạt động" />
      </label>
      <fieldset className="ps-v3-form-group">
        <legend>Mục tiêu</legend>
        <div className="ps-form-grid ps-form-grid-3">
          <LinesField label="Kiến thức" value={content.objectives.knowledge} onChange={(v) => set("objectives", { ...content.objectives, knowledge: v })} />
          <LinesField label="Kỹ năng" value={content.objectives.skills} onChange={(v) => set("objectives", { ...content.objectives, skills: v })} />
          <LinesField label="Thái độ" value={content.objectives.attitude} onChange={(v) => set("objectives", { ...content.objectives, attitude: v })} />
        </div>
        <LinesField label="Trẻ sẽ làm được" value={content.expectedOutcomes} onChange={(v) => set("expectedOutcomes", v)} />
      </fieldset>
      <fieldset className="ps-v3-form-group">
        <legend>Chuẩn bị</legend>
        <div className="ps-form-grid">
          <MaterialsField label="Đồ dùng của cô" value={content.materials.teacher} onChange={(v) => set("materials", { ...content.materials, teacher: v })} />
          <MaterialsField label="Đồ dùng của trẻ" value={content.materials.children} onChange={(v) => set("materials", { ...content.materials, children: v })} />
        </div>
      </fieldset>
      <fieldset className="ps-v3-form-group">
        <legend>Tiến trình tổ chức</legend>
        {content.steps.map((step, index) => {
          const n = index + 1;
          return (
            <section className="ps-plan-step" key={index}>
              <VisualField
                testId={`visual-step-${n}`}
                caption="Tranh minh họa"
                label={`Đổi tranh bước ${n}`}
                pickerTitle={`Chọn tranh cho bước ${n}`}
                value={step.illustration}
                defaultQuery={step.photoQuery ?? step.title}
                domain={content.domain}
                onChange={(next) => setStep(index, { illustration: next })}
              />
              <div className="ps-form-grid ps-v3-step-head">
                <label>
                  {`Tên bước ${n}`}
                  <input maxLength={80} value={step.title} onChange={(e) => setStep(index, { title: e.target.value })} />
                </label>
                <label>
                  {`Số phút bước ${n}`}
                  <input type="number" min={1} max={120} value={step.minutes} onChange={(e) => setStep(index, { minutes: Number(e.target.value) })} />
                </label>
              </div>
              <div className="ps-form-grid">
                <LinesField label={`Cô làm gì (bước ${n})`} value={step.teacher} onChange={(v) => setStep(index, { teacher: v })} />
                <LinesField label={`Trẻ làm gì (bước ${n})`} value={step.children} onChange={(v) => setStep(index, { children: v })} />
              </div>
              <label>
                {`Dấu hiệu quan sát (bước ${n})`}
                <input maxLength={200} value={step.observationCue} onChange={(e) => setStep(index, { observationCue: e.target.value })} />
              </label>
              {content.steps.length > 1 ? (
                <button type="button" className="ps-secondary" aria-label={`Xóa bước ${n}`} onClick={() => set("steps", content.steps.filter((_, i) => i !== index))}>
                  <Trash2 size={16} /> <span>Xóa bước</span>
                </button>
              ) : null}
            </section>
          );
        })}
        {content.steps.length < 10 ? (
          <button
            type="button"
            className="ps-secondary"
            aria-label="Thêm bước"
            onClick={() => set("steps", [...content.steps, { title: `Bước ${content.steps.length + 1}`, minutes: 5, teacher: [], children: [], observationCue: "", illustration: null }])}
          >
            <Plus size={16} /> <span>Thêm bước</span>
          </button>
        ) : null}
      </fieldset>
      <fieldset className="ps-v3-form-group">
        <legend>Chi tiết thêm</legend>
        {DETAIL_FIELDS.map(([key, label]) => (
          <label key={key}>
            {label}
            <textarea rows={3} maxLength={1500} value={content.details[key]} onChange={(e) => set("details", { ...content.details, [key]: e.target.value })} />
          </label>
        ))}
      </fieldset>
    </>
  );
}
