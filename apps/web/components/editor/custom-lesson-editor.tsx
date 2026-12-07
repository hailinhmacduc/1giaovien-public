"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import {
  createTableRow,
  fillImagePlaceholders,
  renameCustomPlanNodes,
  repairInfoTableDump,
  type FormReview,
  type FormReviewIssue,
  type FormSuggestion,
  type LessonFormNode,
  type LessonFormTable,
  type LessonPlanCustomV1,
} from "@soanday/ai-contracts/src/lesson-form.js";
import { useLessonAutosave, type BlockPath } from "../../hooks/use-lesson-autosave.js";
import { LessonMediaContext, MathText } from "./math-text.js";
import { QualityPanel, type ReviewState, type RubricOption } from "./quality-panel.js";
// KaTeX tự nạp phông từ gói của nó; thiếu tệp CSS này thì công thức ra đúng
// cấu trúc nhưng sai phông, dấu căn và gạch phân số lệch hẳn khỏi chữ số.
import "katex/dist/katex.min.css";
import { buildArtifactDownloadHref } from "../../lib/artifacts/download-href.js";
import { addRepeatItem, addTableRow, removeRepeatItem, removeTableRow } from "../../lib/lesson-forms/form-tree.js";
import { AlertTriangle, Eye, FileText, Loader2, Pencil, Plus, Sparkles, Trash2, X } from "../ui/icons.js";
import { SaveIndicator, triggerBrowserDownload } from "./lesson-editor.js";
import { FormulaTextarea } from "../math/formula-textarea.js";

/** Chữ trong giáo án: trông như văn bản, chỉ hiện viền khi rê chuột hoặc đang gõ. */
const DOC_TEXT =
  "block w-full resize-none rounded-lg border border-transparent bg-transparent px-2 py-1 text-[14.5px] leading-7 text-ink-900 outline-none transition placeholder:italic placeholder:text-ink-400 hover:border-canvas-300 focus-visible:border-brand-400 focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-brand-100";
const CELL_TEXT =
  "block w-full resize-none rounded border-0 bg-transparent px-1.5 py-1 text-[13.5px] leading-6 text-ink-900 outline-none placeholder:text-ink-400 focus-visible:bg-white focus-visible:ring-2 focus-visible:ring-brand-200";
const AI_BUTTON =
  "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-violet-700 transition hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50";

const blockId = (id: string) => `cf-${id}`;
const ASSIST_POLL_MS = 1_500;
const ASSIST_TIMEOUT_MS = 240_000;
const DEFAULT_RUBRIC_REF = "builtin:tu-do";

/** Teacher-facing text for assistant failures. */
export function assistErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case "daily_limit_reached":
      return "Bạn đã dùng hết lượt AI hỗ trợ hôm nay (60 lần gợi ý, 10 lần kiểm tra). Vui lòng quay lại vào ngày mai.";
    case "invalid_ai_output":
      return "AI chưa đưa ra được kết quả phù hợp. Bạn thử lại nhé.";
    case "content_too_large":
      return "Giáo án quá dài để AI xử lý một lần.";
    case "subscription_required":
      return "Tính năng cần tài khoản đang còn hạn sử dụng.";
    case "timeout":
      return "AI phản hồi quá lâu. Bạn thử lại sau ít phút.";
    default:
      return "AI đang bận hoặc tạm thời không phản hồi. Bạn thử lại sau ít phút.";
  }
}

type SuggestionState = { status: "loading" } | { status: "ready"; suggestion: FormSuggestion } | { status: "error"; message: string };
type SlotTone = "ok" | "warn" | "bad";

interface AssistProps {
  suggestions: Record<string, SuggestionState>;
  onSuggest: (nodeId: string) => void;
  onDismiss: (nodeId: string) => void;
  /** Góp ý của lần AI chấm gần nhất, gom theo ô để gắn nhãn ngay tại ô đó. */
  issuesByNode: Record<string, FormReviewIssue[]>;
}

/**
 * Ô soạn trong giáo án dạng văn bản: ô có công thức hoặc hình thì hiện đã
 * dựng (như trong file Word), bấm vào chữ mới hiện ô gõ; bấm vào công thức để
 * sửa bằng khung soạn công thức; nút "∑ Công thức" để chèn công thức mới.
 */
