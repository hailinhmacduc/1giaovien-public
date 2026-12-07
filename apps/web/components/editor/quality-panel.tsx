"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { FormReview, LessonPlanCustomV1 } from "@soanday/ai-contracts/src/lesson-form.js";
import {
  BUILTIN_RUBRICS,
  indexCustomPlan,
  qualityLevel,
  scoreRubric,
  type CheckResult,
  type GroupResult,
  type LessonRubricV1,
} from "@soanday/domain";
import { Loader2, Sparkles } from "../ui/icons.js";

/**
 * Bảng chất lượng đứng bên phải giáo án — dựng theo mockup đã duyệt.
 *
 * Điểm **máy chấm** tính lại ngay trong trình duyệt sau từng phím gõ: không gọi
 * API, không tốn lượt AI. Phần **góp ý của AI** chỉ có khi giáo viên bấm "AI chấm
 * & góp ý", vì AI chỉ đọc bài khi được bấm; điểm AI không bao giờ tự nhảy theo
 * nội dung mà AI chưa đọc.
 */

export interface RubricOption {
  id: string;
  name: string;
  source: "builtin" | "mine";
  definition: LessonRubricV1;
}

export type ReviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; review: FormReview }
  | { status: "error"; message: string };

const FALLBACK_REF = "builtin:tu-do";

/** Chưa tải được danh sách bộ tiêu chuẩn thì vẫn cho chọn các bộ mẫu có sẵn trong mã. */
function builtinOptions(): RubricOption[] {
  return BUILTIN_RUBRICS.map((builtin) => ({ id: `builtin:${builtin.key}`, name: builtin.name, source: "builtin", definition: builtin.definition }));
}

/** Màu phải là mã hex: `stroke` của SVG không nhận lớp tiện ích của Tailwind. */
function bandColor(percent: number): string {
  if (percent >= 85) return "#0f8a5f";
  if (percent >= 70) return "#2450d6";
  if (percent >= 50) return "#b5740c";
  return "#c02b47";
}

const CIRCUMFERENCE = 2 * Math.PI * 26;

