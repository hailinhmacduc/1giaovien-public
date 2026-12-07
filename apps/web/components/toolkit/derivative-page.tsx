"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileCheck2, Loader2, Sparkles } from "../ui/icons.js";
// Deep import (not the "@soanday/domain" barrel) keeps server-only domain code out of this client bundle.
import {
  parseDerivativeConfig,
  parseQuizAnswerKey,
  parseQuizV1,
  parseWorksheetAnswerKey,
  parseWorksheetV1,
  type QuizAnswerKey,
  type QuizDerivativeConfig,
  type QuizV1,
  type WorksheetDerivativeConfig,
  type WorksheetV1,
} from "../../../../packages/domain/src/derivatives/contracts.js";
import { DEMO_DERIVATIVES, DEMO_TOOLKIT_LESSONS } from "../demo-content.js";
import { Card } from "../ui/card.js";
import type { ToolkitLessonOption } from "./toolkit-lesson-option.js";

/** Slides live in AI Slide Canvas (components/toolkit/ai-slides); this page only builds quizzes and worksheets. */
export type ToolkitKind = "quiz" | "worksheet";

interface DerivativeRow {
  id: string;
  status: "queued" | "processing" | "ready" | "failed";
  content: any;
  answerKey: any;
  config: Record<string, unknown> | null;
}

const KIND_LABEL: Record<ToolkitKind, string> = { quiz: "Đề kiểm tra", worksheet: "Phiếu bài tập" };

function billingStartError(body: unknown, fallback: string): string {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const nested = source.error && typeof source.error === "object" && !Array.isArray(source.error) ? source.error as Record<string, unknown> : null;
  const code = typeof nested?.code === "string" ? nested.code : typeof source.error === "string" ? source.error : "";
  if (code === "SUBSCRIPTION_REQUIRED") return "Tài khoản chưa có gói đang hoạt động. Hãy mở Gói cước để kích hoạt.";
  if (code === "ENTITLEMENT_DISABLED") return "Tính năng này chưa có trong gói hiện tại. Hãy nâng cấp để tiếp tục.";
  if (code === "ENTITLEMENT_DEMO_ONLY") return "Tính năng này đang ở chế độ demo. Hãy nâng cấp Pro để mở khóa.";
  if (code === "QUOTA_EXHAUSTED") return "Bạn đã dùng hết hạn mức của gói. Hạn mức sẽ tự làm mới ở chu kỳ tiếp theo.";
  return typeof nested?.message === "string" ? nested.message : fallback;
}
const DEFAULT_QUIZ_CONFIG: QuizDerivativeConfig = {
  sourceDocumentIds: [],
  questionCount: 10,
  questionTypes: ["multiple_choice", "short_answer", "true_false"],
  difficultyDistribution: { remember: 25, understand: 35, apply: 30, advanced: 10 },
  includeAnswerKey: true,
};
const DEFAULT_WORKSHEET_CONFIG: WorksheetDerivativeConfig = {
  sourceDocumentIds: [],
  sectionCount: 4,
  grouping: "by_activity",
  taskCount: 12,
  difficulty: "standard",
  includeAnswerKey: true,
};

function demoRow(kind: ToolkitKind): DerivativeRow {
  const demo = DEMO_DERIVATIVES[kind];
  return { id: `demo-derivative-${kind}`, status: "ready", content: demo.content, answerKey: demo.answerKey, config: null };
}