function MathAwareText({
  value,
  compact = false,
  onChange,
  ...rest
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & { value: string; compact?: boolean; onChange: (value: string) => void }) {
  return (
    <FormulaTextarea
      {...rest}
      value={value}
      onValueChange={onChange}
      renderWhenIdle
      autoGrow
      toolbar={compact ? "hover" : "always"}
      renderedClassName={compact ? "px-1.5 py-1 text-[13.5px] leading-6" : "px-2 py-1 text-[14.5px] leading-7"}
    />
  );
}

function isEmptyNode(node: LessonFormNode): boolean {
  if (node.kind === "field") return !node.value.trim();
  if (node.kind === "table") return node.rows.every((row) => row.cells.every((cell) => !cell.trim()));
  return false;
}

function toneOf(issues: readonly FormReviewIssue[]): SlotTone {
  if (issues.some((issue) => issue.severity === "error")) return "bad";
  return issues.length > 0 ? "warn" : "ok";
}

const WORSE: Record<SlotTone, number> = { ok: 0, warn: 1, bad: 2 };
const worst = (list: readonly SlotTone[]): SlotTone => list.reduce<SlotTone>((acc, tone) => (WORSE[tone] > WORSE[acc] ? tone : acc), "ok");

/**
 * Trạng thái từng mục cho chấm màu ở mục lục: đỏ khi AI chỉ ra lỗi cần sửa,
 * vàng khi còn ô trống hoặc có góp ý, xanh khi ổn. Mục lớn lấy màu tệ nhất
 * trong các mục con, để giáo viên nhìn mục lục là biết chỗ nào phải mở ra.
 */
function buildNodeTones(nodes: readonly LessonFormNode[], issuesByNode: Record<string, FormReviewIssue[]>): Record<string, SlotTone> {
  const tones: Record<string, SlotTone> = {};
  const own = (id: string) => toneOf(issuesByNode[id] ?? []);
  const walk = (node: LessonFormNode): SlotTone => {
    let tone: SlotTone;
    if (node.kind === "section") tone = worst(node.children.map(walk));
    else if (node.kind === "repeat") {
      tone = worst(node.items.map((item) => {
        tones[item.id] = worst([...item.children.map(walk), own(item.id)]);
        return tones[item.id]!;
      }));
    } else tone = own(node.id) === "ok" && isEmptyNode(node) ? "warn" : own(node.id);
    tones[node.id] = worst([tone, own(node.id)]);
    return tones[node.id]!;
  };
  nodes.forEach(walk);
  return tones;
}

interface OutlineEntry {
  id: string;
  label: string;
  indent: boolean;
}

/** Mục lục bám đúng giáo án: mục lớn, các ô ngay dưới mục lớn, và từng hoạt động. */
function buildDocOutline(nodes: readonly LessonFormNode[]): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  for (const node of nodes) {
    if (node.kind === "section") {
      out.push({ id: node.id, label: node.title, indent: false });
      for (const child of node.children) {
        if (child.kind === "repeat") child.items.forEach((item) => out.push({ id: item.id, label: item.title || child.itemLabel, indent: true }));
        else if (child.kind === "section") out.push({ id: child.id, label: child.title, indent: true });
        else if (child.label) out.push({ id: child.id, label: child.label, indent: true });
      }
    } else if (node.kind === "repeat") {
      node.items.forEach((item) => out.push({ id: item.id, label: item.title || node.itemLabel, indent: false }));
    } else {
      out.push({ id: node.id, label: node.label || (node.kind === "table" ? "Thông tin chung" : "Nội dung"), indent: false });
    }
  }
  return out;
}