/** Vòng điểm một nhóm: cung đậm là phần máy chấm, cung nhạt là phần AI, cung xám là phần AI chưa chấm. */
function GroupRing({ group, awaitingAi }: { group: GroupResult; awaitingAi: boolean }) {
  const max = group.ruleMax + group.aiMax || 1;
  const earned = group.rulePoints + (awaitingAi ? 0 : group.aiPoints);
  const color = bandColor(Math.round((earned / (awaitingAi ? group.ruleMax || 1 : max)) * 100));
  const ruleArc = (group.rulePoints / max) * CIRCUMFERENCE;
  const aiArc = awaitingAi ? 0 : (group.aiPoints / max) * CIRCUMFERENCE;
  const pendingArc = awaitingAi ? (group.aiMax / max) * CIRCUMFERENCE : 0;
  return (
    <svg width="54" height="54" viewBox="0 0 60 60" aria-hidden="true" className="shrink-0">
      <g transform="rotate(-90 30 30)">
        <circle cx="30" cy="30" r="26" fill="none" stroke="#ece0cd" strokeWidth="6" />
        {pendingArc > 0 ? (
          <circle cx="30" cy="30" r="26" fill="none" stroke="#c5cad4" strokeWidth="6" opacity="0.55"
            strokeDasharray={`${pendingArc.toFixed(1)} ${(CIRCUMFERENCE - pendingArc).toFixed(1)}`} strokeDashoffset={(-ruleArc).toFixed(1)} />
        ) : null}
        <circle cx="30" cy="30" r="26" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${ruleArc.toFixed(1)} ${(CIRCUMFERENCE - ruleArc).toFixed(1)}`} />
        {aiArc > 0 ? (
          <circle cx="30" cy="30" r="26" fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" opacity="0.42"
            strokeDasharray={`${aiArc.toFixed(1)} ${(CIRCUMFERENCE - aiArc).toFixed(1)}`} strokeDashoffset={(-ruleArc).toFixed(1)} />
        ) : null}
      </g>
    </svg>
  );
}

function CheckRow({ check, onFocus }: { check: CheckResult; onFocus: (nodeId: string | null) => void }) {
  const waiting = check.passed === null;
  const mark = waiting ? "•" : check.passed ? "✓" : check.kind === "ai" ? "⚠" : "✗";
  const tone = waiting ? "text-ink-400" : check.passed ? "text-emerald-600" : check.kind === "ai" ? "text-amber-600" : "text-rose-600";
  return (
    <li>
      <button
        type="button"
        onClick={() => onFocus(check.slotId)}
        disabled={!check.slotId}
        className="grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12.5px] transition enabled:hover:bg-canvas-100 disabled:cursor-default"
      >
        <span className={`font-bold leading-5 ${tone}`} aria-hidden="true">{mark}</span>
        <span className="min-w-0 text-ink-700">
          <span className={`mr-1.5 inline-block rounded px-1.5 text-[10px] font-bold leading-4 ${check.kind === "ai" ? "bg-brand-50 text-brand-700" : "bg-emerald-50 text-emerald-700"}`}>
            {check.kind === "ai" ? "AI" : "Tự động"}
          </span>
          {check.label}
          {waiting ? <span className="text-ink-400"> — chờ AI chấm</span> : null}
          {check.how ? <span className="mt-0.5 block text-[11px] leading-4 text-ink-400">{check.how}</span> : null}
        </span>
        <span className="tabular-nums text-[11px] text-ink-400">{check.earned}/{check.points}</span>
      </button>
    </li>
  );
}

const SEVERITY: Record<"error" | "warning" | "tip", { label: string; className: string }> = {
  error: { label: "Cần sửa", className: "bg-rose-50 text-rose-700" },
  warning: { label: "Nên sửa", className: "bg-amber-50 text-amber-800" },
  tip: { label: "Gợi ý", className: "bg-emerald-50 text-emerald-700" },
};

export function QualityPanel({
  content,
  rubrics = [],
  rubricRef = FALLBACK_REF,
  onChangeRubric,
  savingRubric = false,
  review = { status: "idle" },
  onRunReview,
  onFocus,
}: {
  content: LessonPlanCustomV1;
  rubrics?: RubricOption[];
  rubricRef?: string;
  onChangeRubric?: (ref: string) => void;
  savingRubric?: boolean;
  review?: ReviewState;
  onRunReview?: () => void;
  onFocus: (nodeId: string | null) => void;
}) {
  const [tab, setTab] = useState<"checks" | "issues">("checks");
  const options = useMemo(() => (rubrics.length > 0 ? rubrics : builtinOptions()), [rubrics]);
  const active = options.find((option) => option.id === rubricRef) ?? options.find((option) => option.id === FALLBACK_REF) ?? options[0]!;

  // Bấm "AI chấm & góp ý" ở đầu trang thì đưa giáo viên sang đúng tab kết quả.
  useEffect(() => {
    if (review.status === "loading") setTab("issues");
  }, [review.status]);

  const report = useMemo(() => scoreRubric(indexCustomPlan(content), active.definition, null), [content, active]);
  const aiIssues = review.status === "ready" ? review.review.issues.filter((issue) => issue.source === "ai") : [];
  const emptySlots = review.status === "ready" ? review.review.issues.filter((issue) => issue.source === "check") : [];

  // Chưa chấm AI thì chỉ tính phần máy chấm. Gộp luôn phần AI đang bằng 0 vào
  // mẫu số sẽ ra một con số thấp giả, giáo viên tưởng giáo án mình tệ.
  const shown = report.awaitingAi ? report.ruleTotal : report.total;
  const level = qualityLevel(shown);
  const groups = report.groups;

  return (
    <section aria-label="Chất lượng giáo án" className="flex flex-col overflow-hidden rounded-2xl border border-canvas-300 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-canvas-200 p-4">
        <h2 className="text-[11px] font-bold uppercase tracking-[0.09em] text-ink-500">Chất lượng giáo án</h2>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-canvas-200 bg-canvas-100 px-3 py-2">
          <div className="min-w-0">
            <p className="text-[11px] text-ink-500">Chấm theo bộ tiêu chuẩn</p>
            <p className="truncate text-[13px] font-bold text-ink-900">{active.name}</p>
          </div>
          {onChangeRubric ? (
            <label className="flex items-center gap-1.5">
              <span className="sr-only">Đổi bộ tiêu chuẩn</span>
              <select
                value={active.id}
                disabled={savingRubric}
                onChange={(event) => onChangeRubric(event.target.value)}
                className="max-w-[150px] rounded-lg border border-canvas-300 bg-white px-2 py-1 text-xs font-medium text-ink-800 disabled:opacity-60"
              >
                <optgroup label="Bộ mẫu">
                  {options.filter((option) => option.source === "builtin").map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </optgroup>
                {options.some((option) => option.source === "mine") ? (
                  <optgroup label="Bộ của bạn">
                    {options.filter((option) => option.source === "mine").map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                  </optgroup>
                ) : null}
              </select>
            </label>
          ) : null}
        </div>
        <Link href="/lessons/rubrics" className="-mt-1 self-end text-[11px] font-medium text-brand-700 hover:underline">
          Sửa bộ tiêu chuẩn của trường →
        </Link>

        <div className="flex flex-wrap items-center gap-3">
          <p className="leading-none">
            <span className="text-[32px] font-bold tabular-nums" style={{ color: bandColor(shown) }}>{shown}</span>
            <span className="text-sm text-ink-500">/100</span>
          </p>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${report.awaitingAi ? "border-canvas-300 bg-canvas-100 text-ink-500" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
            {report.awaitingAi ? "Chưa xếp mức" : level.label}
          </span>
        </div>
        <p className="text-xs leading-5 text-ink-500">
          {report.awaitingAi
            ? "Mới là điểm phần mềm tự chấm, cập nhật ngay khi bạn gõ. Phần nội dung do AI chấm chưa tính."
            : `Chấm theo ${groups.length} nhóm tiêu chí của bộ “${active.name}”.`}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 border-b border-canvas-200 p-4">
        {groups.map((group, index) => {
          const denominator = report.awaitingAi ? group.ruleMax : group.ruleMax + group.aiMax;
          const earned = group.rulePoints + (report.awaitingAi ? 0 : group.aiPoints);
          const wide = groups.length % 2 === 1 && index === groups.length - 1;
          return (
            <div key={group.id} className={`flex min-w-0 items-center gap-2 rounded-xl border border-canvas-200 bg-canvas-100 px-2.5 py-2 ${wide ? "col-span-2" : ""}`}>
              <GroupRing group={group} awaitingAi={report.awaitingAi} />
              <div className="min-w-0">
                <p className="leading-tight">
                  <span className="text-base font-bold tabular-nums text-ink-900">{earned}</span>
                  <span className="text-[11px] text-ink-500"> /{denominator}</span>
                </p>
                <p className="text-[11px] leading-4 text-ink-600">{group.name}</p>
                <p className="text-[10.5px] tabular-nums text-ink-400">
                  Tự động {group.rulePoints}/{group.ruleMax}
                  {group.aiMax > 0 ? (report.awaitingAi ? " · chờ AI" : ` · AI ${group.aiPoints}/${group.aiMax}`) : ""}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      <div role="tablist" aria-label="Chi tiết chất lượng" className="flex gap-1 border-b border-canvas-200 px-3">
        {([
          { value: "checks", label: "Điểm & checklist" },
          { value: "issues", label: `Góp ý AI${review.status === "ready" ? ` (${aiIssues.length})` : ""}` },
        ] as const).map((option) => (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={tab === option.value}
            onClick={() => setTab(option.value)}
            className={`-mb-px border-b-2 px-2.5 py-2.5 text-[12.5px] font-semibold transition ${tab === option.value ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:text-ink-800"}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="max-h-[62vh] overflow-y-auto p-3">
        {tab === "checks" ? (
          <div className="flex flex-col gap-3">
            <p className="rounded-lg bg-canvas-100 px-2.5 py-2 text-[11.5px] leading-5 text-ink-600">
              <span className="mr-1 inline-block rounded bg-emerald-50 px-1.5 text-[10px] font-bold leading-4 text-emerald-700">Tự động</span>
              phần mềm tự kiểm theo luật của bộ tiêu chuẩn, cập nhật ngay khi bạn gõ, không tốn lượt AI.
              <br />
              <span className="mr-1 inline-block rounded bg-brand-50 px-1.5 text-[10px] font-bold leading-4 text-brand-700">AI</span>
              AI đọc hiểu và chấm khi bạn bấm “AI chấm &amp; góp ý”.
            </p>
            {groups.map((group, index) => (
              <div key={group.id}>
                <p className="mb-1 flex items-baseline justify-between gap-2 px-1.5 text-[12.5px] font-bold text-ink-900">
                  <span>{index + 1}. {group.name}</span>
                  <span className="text-[11px] font-semibold tabular-nums text-ink-500">
                    {group.rulePoints + (report.awaitingAi ? 0 : group.aiPoints)}/{report.awaitingAi ? group.ruleMax : group.ruleMax + group.aiMax}
                  </span>
                </p>
                <ul className="flex flex-col">
                  {group.checks.map((check) => <CheckRow key={check.id} check={check} onFocus={onFocus} />)}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {review.status === "idle" ? (
              <div className="flex flex-col items-start gap-2 px-1 py-2">
                <p className="text-[12.5px] text-ink-600">AI chưa đọc giáo án này. Bấm để AI rà cả bài và chỉ ra chỗ cần sửa (miễn phí, có giới hạn mỗi ngày).</p>
                {onRunReview ? (
                  <button type="button" onClick={onRunReview} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    AI chấm & góp ý
                  </button>
                ) : null}
              </div>
            ) : null}
            {review.status === "loading" ? (
              <p className="flex items-center gap-2 px-1 py-2 text-[12.5px] text-ink-600">
                <Loader2 className="h-4 w-4 animate-spin text-brand-600" aria-hidden="true" />
                AI đang đọc giáo án, thường mất 20–60 giây…
              </p>
            ) : null}
            {review.status === "error" ? (
              <div className="flex flex-col items-start gap-1.5 px-1 py-2">
                <p role="alert" className="text-[12.5px] text-rose-700">{review.message}</p>
                {onRunReview ? <button type="button" onClick={onRunReview} className="text-xs font-semibold text-brand-700 underline underline-offset-2">Thử lại</button> : null}
              </div>
            ) : null}
            {review.status === "ready" ? (
              <>
                {review.review.summary ? (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] leading-5 text-amber-900">
                    <b className="text-ink-900">Nhận xét chung:</b> {review.review.summary}
                  </p>
                ) : null}
                {aiIssues.length === 0 ? <p className="px-1 text-[12.5px] text-ink-600">AI không thấy vấn đề đáng kể.</p> : null}
                {aiIssues.map((issue, index) => (
                  <div key={`issue-${index}`} className="rounded-xl border border-canvas-200 bg-canvas-100 px-3 py-2.5">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[10.5px] font-bold ${SEVERITY[issue.severity].className}`}>{SEVERITY[issue.severity].label}</span>
                    <p className="mt-1.5 text-[12.5px] leading-5 text-ink-900">{issue.message}</p>
                    {issue.suggestion ? <p className="mt-1 text-[12.5px] leading-5 text-ink-700"><b className="font-semibold text-ink-900">Gợi ý:</b> {issue.suggestion}</p> : null}
                    {issue.nodeId ? (
                      <button type="button" onClick={() => onFocus(issue.nodeId)} className="mt-2 rounded-lg border border-canvas-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-ink-800 hover:bg-canvas-100">
                        Nhảy tới ô này
                      </button>
                    ) : null}
                  </div>
                ))}
                {emptySlots.length > 0 ? (
                  <div className="flex flex-col gap-1 border-t border-canvas-200 px-1 pt-2.5">
                    <p className="text-[11.5px] font-semibold text-ink-700">Ô còn trống ({emptySlots.length})</p>
                    {emptySlots.map((issue) => (
                      <button key={issue.nodeId ?? issue.message} type="button" onClick={() => onFocus(issue.nodeId)} className="text-left text-[11.5px] text-ink-600 hover:text-brand-700 hover:underline">
                        {issue.message}
                      </button>
                    ))}
                  </div>
                ) : null}
                {onRunReview ? <button type="button" onClick={onRunReview} className="self-start px-1 text-xs font-semibold text-brand-700 underline underline-offset-2">Chấm lại</button> : null}
              </>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