export function DerivativePage({ kind, lessons, initialVersionId, generationConfig, onVersionChange, sourceLoading = false, hideHeading = false }: { kind: ToolkitKind; lessons: ToolkitLessonOption[]; initialVersionId?: string; generationConfig?: Record<string, unknown>; onVersionChange?: (versionId: string) => void; sourceLoading?: boolean; /** Bật khi màn bao ngoài đã có tiêu đề riêng (Đề kiểm tra gộp 3 tab), để trang không có hai <h1>. */ hideHeading?: boolean }) {
  const eligibleLessons = useMemo(() => lessons.filter((lesson) => lesson.current_version_id), [lessons]);
  const demoMode = eligibleLessons.length === 0;
  const demoLesson = DEMO_TOOLKIT_LESSONS[0]!;
  const initialId = demoMode
    ? demoLesson.current_version_id
    : initialVersionId && eligibleLessons.some((lesson) => lesson.current_version_id === initialVersionId)
      ? initialVersionId
      : (eligibleLessons[0]?.current_version_id ?? "");
  const [versionId, setVersionId] = useState(initialId);
  const [output, setOutput] = useState<DerivativeRow | null>(() => demoMode ? demoRow(kind) : null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [demoMessage, setDemoMessage] = useState<string | null>(null);
  const [quizConfig, setQuizConfig] = useState<QuizDerivativeConfig>(() => canonicalQuizConfig(generationConfig));
  const [worksheetConfig, setWorksheetConfig] = useState<WorksheetDerivativeConfig>(() => canonicalWorksheetConfig(generationConfig));
  const operationEpoch = useRef(0);
  const mounted = useRef(true);
  const previousInitialVersionId = useRef(initialVersionId);
  const routeVersionChanged = previousInitialVersionId.current !== initialVersionId;
  const effectiveVersionId = routeVersionChanged ? initialId : versionId;

  function isCurrentOperation(epoch: number) {
    return mounted.current && operationEpoch.current === epoch;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operationEpoch.current += 1;
    };
  }, []);

  useEffect(() => {
    if (previousInitialVersionId.current === initialVersionId) return;
    previousInitialVersionId.current = initialVersionId;
    if (versionId === initialId) return;
    operationEpoch.current += 1;
    setVersionId(initialId);
    setOutput(null);
    setStarting(false);
    setError(null);
    setShowAnswerKey(false);
    setDemoMessage(null);
  }, [initialId, initialVersionId, versionId]);

  useEffect(() => {
    const epoch = ++operationEpoch.current;
    const invalidateLoad = () => {
      if (operationEpoch.current === epoch) operationEpoch.current += 1;
    };
    setShowAnswerKey(false);
    if (demoMode) {
      setOutput(demoRow(kind));
      setError(null);
      return invalidateLoad;
    }
    if (!effectiveVersionId) {
      setOutput(null);
      return invalidateLoad;
    }
    setError(null);
    fetch(`/api/derivatives?versionId=${encodeURIComponent(effectiveVersionId)}&kind=${kind}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("list_failed");
        return response.json();
      })
      .then((body: { items?: Array<{ id: string; status: DerivativeRow["status"]; content: any; answer_key: any; config: Record<string, unknown> }> }) => {
        if (!isCurrentOperation(epoch)) return;
        const item = body.items?.[0];
        if (kind === "quiz" && item?.config) setQuizConfig(canonicalQuizConfig(item.config));
        if (kind === "worksheet" && item?.config) setWorksheetConfig(canonicalWorksheetConfig(item.config));
        setShowAnswerKey(false);
        setOutput(item ? { id: item.id, status: item.status, content: item.content, answerKey: item.answer_key, config: item.config } : null);
        if (item?.status === "queued" || item?.status === "processing") {
          void poll(item.id, item.config, epoch).catch(() => {
            if (isCurrentOperation(epoch)) setError("Không cập nhật được trạng thái đầu ra. Vui lòng thử lại.");
          });
        }
      })
      .catch(() => { if (isCurrentOperation(epoch)) setError("Không tải được trạng thái đầu ra."); });
    return invalidateLoad;
  }, [demoMode, effectiveVersionId, kind]);

  async function startGeneration(configOverride?: Record<string, unknown>) {
    if (demoMode) {
      setDemoMessage("Bạn đang xem bản demo. Khi có giáo án đã lưu, nút này sẽ tạo đầu ra thật.");
      setOutput(demoRow(kind));
      return;
    }
    if (!effectiveVersionId) return;
    const epoch = ++operationEpoch.current;
    setStarting(true);
    setError(null);
    setShowAnswerKey(false);
    try {
      const candidateConfig = configOverride ?? (kind === "quiz" ? quizConfig : worksheetConfig) ?? {};
      if (kind === "quiz" && hasEmptyQuestionTypes(candidateConfig)) {
        if (isCurrentOperation(epoch)) {
          setError("Chọn ít nhất một dạng câu hỏi.");
          setStarting(false);
        }
        return;
      }
      const parsedConfig = parseDerivativeConfig(kind, candidateConfig);
      if (!parsedConfig.ok) {
        if (isCurrentOperation(epoch)) {
          setError("Cấu hình đầu ra không hợp lệ. Vui lòng kiểm tra lại.");
          setStarting(false);
        }
        return;
      }
      const requestedConfig = parsedConfig.value;
      const response = await fetch("/api/derivatives", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: effectiveVersionId, kind, config: requestedConfig }),
      });
      const body = await response.json().catch(() => ({}));
      if (!isCurrentOperation(epoch)) return;
      if (!response.ok) throw new Error(billingStartError(body, "Không thể bắt đầu tạo đầu ra."));
      const id = body.derivativeId as string;
      const canonicalConfig = isRecord(body.config) ? body.config : requestedConfig;
      if (kind === "quiz") setQuizConfig(canonicalQuizConfig(canonicalConfig));
      if (kind === "worksheet") setWorksheetConfig(canonicalWorksheetConfig(canonicalConfig));
      setOutput({ id, status: body.status ?? "queued", content: null, answerKey: null, config: canonicalConfig });
      await poll(id, canonicalConfig, epoch);
    } catch (caught) {
      if (isCurrentOperation(epoch)) {
        setError(caught instanceof Error ? caught.message : "Không tạo được đầu ra. Vui lòng thử lại.");
        setStarting(false);
      }
    }
  }

  async function poll(id: string, submittedConfig: Record<string, unknown> | null | undefined, epoch: number) {
    for (let attempt = 0; attempt < 90 && isCurrentOperation(epoch); attempt += 1) {
      const response = await fetch(`/api/derivatives/${encodeURIComponent(id)}`);
      if (!isCurrentOperation(epoch)) return;
      if (!response.ok) throw new Error("poll_failed");
      const body = await response.json() as { status: DerivativeRow["status"]; kind?: ToolkitKind; content?: any; answerKey?: any; config?: Record<string, unknown> };
      if (!isCurrentOperation(epoch)) return;
      setOutput((current) => ({ id, status: body.status, content: body.content ?? null, answerKey: body.answerKey ?? null, config: body.config ?? submittedConfig ?? current?.config ?? null }));
      if (body.status === "ready") { setStarting(false); return; }
      if (body.status === "failed") throw new Error("generation_failed");
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
    if (!isCurrentOperation(epoch)) return;
    throw new Error("generation_timeout");
  }

  const selectedLesson = demoMode ? demoLesson : eligibleLessons.find((lesson) => lesson.current_version_id === effectiveVersionId);
  const sourceLesson = output?.content && isRecord(output.content) && typeof output.content.sourceLessonPlanVersionId === "string"
    ? (demoMode ? demoLesson : eligibleLessons.find((lesson) => lesson.current_version_id === output.content.sourceLessonPlanVersionId))
    : selectedLesson;
  const sourceVersionLabel = sourceLesson ? `Nguồn giáo án phiên bản ${sourceLesson.version_number ?? sourceLesson.current_version_id}` : undefined;
  const answerKeyRequested = output?.config?.includeAnswerKey !== false;
  return (
    <div className="flex flex-col gap-6">
      {hideHeading ? (
        // Nhãn "Bản demo" vẫn phải hiện dù tiêu đề bị ẩn: nó cảnh báo giáo viên
        // rằng dữ liệu đang xem không phải của mình.
        demoMode ? (
          <div className="flex justify-end">
            <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Bản demo</span>
          </div>
        ) : null
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-ink-900">{KIND_LABEL[kind]}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">Tạo đầu ra có cấu trúc từ phiên bản giáo án đã lưu, có thể xem trước và tải xuống.</p>
          </div>
          {demoMode ? <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Bản demo</span> : null}
        </div>
      )}

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-ink-900">Chọn nguồn nội dung</p>
            <p className="mt-1 text-sm text-ink-500">Đầu ra được tạo từ một phiên bản giáo án đã đóng băng.</p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-500"><FileCheck2 className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Giữ nguyên giáo án gốc</span>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-72 flex-1 flex-col gap-1 text-sm font-medium text-ink-700">
            {kind === "worksheet" ? "Giáo án" : "Phiên bản giáo án"}
            <select value={effectiveVersionId} onChange={(event) => { operationEpoch.current += 1; setVersionId(event.target.value); onVersionChange?.(event.target.value); setOutput(null); setShowAnswerKey(false); setDemoMessage(null); }} disabled={starting || sourceLoading} className="rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              {demoMode ? <option value={demoLesson.current_version_id}>Bản demo · {demoLesson.title} · phiên bản {demoLesson.version_number}</option> : eligibleLessons.map((lesson) => <option key={lesson.current_version_id} value={lesson.current_version_id ?? ""}>{lesson.title}{kind !== "worksheet" && lesson.version_number ? ` · phiên bản ${lesson.version_number}` : ""}</option>)}
            </select>
            {sourceLoading ? <span role="status" className="text-xs font-normal text-ink-500">Đang cập nhật lựa chọn giáo án…</span> : null}
          </label>
          <button type="button" onClick={() => void startGeneration()} disabled={starting || sourceLoading} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto">
            {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {starting ? "Đang tạo..." : demoMode ? "Xem bản demo" : `Tạo ${KIND_LABEL[kind].toLocaleLowerCase("vi-VN")}`}
          </button>
        </div>
        {kind === "quiz" ? <QuizConfiguration config={quizConfig} onChange={(value) => { operationEpoch.current += 1; setQuizConfig(value); }} disabled={starting} /> : null}
        {kind === "worksheet" ? <WorksheetConfiguration config={worksheetConfig} onChange={(value) => { operationEpoch.current += 1; setWorksheetConfig(value); }} disabled={starting} /> : null}
      </Card>

      {selectedLesson ? <p className="text-xs text-ink-500">{kind === "quiz" ? `Nguồn: ${selectedLesson.title} · phiên bản ${selectedLesson.version_number ?? selectedLesson.current_version_id}` : `Nguồn: ${selectedLesson.title}`}{demoMode ? " · nội dung minh họa" : ""}</p> : null}
      {demoMessage ? <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700">{demoMessage}</p> : null}
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      {output?.status === "queued" || output?.status === "processing" ? <Card><div className="py-6 text-center"><p className="text-sm text-ink-500">Đang chuẩn bị {KIND_LABEL[kind].toLocaleLowerCase("vi-VN")}...</p><p className="mt-1 text-xs text-ink-400">File tải xuống chưa sẵn sàng.</p></div></Card> : null}
      {output?.status === "failed" ? <Card><div className="flex flex-col items-center gap-3 py-6 text-center"><p className="text-sm text-red-600">Tạo đầu ra thất bại. Bạn có thể thử lại cùng cấu hình.</p><button type="button" onClick={() => void startGeneration(output.config ?? undefined)} disabled={starting} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">Thử lại</button></div></Card> : null}
      {output?.status === "ready" && !output.content ? <Card><p role="alert" className="py-6 text-center text-sm text-red-600">Đầu ra đã hoàn tất nhưng file chưa sẵn sàng. Vui lòng thử lại sau.</p></Card> : null}
      {output?.status === "ready" && output.content ? <Preview kind={kind} content={output.content} answerKey={output.answerKey} answerKeyRequested={answerKeyRequested} showAnswerKey={showAnswerKey} onToggleAnswerKey={() => setShowAnswerKey((value) => !value)} outputId={output.id} isDemo={demoMode} sourceVersionLabel={sourceVersionLabel} onDemoDownload={() => setDemoMessage("Bản demo chỉ xem trước — file tải xuống sẽ khả dụng với giáo án thật.")} /> : null}
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasEmptyQuestionTypes(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const questionTypes = value["questionTypes"];
  return Array.isArray(questionTypes) && questionTypes.length === 0;
}

function canonicalQuizConfig(input?: Record<string, unknown>): QuizDerivativeConfig {
  const parsed = parseDerivativeConfig("quiz", input ?? {});
  return parsed.ok ? parsed.value : DEFAULT_QUIZ_CONFIG;
}

function canonicalWorksheetConfig(input?: Record<string, unknown>): WorksheetDerivativeConfig {
  const parsed = parseDerivativeConfig("worksheet", input ?? {});
  return parsed.ok ? parsed.value : DEFAULT_WORKSHEET_CONFIG;
}

const QUIZ_KIND_OPTIONS: Array<{ value: QuizDerivativeConfig["questionTypes"][number]; label: string }> = [
  { value: "multiple_choice", label: "Trắc nghiệm" },
  { value: "short_answer", label: "Tự luận ngắn" },
  { value: "true_false", label: "Đúng/sai" },
];
const DIFFICULTY_OPTIONS: Array<{ value: keyof QuizDerivativeConfig["difficultyDistribution"]; label: string }> = [
  { value: "remember", label: "Nhận biết" },
  { value: "understand", label: "Thông hiểu" },
  { value: "apply", label: "Vận dụng" },
  { value: "advanced", label: "Vận dụng cao" },
];

function QuizConfiguration({ config, onChange, disabled }: { config: QuizDerivativeConfig; onChange: (value: QuizDerivativeConfig) => void; disabled: boolean }) {
  const difficultyTotal = Object.values(config.difficultyDistribution).reduce((sum, value) => sum + value, 0);
  return (
    <fieldset className="grid min-w-0 gap-4 rounded-xl border border-canvas-300 bg-canvas-100/60 p-4" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold text-ink-900">Tùy chọn đề kiểm tra</legend>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(9rem,0.7fr)_minmax(0,1.5fr)]">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink-700">
          Số câu hỏi
          <input type="number" min={1} max={50} value={config.questionCount} onChange={(event) => onChange({ ...config, questionCount: Math.min(50, Math.max(1, Math.round(event.currentTarget.valueAsNumber || 1))) })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink-700">Dạng câu hỏi</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-3">
            {QUIZ_KIND_OPTIONS.map((option) => <label key={option.value} className="flex min-h-10 items-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-700">
              <input type="checkbox" checked={config.questionTypes.includes(option.value)} onChange={(event) => onChange({ ...config, questionTypes: event.currentTarget.checked ? [...config.questionTypes, option.value] : config.questionTypes.filter((kind) => kind !== option.value) })} className="h-4 w-4 rounded border-canvas-300 text-brand-600 focus:ring-brand-500" />
              {option.label}
            </label>)}
          </div>
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium text-ink-700">Phân bố độ khó</p>
          <p className="text-xs text-ink-500">Tổng hiện tại: {difficultyTotal}. Máy chủ sẽ chuẩn hóa về 100%.</p>
        </div>
        <div className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {DIFFICULTY_OPTIONS.map((option) => <label key={option.value} className="flex min-w-0 flex-col gap-1 text-xs font-medium text-ink-600">
            {option.label}
            <input type="number" min={0} max={100} value={config.difficultyDistribution[option.value]} onChange={(event) => onChange({ ...config, difficultyDistribution: { ...config.difficultyDistribution, [option.value]: Math.min(100, Math.max(0, Math.round(event.currentTarget.valueAsNumber || 0))) } })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </label>)}
        </div>
      </div>
      <label className="flex min-h-10 items-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-medium text-ink-700 sm:w-fit">
        <input type="checkbox" checked={config.includeAnswerKey} onChange={(event) => onChange({ ...config, includeAnswerKey: event.currentTarget.checked })} className="h-4 w-4 rounded border-canvas-300 text-brand-600 focus:ring-brand-500" />
        Kèm đáp án trong file giáo viên
      </label>
    </fieldset>
  );
}

function WorksheetConfiguration({ config, onChange, disabled }: { config: WorksheetDerivativeConfig; onChange: (value: WorksheetDerivativeConfig) => void; disabled: boolean }) {
  return (
    <fieldset className="grid min-w-0 gap-4 rounded-xl border border-canvas-300 bg-canvas-100/60 p-4" disabled={disabled}>
      <legend className="px-1 text-sm font-semibold text-ink-900">Tùy chọn phiếu bài tập</legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink-700">
          Số phần bài tập
          <input type="number" min={1} max={12} value={config.sectionCount} onChange={(event) => onChange({ ...config, sectionCount: boundedInput(event.currentTarget.valueAsNumber, 1, 12) })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink-700">
          Cách nhóm nhiệm vụ
          <select value={config.grouping} onChange={(event) => onChange({ ...config, grouping: event.currentTarget.value as WorksheetDerivativeConfig["grouping"] })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
            <option value="by_activity">Theo hoạt động</option>
            <option value="by_objective">Theo mục tiêu</option>
            <option value="single_section">Một phần liên tục</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink-700">
          Tối đa nhiệm vụ
          <input type="number" min={1} max={60} value={config.taskCount} onChange={(event) => onChange({ ...config, taskCount: boundedInput(event.currentTarget.valueAsNumber, 1, 60) })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-medium text-ink-700">
          Mức độ nhiệm vụ
          <select value={config.difficulty} onChange={(event) => onChange({ ...config, difficulty: event.currentTarget.value as WorksheetDerivativeConfig["difficulty"] })} className="w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-normal text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
            <option value="basic">Cơ bản</option>
            <option value="standard">Tiêu chuẩn</option>
            <option value="advanced">Nâng cao</option>
            <option value="mixed">Phối hợp</option>
          </select>
        </label>
      </div>
      <label className="flex min-h-10 items-center gap-2 rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm font-medium text-ink-700 sm:w-fit">
        <input type="checkbox" checked={config.includeAnswerKey} onChange={(event) => onChange({ ...config, includeAnswerKey: event.currentTarget.checked })} className="h-4 w-4 rounded border-canvas-300 text-brand-600 focus:ring-brand-500" />
        Kèm đáp án trong file giáo viên
      </label>
    </fieldset>
  );
}

function boundedInput(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.round(value || minimum)));
}

function Preview({ kind, content, answerKey, answerKeyRequested, showAnswerKey, onToggleAnswerKey, outputId, isDemo, sourceVersionLabel, onDemoDownload }: { kind: ToolkitKind; content: any; answerKey: any; answerKeyRequested: boolean; showAnswerKey: boolean; onToggleAnswerKey: () => void; outputId: string; isDemo: boolean; sourceVersionLabel?: string; onDemoDownload: () => void }) {
  return (
    <Card className="flex flex-col gap-4" data-worksheet-print-root={kind === "worksheet" ? "" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {isDemo ? <p className="print:hidden text-xs font-semibold uppercase tracking-wide text-brand-600">Bản demo</p> : null}
          <h2 className="mt-1 text-lg font-semibold text-ink-900">{content.title}</h2>
          {sourceVersionLabel ? <p className="print:hidden mt-1 text-sm font-medium text-emerald-700">{sourceVersionLabel}{isDemo ? " · nội dung minh họa" : ""}</p> : null}
        </div>
        <div className="print:hidden flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          {answerKeyRequested ? <button type="button" onClick={onToggleAnswerKey} className="print:hidden rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">{showAnswerKey ? "Ẩn đáp án" : "Xem đáp án"}</button> : null}
          {kind === "worksheet" ? <button type="button" onClick={() => window.print()} className="print:hidden rounded-lg border border-canvas-300 px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">In phiếu bài tập</button> : null}
          {isDemo ? <button type="button" onClick={onDemoDownload} className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Download className="h-4 w-4" aria-hidden="true" /> Tải DOCX demo</button> : <a href={`/api/derivatives/${encodeURIComponent(outputId)}/download?download=1`} className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-600"><Download className="h-4 w-4" aria-hidden="true" /> Tải DOCX</a>}
        </div>
      </div>
      {!isDemo ? <p role="status" className="print:hidden text-xs font-medium text-emerald-700">DOCX đã sẵn sàng</p> : null}
      {kind === "quiz" ? <QuizPreview content={content} answerKey={answerKey} answerKeyRequested={answerKeyRequested} showAnswerKey={showAnswerKey} /> : <WorksheetPreview content={content} answerKey={answerKey} answerKeyRequested={answerKeyRequested} showAnswerKey={showAnswerKey} />}
    </Card>
  );
}

function QuizPreview({ content, answerKey, answerKeyRequested, showAnswerKey }: { content: QuizV1; answerKey: QuizAnswerKey | null; answerKeyRequested: boolean; showAnswerKey: boolean }) {
  const parsedQuiz = parseQuizV1(content);
  if (!parsedQuiz.ok) return <p role="alert" className="text-sm text-red-600">Đề kiểm tra không đúng định dạng xem trước.</p>;
  const parsedAnswerKey = answerKeyRequested ? parseQuizAnswerKey(parsedQuiz.value, answerKey) : null;
  const validatedAnswerKey = parsedAnswerKey?.ok ? parsedAnswerKey.value : null;
  const showingAnswers = answerKeyRequested && showAnswerKey;
  const kindLabels: Record<QuizV1["questions"][number]["kind"], string> = { multiple_choice: "Trắc nghiệm", short_answer: "Tự luận ngắn", true_false: "Đúng/sai" };
  return <div className="flex min-w-0 flex-col gap-3">
    <p className="text-sm font-semibold text-ink-700">{showingAnswers ? "Đáp án và giải thích" : "Bản dành cho học sinh"}</p>
    {showingAnswers && !validatedAnswerKey ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Đáp án chưa sẵn sàng hoặc không khớp với đề kiểm tra.</p> : null}
    {parsedQuiz.value.questions.map((question, index) => {
      const answer = validatedAnswerKey?.find((entry) => entry.id === question.id);
      return <article key={question.id} className="min-w-0 rounded-xl border border-canvas-300 bg-canvas-50 p-4">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <p className="min-w-0 break-words font-medium leading-6 text-ink-900">{index + 1}. {question.prompt}</p>
          <div className="flex shrink-0 flex-wrap gap-1.5"><span className="rounded-full bg-brand-50 px-2 py-1 text-[11px] font-medium text-brand-700">{kindLabels[question.kind]}</span><span className="rounded-full bg-canvas-100 px-2 py-1 text-[11px] font-medium text-ink-500">{question.difficulty}</span></div>
        </div>
        {question.choices ? <div className="mt-3 grid min-w-0 gap-2 sm:grid-cols-2">{question.choices.map((choice) => <span key={choice} className="min-w-0 break-words rounded-lg border border-canvas-300 px-3 py-2 text-sm text-ink-700">{choice}</span>)}</div> : null}
        {showingAnswers && answer ? <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm leading-6 text-emerald-800"><p><strong>Đáp án:</strong> {answer.answer}</p><p><strong>Giải thích:</strong> {answer.explanation}</p></div> : null}
      </article>;
    })}
  </div>;
}

function WorksheetPreview({ content, answerKey, answerKeyRequested, showAnswerKey }: { content: unknown; answerKey: unknown; answerKeyRequested: boolean; showAnswerKey: boolean }) {
  const parsedWorksheet = parseWorksheetV1(content);
  const worksheet = parsedWorksheet.ok ? parsedWorksheet.value : null;
  const [draft, setDraft] = useState<WorksheetPrintDraft | null>(() => worksheet ? createWorksheetPrintDraft(worksheet) : null);

  useEffect(() => {
    setDraft(worksheet ? createWorksheetPrintDraft(worksheet) : null);
  }, [content]);

  if (!worksheet || !draft) return <p role="alert" className="text-sm text-red-600">Phiếu bài tập không đúng định dạng xem trước.</p>;
  const parsedAnswerKey = answerKeyRequested ? parseWorksheetAnswerKey(worksheet, answerKey) : null;
  const answers = parsedAnswerKey?.ok ? new Map(parsedAnswerKey.value.map((entry) => [entry.taskId, entry.answer])) : null;
  const showingAnswers = answerKeyRequested && showAnswerKey;
  const updateSectionTitle = (sectionIndex: number, title: string) => setDraft((current) => current ? {
    ...current,
    sections: current.sections.map((section, index) => index === sectionIndex ? { ...section, title } : section),
  } : current);
  const moveTask = (sectionIndex: number, taskIndex: number, direction: -1 | 1) => setDraft((current) => {
    if (!current) return current;
    const tasks = current.sections[sectionIndex]?.tasks ?? [];
    const nextIndex = taskIndex + direction;
    if (nextIndex < 0 || nextIndex >= tasks.length) return current;
    const reordered = [...tasks];
    [reordered[taskIndex], reordered[nextIndex]] = [reordered[nextIndex]!, reordered[taskIndex]!];
    return { ...current, sections: current.sections.map((section, index) => index === sectionIndex ? { ...section, tasks: reordered } : section) };
  });

  return <div className="worksheet-print flex min-w-0 flex-col gap-3">
    <p className="print:hidden text-xs text-ink-500">Tùy chỉnh này chỉ áp dụng khi in xem trước.</p>
    <div className="rounded-xl bg-brand-50 p-4 text-sm text-brand-800">
      <p className="font-semibold">Hướng dẫn</p>
      <div className="mt-2 space-y-2">{draft.instructions.map((instruction, index) => <label key={`${index}-${instruction}`} className="flex gap-2"><span className="pt-2">•</span><input aria-label={`Hướng dẫn ${index + 1}`} value={instruction} onChange={(event) => setDraft((current) => current ? { ...current, instructions: current.instructions.map((item, itemIndex) => itemIndex === index ? event.currentTarget.value : item) } : current)} className="print:border-0 min-w-0 flex-1 rounded-md border border-brand-200 bg-white px-2 py-1 text-sm text-brand-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" /></label>)}</div>
    </div>
    {showingAnswers && !answers ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Đáp án chưa sẵn sàng hoặc không khớp với phiếu bài tập.</p> : null}
    {draft.sections.map((section, sectionIndex) => <section key={section.id} className="break-inside-avoid rounded-xl border border-canvas-300 bg-canvas-50 p-4 print:border-0 print:p-0">
      <label className="block"><span className="sr-only">Tên phần {sectionIndex + 1}</span><input aria-label={`Tên phần ${sectionIndex + 1}`} value={section.title} onChange={(event) => updateSectionTitle(sectionIndex, event.currentTarget.value)} className="print:border-0 w-full rounded-md border border-canvas-300 bg-white px-2 py-1 font-semibold text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" /></label>
      <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6 text-ink-700">{section.tasks.map((task, taskIndex) => <li key={task.id} className="min-w-0 break-words"><span>{task.prompt}</span>{showingAnswers && answers?.get(task.id) ? <span className="ml-2 text-emerald-700">— {answers.get(task.id)}</span> : null}<span className="print:hidden ml-2 inline-flex gap-1"><button type="button" aria-label={`Đưa nhiệm vụ ${taskIndex + 1} lên`} onClick={() => moveTask(sectionIndex, taskIndex, -1)} disabled={taskIndex === 0} className="rounded border border-canvas-300 px-1.5 text-xs disabled:opacity-40">↑</button><button type="button" aria-label={`Đưa nhiệm vụ ${taskIndex + 1} xuống`} onClick={() => moveTask(sectionIndex, taskIndex, 1)} disabled={taskIndex === section.tasks.length - 1} className="rounded border border-canvas-300 px-1.5 text-xs disabled:opacity-40">↓</button></span></li>)}</ol>
    </section>)}
  </div>;
}

interface WorksheetPrintDraft {
  instructions: string[];
  sections: Array<Pick<WorksheetV1["sections"][number], "id" | "title" | "tasks">>;
}

function createWorksheetPrintDraft(worksheet: WorksheetV1): WorksheetPrintDraft {
  return {
    instructions: [...worksheet.instructions],
    sections: worksheet.sections.map((section) => ({ ...section, tasks: section.tasks.map((task) => ({ ...task, objectiveIds: [...task.objectiveIds] })) })),
  };
}