const DOT: Record<SlotTone, string> = { ok: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-rose-500" };
const SLOT_BORDER: Record<SlotTone, string> = {
  ok: "border-transparent",
  warn: "border-transparent",
  bad: "border-rose-200 bg-rose-50",
};

/**
 * Soạn giáo án theo form của trường — màn hình dựng theo mockup đã duyệt.
 *
 * Ba cột: mục lục có chấm trạng thái, giáo án hiển thị như văn bản thật (sửa
 * trực tiếp, tự lưu), và bảng chất lượng chấm theo bộ tiêu chuẩn giáo viên
 * chọn. AI chỉ hỗ trợ: "AI gợi ý" đề xuất cho từng mục và giáo viên quyết định
 * có dùng hay không; "AI chấm & góp ý" rà cả giáo án.
 */
export function CustomLessonEditor({
  lessonPlanId,
  title,
  status: lessonStatus,
  initialContent,
  initialRevision,
  rubrics = [],
  initialRubricRef = DEFAULT_RUBRIC_REF,
}: {
  lessonPlanId: string;
  title: string;
  status: string;
  initialContent: LessonPlanCustomV1;
  initialRevision: number;
  rubrics?: RubricOption[];
  initialRubricRef?: string;
}) {
  const { content, setBlock, status, conflict } = useLessonAutosave({
    lessonPlanId,
    initial: initialContent,
    initialRevision,
  });
  const contentRef = useRef(content);
  contentRef.current = content;
  const mountedRef = useRef(true);
  const [mode, setMode] = useState<"edit" | "read">("edit");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [downloadArtifactId, setDownloadArtifactId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, SuggestionState>>({});
  const [review, setReview] = useState<ReviewState>({ status: "idle" });
  const [rubricRef, setRubricRef] = useState(initialRubricRef);
  const [savingRubric, setSavingRubric] = useState(false);
  const [rubricError, setRubricError] = useState<string | null>(null);
  const [lessonTitle, setLessonTitle] = useState(title);
  const queryClient = useQueryClient();
  const exportTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      exportTokenRef.current += 1;
    };
  }, []);

  // Giáo án tạo trước bản sửa lỗi có thể mang bảng thông tin bị chép vào từng ô.
  // Sửa một lần khi mở; autosave gửi nguyên cả giáo án nên lưu lại là an toàn.
  useEffect(() => {
    const repaired = repairInfoTableDump(contentRef.current.nodes);
    if (repaired.length !== contentRef.current.nodes.length) setBlock(["nodes"], repaired);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Giáo án tạo trước khi dấu hình có tên tệp chỉ còn `[hình]`: hỏi file gốc
  // danh sách hình theo thứ tự rồi vá một lần, để giáo viên thấy lại bức tranh.
  const formId = content.form.id;
  useEffect(() => {
    if (!formId || !JSON.stringify(contentRef.current.nodes).includes("[hình]")) return;
    let cancelled = false;
    fetch(`/api/lesson-forms/${formId}/media`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { tokens?: unknown } | null) => {
        if (cancelled || !Array.isArray(body?.tokens)) return;
        const filled = fillImagePlaceholders(contentRef.current.nodes, body.tokens.map(String));
        if (filled) setBlock(["nodes"], filled);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId]);

  const replaceNodes = useCallback((update: (nodes: LessonFormNode[]) => LessonFormNode[]) => {
    setBlock(["nodes"], update(contentRef.current.nodes));
  }, [setBlock]);

  /** Queues one assistant job on the current (possibly unsaved) content and waits for its result. */
  const runAssist = useCallback(async (payload: { action: "suggest"; nodeId: string } | { action: "review" }): Promise<unknown> => {
    const response = await fetch(`/api/lesson-plans/${lessonPlanId}/form-assist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, content: contentRef.current }),
    });
    const queued = (await response.json().catch(() => ({}))) as { jobId?: string; error?: string };
    if (!response.ok || !queued.jobId) throw new Error(queued.error ?? "ai_unavailable");
    const deadline = Date.now() + ASSIST_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, ASSIST_POLL_MS));
      if (!mountedRef.current) throw new Error("unmounted");
      const poll = await fetch(`/api/ai-jobs/${encodeURIComponent(queued.jobId)}`);
      const body = (await poll.json().catch(() => ({}))) as { status?: string; result?: unknown; error?: string };
      if (poll.status === 202) continue;
      if (poll.ok && body.status === "completed") return body.result;
      throw new Error(body.error ?? "ai_unavailable");
    }
    throw new Error("timeout");
  }, [lessonPlanId]);

  const handleSuggest = useCallback((nodeId: string) => {
    setSuggestions((current) => ({ ...current, [nodeId]: { status: "loading" } }));
    runAssist({ action: "suggest", nodeId })
      .then((result) => {
        const suggestion = (result as { suggestion?: FormSuggestion } | null)?.suggestion;
        if (!suggestion) throw new Error("invalid_ai_output");
        setSuggestions((current) => ({ ...current, [nodeId]: { status: "ready", suggestion } }));
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        const code = error instanceof Error ? error.message : null;
        setSuggestions((current) => ({ ...current, [nodeId]: { status: "error", message: assistErrorMessage(code) } }));
      });
  }, [runAssist]);

  const handleDismiss = useCallback((nodeId: string) => {
    setSuggestions((current) => {
      const next = { ...current };
      delete next[nodeId];
      return next;
    });
  }, []);

  function handleReview() {
    setMode("edit");
    setReview({ status: "loading" });
    runAssist({ action: "review" })
      .then((result) => {
        const data = (result as { review?: FormReview } | null)?.review;
        if (!data) throw new Error("invalid_ai_output");
        setReview({ status: "ready", review: data });
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setReview({ status: "error", message: assistErrorMessage(error instanceof Error ? error.message : null) });
      });
  }

  async function handleChangeRubric(ref: string) {
    const previous = rubricRef;
    setRubricRef(ref);
    setSavingRubric(true);
    setRubricError(null);
    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}/rubric`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rubricRef: ref }),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
    } catch {
      if (!mountedRef.current) return;
      setRubricRef(previous);
      setRubricError("Chưa đổi được bộ tiêu chuẩn. Bạn thử lại nhé.");
    } finally {
      if (mountedRef.current) setSavingRubric(false);
    }
  }

  /** Đổi tên giáo án: lưu cột tên trong kho, đồng thời đổi tên bài trong nội dung. */
  async function handleRename(next: string): Promise<boolean> {
    const previous = lessonTitle;
    setLessonTitle(next);
    const current = contentRef.current;
    setBlock(["metadata", "title"], next);
    setBlock(["nodes"], renameCustomPlanNodes(current.nodes, current.metadata.title || previous, next));
    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}/title`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: next }),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      // Kho giáo án giữ danh sách trong bộ nhớ đệm (cả trên đĩa): báo làm mới để hiện tên mới.
      void queryClient.invalidateQueries({ queryKey: queryKeys.lessons });
      return true;
    } catch {
      if (mountedRef.current) setLessonTitle(previous);
      return false;
    }
  }

  function focusNode(nodeId: string | null) {
    if (!nodeId) return;
    const element = document.getElementById(blockId(nodeId));
    if (!element) return;
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    element.classList.remove("pulse-border-once");
    void (element as HTMLElement).offsetWidth;
    element.classList.add("pulse-border-once");
  }

  async function handleExport() {
    const token = ++exportTokenRef.current;
    setExporting(true);
    setExportError(null);
    setDownloadArtifactId(null);
    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}/exports`, { method: "POST" });
      if (!response.ok) throw new Error(`request failed with status ${response.status}`);
      const { artifactId } = (await response.json()) as { artifactId: string };
      while (exportTokenRef.current === token) {
        const poll = await fetch(`/api/artifacts/${artifactId}/download`);
        if (!poll.ok) throw new Error(`request failed with status ${poll.status}`);
        const data = (await poll.json()) as { status: "pending" | "ready" | "failed" };
        if (exportTokenRef.current !== token) return;
        if (data.status === "ready") {
          setDownloadArtifactId(artifactId);
          setExporting(false);
          triggerBrowserDownload(buildArtifactDownloadHref(artifactId));
          return;
        }
        if (data.status === "failed") {
          setExportError("Xuất Word thất bại. Vui lòng thử lại.");
          setExporting(false);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } catch {
      if (exportTokenRef.current === token) {
        setExportError("Chức năng xuất Word chưa sẵn sàng. Vui lòng thử lại sau.");
        setExporting(false);
      }
    }
  }

  const issuesByNode = useMemo(() => {
    const map: Record<string, FormReviewIssue[]> = {};
    if (review.status !== "ready") return map;
    for (const issue of review.review.issues) {
      if (issue.source !== "ai" || !issue.nodeId) continue;
      (map[issue.nodeId] ??= []).push(issue);
    }
    return map;
  }, [review]);
  const tones = useMemo(() => buildNodeTones(content.nodes, issuesByNode), [content.nodes, issuesByNode]);
  const outline = useMemo(() => buildDocOutline(content.nodes), [content.nodes]);
  const { metadata } = content;
  const assist: AssistProps = { suggestions, onSuggest: handleSuggest, onDismiss: handleDismiss, issuesByNode };

  return (
    <LessonMediaContext.Provider value={{ formId }}>
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-canvas-300 bg-white px-5 py-4 shadow-sm">
        <div className="min-w-0">
          <Link href="/lessons" className="text-xs text-ink-500 hover:text-ink-800">← Kho giáo án</Link>
          <TitleEditor title={lessonTitle} onRename={handleRename} />
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-500">
            <span>{metadata.subject} · Lớp {metadata.grade}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Theo form: {content.form.name}</span>
            </span>
            <span aria-hidden="true">·</span>
            <SaveIndicator status={status} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReview}
            disabled={review.status === "loading"}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {review.status === "loading" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {review.status === "loading" ? "AI đang chấm…" : "AI chấm & góp ý"}
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-canvas-300 bg-white px-4 py-2 text-sm font-medium text-ink-900 transition hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            {exporting ? "Đang xuất…" : "Xuất Word"}
          </button>
          <div role="tablist" aria-label="Chế độ xem" className="inline-flex rounded-lg border border-canvas-300 bg-canvas-100 p-1">
            {([
              { value: "edit", label: "Soạn", icon: Pencil },
              { value: "read", label: "Xem trước", icon: Eye },
            ] as const).map((option) => (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={mode === option.value}
                onClick={() => setMode(option.value)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  mode === option.value ? "bg-white text-brand-600 shadow-sm" : "text-ink-700 hover:text-ink-900"
                }`}
              >
                <option.icon className="h-4 w-4" aria-hidden="true" />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {exportError ? <p role="alert" className="text-xs text-[#de4c4c]">{exportError}</p> : null}
      {downloadArtifactId && !exporting && !exportError ? (
        <p aria-live="polite" className="flex items-center gap-2 text-xs text-[#16a668]">
          <span>Đã xuất</span>
          <a href={buildArtifactDownloadHref(downloadArtifactId)} download className="font-medium text-brand-700 underline underline-offset-2">Tải xuống</a>
        </p>
      ) : null}
      {rubricError ? <p role="alert" className="text-xs text-[#de4c4c]">{rubricError}</p> : null}

      {lessonStatus === "failed" ? (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          AI chưa điền được nháp cho giáo án này (không trừ lượt). Bạn có thể tự soạn ngay bên dưới.
        </p>
      ) : null}

      {conflict ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-5 py-3">
          <p className="text-sm text-red-700">
            Giáo án đã được cập nhật ở nơi khác. Nội dung chỉnh sửa gần đây nhất có thể chưa được lưu — hãy tải lại trang để xem bản mới nhất.
          </p>
          <button type="button" onClick={() => window.location.reload()} className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700">
            Tải lại trang
          </button>
        </div>
      ) : null}

      {mode === "read" ? (
        <article className="mx-auto w-full max-w-4xl rounded-2xl border border-canvas-300 bg-white p-6 shadow-sm md:p-10">
          {content.nodes.map((node) => <PreviewNode key={node.id} node={node} depth={0} />)}
        </article>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[210px_minmax(0,1fr)_360px]">
          <aside className="hidden xl:sticky xl:top-6 xl:block">
            <nav aria-label="Mục lục giáo án" className="rounded-2xl border border-canvas-300 bg-white p-3 shadow-sm">
              <h2 className="px-2 text-[11px] font-bold uppercase tracking-[0.09em] text-ink-500">Mục lục</h2>
              {outline.length === 0 ? <p className="px-2 pt-2 text-xs text-ink-500">Form không có mục lớn.</p> : null}
              <ul className="mt-2 flex flex-col gap-0.5">
                {outline.map((entry) => {
                  const tone = tones[entry.id] ?? "ok";
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        onClick={() => focusNode(entry.id)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] leading-5 transition hover:bg-canvas-100 ${entry.indent ? "pl-4 text-ink-600" : "font-semibold text-ink-800"}`}
                      >
                        <span className="min-w-0">{entry.label}</span>
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`}
                          title={tone === "bad" ? "Có lỗi cần sửa" : tone === "warn" ? "Còn trống hoặc có góp ý" : "Ổn"}
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </aside>

          <main className="min-w-0 rounded-2xl border border-canvas-300 bg-white px-3 py-5 shadow-sm md:px-7 md:py-7">
            <div className="flex flex-col gap-1">
              {content.nodes.map((node, index) => (
                <EditNode
                  key={node.id}
                  node={node}
                  path={["nodes", index]}
                  depth={0}
                  onChange={setBlock}
                  onNodes={replaceNodes}
                  assist={assist}
                />
              ))}
            </div>
          </main>

          <aside className="lg:sticky lg:top-6">
            <QualityPanel
              content={content}
              rubrics={rubrics}
              rubricRef={rubricRef}
              onChangeRubric={handleChangeRubric}
              savingRubric={savingRubric}
              review={review}
              onRunReview={handleReview}
              onFocus={focusNode}
            />
          </aside>
        </div>
      )}
    </div>
    </LessonMediaContext.Provider>
  );
}

/** Tên giáo án ngay trên đầu trang, sửa tại chỗ: bấm vào, gõ, Enter hoặc bấm ra ngoài là lưu. */
function TitleEditor({ title, onRename }: { title: string; onRename: (title: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState(title);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  useEffect(() => setDraft(title), [title]);

  async function commit() {
    const next = draft.trim().slice(0, 300);
    if (!next) {
      setDraft(title);
      return;
    }
    if (next === title) return;
    setState("saving");
    const ok = await onRename(next);
    setState(ok ? "saved" : "error");
    if (!ok) setDraft(title);
  }

  return (
    <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="lesson-title">Tên giáo án</label>
      <input
        id="lesson-title"
        value={draft}
        maxLength={300}
        onChange={(event) => { setDraft(event.target.value); setState("idle"); }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") { setDraft(title); event.currentTarget.blur(); }
        }}
        title="Bấm để đổi tên giáo án"
        className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-xl font-bold text-ink-900 outline-none transition hover:border-canvas-300 focus-visible:border-brand-400 focus-visible:bg-white md:min-w-[28rem] md:text-[22px]"
      />
      <Pencil className="h-4 w-4 shrink-0 text-ink-400" aria-hidden="true" />
      {state === "saving" ? <span className="text-xs text-ink-500">Đang lưu tên…</span> : null}
      {state === "saved" ? <span className="text-xs text-emerald-700">Đã đổi tên</span> : null}
      {state === "error" ? <span role="alert" className="text-xs text-rose-700">Chưa đổi được tên, thử lại nhé</span> : null}
    </div>
  );
}

function SuggestButton({ nodeId, assist }: { nodeId: string; assist: AssistProps }) {
  const loading = assist.suggestions[nodeId]?.status === "loading";
  return (
    <button type="button" onClick={() => assist.onSuggest(nodeId)} disabled={loading} className={AI_BUTTON}>
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
      {loading ? "AI đang gợi ý…" : "AI gợi ý"}
    </button>
  );
}

/** Nhãn ngay đầu ô: số góp ý của AI tại ô đó, hoặc "Còn trống". */
function SlotFlags({ node, issues }: { node: LessonFormNode; issues: readonly FormReviewIssue[] }) {
  if (issues.length > 0) {
    const bad = issues.some((issue) => issue.severity === "error");
    return (
      <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${bad ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>
        {issues.length} góp ý
      </span>
    );
  }
  if (isEmptyNode(node)) return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">Còn trống</span>;
  return null;
}

function Slot({
  id,
  label,
  tone,
  flags,
  action,
  children,
}: {
  id: string;
  label: string;
  tone: SlotTone;
  flags: React.ReactNode;
  action: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div id={blockId(id)} className={`group scroll-mt-24 rounded-xl border px-1 py-2 transition hover:bg-canvas-100 md:px-2 ${SLOT_BORDER[tone]}`}>
      <div className="mb-0.5 flex flex-wrap items-center justify-between gap-2 px-2">
        {label ? <span className="text-[13px] font-bold text-ink-800">{label}</span> : <span />}
        <span className="flex flex-wrap items-center gap-1.5">{flags}{action}</span>
      </div>
      {children}
    </div>
  );
}

function SuggestionCard({
  label,
  state,
  onUse,
  onAppend,
  onDismiss,
  onRetry,
}: {
  label: string;
  state: SuggestionState | undefined;
  onUse: () => void;
  onAppend?: () => void;
  onDismiss: () => void;
  onRetry: () => void;
}) {
  if (!state || state.status === "loading") return null;
  if (state.status === "error") {
    return (
      <div className="mx-2 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
        <span className="flex-1">{state.message}</span>
        <button type="button" onClick={onRetry} className="font-semibold underline underline-offset-2">Thử lại</button>
        <button type="button" onClick={onDismiss} aria-label="Đóng gợi ý" className="rounded p-0.5 hover:bg-red-100"><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
      </div>
    );
  }
  const { suggestion } = state;
  return (
    <div className="mx-2 mt-2 overflow-hidden rounded-xl border border-violet-200 bg-violet-50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-200 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-violet-800">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          AI gợi ý{label ? ` cho “${label}”` : ""}
        </span>
        <span className="text-[11px] text-ink-500">{suggestion.note || "Bạn quyết định dùng hay không"}</span>
      </div>
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <span className="text-[10px] font-bold uppercase tracking-[0.07em] text-ink-500">
          {suggestion.kind === "field" ? "Nội dung AI đề xuất" : "Bảng AI đề xuất"}
        </span>
        {suggestion.kind === "field" ? (
          <div className="rounded-lg border border-violet-100 bg-white px-3 py-2 text-[13.5px] leading-6 text-ink-900">
            {suggestion.text.split("\n").map((line, index) => <p key={index}>{line ? <MathText value={line} /> : " "}</p>)}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <tbody>
                {suggestion.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => <td key={cellIndex} className="whitespace-pre-wrap border border-violet-200 bg-white px-2 py-1 align-top">{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        <button type="button" onClick={onUse} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700">
          Đồng ý, để AI sửa mục này
        </button>
        {onAppend ? (
          <button type="button" onClick={onAppend} className="rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100">
            Chèn thêm vào cuối
          </button>
        ) : null}
        <button type="button" onClick={onDismiss} className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-600 hover:bg-white">
          Bỏ qua, tôi tự sửa
        </button>
      </div>
    </div>
  );
}

/** Rows to store when a table suggestion is used: fixed rows keep their ids and labels. */
function rowsFromSuggestion(table: LessonFormTable, suggested: string[][]) {
  const fixed = table.rows.some((row) => row.label !== null) || !table.allowAddRows;
  if (fixed) {
    return table.rows.map((row, index) => ({ ...row, cells: table.columns.map((_, cell) => suggested[index]?.[cell] ?? row.cells[cell] ?? "") }));
  }
  return suggested.map((cells, index) => ({ ...(table.rows[index] ?? createTableRow(table)), label: null, cells }));
}

/** Cột thời gian ("Tg thực", "Thời gian") chỉ chứa vài ký tự: để hẹp và căn giữa. */
function isTimeColumn(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  return /^tg(\s|$)/.test(normalized) || normalized.startsWith("thời gian");
}

function EditNode({
  node,
  path,
  depth,
  onChange,
  onNodes,
  assist,
}: {
  node: LessonFormNode;
  path: BlockPath;
  depth: number;
  onChange: (path: BlockPath, value: unknown) => void;
  onNodes: (update: (nodes: LessonFormNode[]) => LessonFormNode[]) => void;
  assist: AssistProps;
}) {
  if (node.kind === "section") {
    const children = node.children.map((child, index) => (
      <EditNode key={child.id} node={child} path={[...path, "children", index]} depth={depth + 1} onChange={onChange} onNodes={onNodes} assist={assist} />
    ));
    if (depth === 0) {
      return (
        <section id={blockId(node.id)} className="mt-7 scroll-mt-24 first:mt-0">
          <h2 className="mx-2 mb-3 border-b-2 border-brand-100 pb-2 text-[15px] font-bold uppercase tracking-wide text-brand-700">{node.title}</h2>
          <div className="flex flex-col gap-1">{children}</div>
        </section>
      );
    }
    return (
      <div id={blockId(node.id)} className="mt-4 scroll-mt-24 first:mt-0">
        <h3 className="mx-2 mb-2 text-[14px] font-bold text-ink-900">{node.title}</h3>
        <div className="flex flex-col gap-1">{children}</div>
      </div>
    );
  }

  if (node.kind === "field") {
    const placeholder = node.hint ? `Gợi ý từ mẫu: ${node.hint}` : "Nhập nội dung…";
    const label = node.label || "Nội dung";
    const issues = assist.issuesByNode[node.id] ?? [];
    const state = assist.suggestions[node.id];
    const control = node.multiline ? (
      <MathAwareText
        aria-label={label}
        value={node.value}
        placeholder={placeholder}
        onChange={(value) => onChange([...path, "value"], value)}
        className={DOC_TEXT}
      />
    ) : (
      <input
        aria-label={label}
        value={node.value}
        placeholder={placeholder}
        onChange={(event) => onChange([...path, "value"], event.target.value)}
        className={DOC_TEXT}
      />
    );
    return (
      <Slot
        id={node.id}
        label={node.label}
        tone={toneOf(issues)}
        flags={<SlotFlags node={node} issues={issues} />}
        action={node.multiline ? <SuggestButton nodeId={node.id} assist={assist} /> : null}
      >
        {control}
        {node.hint && node.value.trim() ? <p className="px-2 text-[11.5px] italic text-ink-400">Form gợi ý: {node.hint}</p> : null}
        <SuggestionCard
          label={label}
          state={state}
          onUse={() => {
            if (state?.status === "ready" && state.suggestion.kind === "field") onChange([...path, "value"], state.suggestion.text);
            assist.onDismiss(node.id);
          }}
          onAppend={() => {
            if (state?.status === "ready" && state.suggestion.kind === "field") {
              onChange([...path, "value"], node.value.trim() ? `${node.value.trimEnd()}\n${state.suggestion.text}` : state.suggestion.text);
            }
            assist.onDismiss(node.id);
          }}
          onDismiss={() => assist.onDismiss(node.id)}
          onRetry={() => assist.onSuggest(node.id)}
        />
      </Slot>
    );
  }

  if (node.kind === "table") {
    const hasRowLabels = node.rows.some((row) => row.label !== null);
    const titled = node.columns.some((column) => column.title.trim());
    // Bảng thông tin đầu giáo án (Lớp | 7 | Tên bài học | …): ô nhãn và ô giá trị xen kẽ.
    const infoTable = !titled && !node.allowAddRows;
    const removable = node.allowAddRows && node.rows.length > 1;
    const issues = assist.issuesByNode[node.id] ?? [];
    const state = assist.suggestions[node.id];
    return (
      <Slot
        id={node.id}
        label={node.label}
        tone={toneOf(issues)}
        flags={<SlotFlags node={node} issues={issues} />}
        action={infoTable ? null : <SuggestButton nodeId={node.id} assist={assist} />}
      >
        <div className="overflow-x-auto px-1">
          <table className={`w-full border-collapse bg-white text-[13.5px] ${infoTable ? "min-w-[640px]" : "min-w-[520px]"}`}>
            {titled ? (
              <thead>
                <tr>
                  {hasRowLabels ? <th className="w-40 border border-canvas-300 bg-canvas-100 px-2 py-1.5" /> : null}
                  {node.columns.map((column) => (
                    <th
                      key={column.id}
                      className={`border border-canvas-300 bg-canvas-100 px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-ink-600 ${isTimeColumn(column.title) ? "w-20" : ""}`}
                    >
                      {column.title}
                    </th>
                  ))}
                  {removable ? <th className="w-8 border border-canvas-300 bg-canvas-100" /> : null}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {node.rows.map((row, rowIndex) => (
                <tr key={row.id}>
                  {hasRowLabels ? <th scope="row" className="border border-canvas-300 bg-canvas-100 px-2 py-1.5 text-left align-top text-xs font-semibold text-ink-700">{row.label}</th> : null}
                  {row.cells.map((cell, cellIndex) => {
                    const column = node.columns[cellIndex];
                    const aria = `${column?.title || (infoTable ? "Thông tin" : "Ô")} — hàng ${rowIndex + 1}`;
                    const labelCell = infoTable && cellIndex % 2 === 0;
                    const onCell = (value: string) => onChange([...path, "rows", rowIndex, "cells", cellIndex], value);
                    return (
                      <td key={column?.id ?? cellIndex} className={`border border-canvas-300 p-0.5 align-top ${labelCell ? "w-px whitespace-nowrap bg-canvas-100" : ""}`}>
                        {column && isTimeColumn(column.title) ? (
                          <input
                            aria-label={aria}
                            value={cell}
                            placeholder="—"
                            onChange={(event) => onCell(event.target.value)}
                            className="block w-full rounded border border-dashed border-canvas-300 bg-transparent px-1 py-1 text-center text-[13px] text-ink-900 outline-none focus-visible:border-solid focus-visible:border-brand-400"
                          />
                        ) : (
                          <MathAwareText
                            compact
                            aria-label={aria}
                            value={cell}
                            placeholder={column?.hint ? `Gợi ý: ${column.hint}` : ""}
                            onChange={onCell}
                            className={`${CELL_TEXT} ${infoTable ? (labelCell ? "min-w-[5.5rem] font-semibold text-ink-600" : "min-w-[7rem]") : ""}`}
                          />
                        )}
                      </td>
                    );
                  })}
                  {removable ? (
                    <td className="border border-canvas-300 p-1 align-top">
                      <button
                        type="button"
                        aria-label={`Xoá hàng ${rowIndex + 1}`}
                        onClick={() => onNodes((nodes) => removeTableRow(nodes, node.id, row.id))}
                        className="rounded p-1 text-ink-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {node.allowAddRows ? (
          <button
            type="button"
            onClick={() => onNodes((nodes) => addTableRow(nodes, node.id))}
            className="ml-2 mt-2 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-canvas-300 px-3 py-1 text-xs font-medium text-ink-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Thêm hàng
          </button>
        ) : null}
        <SuggestionCard
          label={node.label}
          state={state}
          onUse={() => {
            if (state?.status === "ready" && state.suggestion.kind === "table") onChange([...path, "rows"], rowsFromSuggestion(node, state.suggestion.rows));
            assist.onDismiss(node.id);
          }}
          onDismiss={() => assist.onDismiss(node.id)}
          onRetry={() => assist.onSuggest(node.id)}
        />
      </Slot>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-3">
      {node.items.map((item, itemIndex) => (
        <section key={item.id} id={blockId(item.id)} className="scroll-mt-24 rounded-2xl border border-canvas-300 p-2 md:p-3">
          <div className="mb-1 flex items-center gap-2 border-b border-canvas-200 pb-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">{itemIndex + 1}</span>
            <input
              aria-label={`Tiêu đề ${node.itemLabel} ${itemIndex + 1}`}
              value={item.title}
              onChange={(event) => onChange([...path, "items", itemIndex, "title"], event.target.value)}
              className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-[15px] font-bold text-ink-900 outline-none transition hover:border-canvas-300 focus-visible:border-brand-400 focus-visible:bg-white"
            />
            <button
              type="button"
              disabled={node.items.length <= 1}
              title={node.items.length <= 1 ? `Cần ít nhất một ${node.itemLabel.toLowerCase()}` : undefined}
              aria-label={`Xoá ${item.title}`}
              onClick={() => onNodes((nodes) => removeRepeatItem(nodes, node.id, item.id))}
              className="shrink-0 rounded-md p-1.5 text-ink-400 transition hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-col gap-1">
            {item.children.map((child, childIndex) => (
              <EditNode
                key={child.id}
                node={child}
                path={[...path, "items", itemIndex, "children", childIndex]}
                depth={depth + 1}
                onChange={onChange}
                onNodes={onNodes}
                assist={assist}
              />
            ))}
          </div>
        </section>
      ))}
      <button
        type="button"
        onClick={() => onNodes((nodes) => addRepeatItem(nodes, node.id, node.items.length))}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-canvas-300 px-3 py-2 text-sm font-medium text-ink-600 transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Thêm {node.itemLabel.toLowerCase()}
      </button>
    </div>
  );
}

function PreviewText({ value }: { value: string }) {
  if (!value.trim()) return <p className="text-sm italic text-ink-400">(chưa soạn)</p>;
  return (
    <>
      {value.split("\n").map((line, index) => (
        <p key={index} className="text-[15px] leading-7 text-ink-900">
          {line ? <MathText value={line} /> : " "}
        </p>
      ))}
    </>
  );
}

function PreviewNode({ node, depth }: { node: LessonFormNode; depth: number }) {
  if (node.kind === "section") {
    return (
      <div className="mt-4 first:mt-0">
        {depth === 0
          ? <h2 className="mb-2 text-base font-bold uppercase text-ink-900">{node.title}</h2>
          : <h3 className="mb-1.5 text-[15px] font-semibold text-ink-900">{node.title}</h3>}
        <div className="flex flex-col gap-2">
          {node.children.map((child) => <PreviewNode key={child.id} node={child} depth={depth + 1} />)}
        </div>
      </div>
    );
  }
  if (node.kind === "field") {
    if (!node.multiline && node.label) {
      return <p className="text-[15px] leading-7 text-ink-900"><span className="font-semibold">{node.label}:</span> <MathText value={node.value} /></p>;
    }
    return (
      <div>
        {node.label ? <p className="text-[15px] font-semibold leading-7 text-ink-900">{node.label}</p> : null}
        <PreviewText value={node.value} />
      </div>
    );
  }
  if (node.kind === "table") {
    const hasRowLabels = node.rows.some((row) => row.label !== null);
    const titled = node.columns.some((column) => column.title.trim());
    return (
      <div className="flex flex-col gap-1">
        {node.label ? <p className="text-[15px] font-semibold text-ink-900">{node.label}</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            {titled ? (
              <thead>
                <tr>
                  {hasRowLabels ? <th className="border border-ink-300 px-2 py-1" /> : null}
                  {node.columns.map((column) => <th key={column.id} className="border border-ink-300 px-2 py-1 text-left font-semibold">{column.title}</th>)}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {node.rows.map((row) => (
                <tr key={row.id}>
                  {hasRowLabels ? <th scope="row" className="border border-ink-300 px-2 py-1 text-left align-top font-semibold">{row.label}</th> : null}
                  {row.cells.map((cell, index) => (
                    <td key={index} className="border border-ink-300 px-2 py-1 align-top">
                      {cell.split("\n").map((line, lineIndex) => <p key={lineIndex}>{line ? <MathText value={line} /> : " "}</p>)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {node.items.map((item) => (
        <div key={item.id}>
          <h3 className="mb-1.5 text-[15px] font-semibold text-ink-900">{item.title}</h3>
          <div className="flex flex-col gap-2">
            {item.children.map((child) => <PreviewNode key={child.id} node={child} depth={depth + 1} />)}
          </div>
        </div>
      ))}
    </div>
  );
}
