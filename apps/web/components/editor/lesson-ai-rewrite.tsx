"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Sparkles, X } from "../ui/icons.js";

const POLL_INTERVAL_MS = 1_500;
const POLL_DEADLINE_MS = 6 * 60 * 1_000;
const MAX_POLL_BACKOFF_MS = 15_000;
const MAX_INSTRUCTION_LENGTH = 2_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FOCUSABLE_SELECTOR = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

type ActiveKind = "queued" | "generating" | "validating";

type RewriteUiState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: ActiveKind; runId: string }
  | { kind: "failed"; message: string }
  | { kind: "completed" };

interface RewriteJobStatus {
  status?: string;
  stage?: string;
  errorCode?: string;
}

interface StartRewriteResponse {
  jobId?: string;
  statusUrl?: string;
  error?: unknown;
}

export interface LessonAiRewriteProps {
  lessonPlanId: string;
  expectedRevision: number;
  initialRunId: string | null;
  /** Rewrite cannot start until the canonical autosave revision is durable. */
  disabled: boolean;
  onCompleted: () => void;
  onActiveChange?: (active: boolean) => void;
  /** Lets the parent keep a run alive when responsive layout moves this control. */
  onRunChange?: (runId: string | null) => void;
}

function activeKind(status: string | undefined): ActiveKind | null {
  if (status === "queued") return "queued";
  // The durable run uses these intermediate stages before it reaches model
  // generation. They are honest active work, but share the composing UI.
  if (status === "retrieving" || status === "planning" || status === "generating") return "generating";
  if (status === "validating") return "validating";
  return null;
}

function progressLabel(kind: ActiveKind): string {
  if (kind === "queued") return "Đang chờ lượt…";
  if (kind === "generating") return "AI đang soạn lại nội dung…";
  return "AI đang kiểm tra nội dung…";
}

function isBusy(state: RewriteUiState): boolean {
  return state.kind === "submitting" || isActive(state);
}

function errorMessage(code: string | undefined): string {
  switch (code) {
    case "quota_exhausted":
      return "Quota AI đã hết. Vui lòng thử lại vào kỳ tiếp theo.";
    case "revision_conflict":
      return "Giáo án đã thay đổi. Vui lòng tải lại trang trước khi yêu cầu AI sửa lại.";
    case "provider_unavailable":
    case "timeout":
    case "rate_limited":
    case "ai_unavailable":
      return "Dịch vụ AI đang tạm gián đoạn. Vui lòng thử lại sau.";
    case "membership_required":
    case "not_found":
    case "unauthorized":
    case "forbidden":
      return "Bạn không còn quyền chỉnh sửa giáo án này.";
    case "invalid_request":
      return "Yêu cầu chỉnh sửa chưa hợp lệ. Vui lòng kiểm tra lại nội dung.";
    default:
      return "Chưa thể soạn lại giáo án lúc này. Vui lòng thử lại sau.";
  }
}

/** The billing route returns `{ error: { code } }`, while job status is flat. */
function safeErrorCode(value: unknown): string | undefined {
  const raw = typeof value === "string"
    ? value
    : value && typeof value === "object" && typeof (value as { code?: unknown }).code === "string"
      ? (value as { code: string }).code
      : undefined;
  return raw?.toLowerCase();
}

function canonicalRunId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

function pollUrl(runId: string): string {
  return `/api/jobs/${runId}`;
}

function nextPollBackoff(currentMs: number): number {
  return Math.min(Math.max(POLL_INTERVAL_MS, currentMs * 2), MAX_POLL_BACKOFF_MS);
}

/** Returns false on cancellation, and clears its timer promptly on abort. */
function delay(milliseconds: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => finish(true), milliseconds);
    const onAbort = () => finish(false);
    function finish(result: boolean) {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isActive(state: RewriteUiState): state is Extract<RewriteUiState, { kind: ActiveKind }> {
  return state.kind === "queued" || state.kind === "generating" || state.kind === "validating";
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload = await response.json();
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function BodyPortal({ children }: { children: React.ReactNode }) {
  return typeof document === "undefined" ? <>{children}</> : createPortal(children, document.body);
}

/**
 * Starts one durable, server-side lesson rewrite and observes it through the
 * RLS-protected status endpoint. It never retries POST automatically: after
 * an ambiguous response, an explicit teacher retry reuses the same action
 * UUID, while background polling retries only the idempotent GET request.
 */
export function LessonAiRewrite({
  lessonPlanId,
  expectedRevision,
  initialRunId,
  disabled,
  onCompleted,
  onActiveChange,
  onRunChange,
}: LessonAiRewriteProps) {
  const [instruction, setInstruction] = useState("");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<RewriteUiState>({ kind: "idle" });
  const actionRef = useRef(0);
  const submitActionRef = useRef<{ fingerprint: string; idempotencyKey: string } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;

  const stopAction = useCallback(() => {
    actionRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  const restoreTriggerFocus = useCallback(() => {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      triggerRef.current?.focus();
    }, 0);
  }, []);

  const poll = useCallback(async (runId: string, action: number, controller: AbortController) => {
    const deadline = Date.now() + POLL_DEADLINE_MS;
    let waitMs = POLL_INTERVAL_MS;

    while (actionRef.current === action && !controller.signal.aborted) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      if (!await delay(Math.min(waitMs, remainingMs), controller.signal)) return;
      if (actionRef.current !== action || controller.signal.aborted) return;
      if (Date.now() >= deadline) break;

      try {
        const response = await fetch(pollUrl(runId), { method: "GET", credentials: "same-origin", signal: controller.signal });
        if (response.status === 429 || response.status >= 500) {
          waitMs = nextPollBackoff(waitMs);
          continue;
        }
        const payload = await readJson(response) as RewriteJobStatus & { error?: unknown };
        if (actionRef.current !== action || controller.signal.aborted) return;
        if (!response.ok) {
          setState({ kind: "failed", message: errorMessage(safeErrorCode(payload.errorCode ?? payload.error)) });
          onRunChange?.(null);
          setOpen(true);
          return;
        }

        if (payload.status === "completed") {
          setState({ kind: "completed" });
          onRunChange?.(null);
          onCompletedRef.current();
          window.location.reload();
          return;
        }
        if (payload.status === "failed" || payload.status === "cancelled") {
          setState({ kind: "failed", message: errorMessage(safeErrorCode(payload.errorCode)) });
          onRunChange?.(null);
          setOpen(true);
          return;
        }
        // `status` is the durable lifecycle and remains `queued` while the
        // worker advances the finer-grained `stage`. Terminal status always
        // wins; active progress is derived from stage with a legacy fallback.
        const nextKind = activeKind(payload.stage ?? payload.status);
        if (nextKind) {
          setState({ kind: nextKind, runId });
          waitMs = POLL_INTERVAL_MS;
          continue;
        }
        setState({ kind: "failed", message: "Chưa thể kiểm tra tiến trình AI. Vui lòng thử lại sau." });
        onRunChange?.(null);
        setOpen(true);
        return;
      } catch {
        if (controller.signal.aborted || actionRef.current !== action) return;
        // Network failures are retried as GET only, with bounded backoff.
        waitMs = nextPollBackoff(waitMs);
      }
    }

    if (actionRef.current === action && !controller.signal.aborted) {
      setState({ kind: "failed", message: "Chưa thể kiểm tra tiến trình AI. Vui lòng thử lại sau." });
      onRunChange?.(null);
      setOpen(true);
    }
  }, [onRunChange]);

  const beginPolling = useCallback((runId: string) => {
    stopAction();
    const action = ++actionRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "queued", runId });
    void poll(runId, action, controller);
  }, [poll, stopAction]);

  useEffect(() => {
    if (initialRunId) {
      const runId = canonicalRunId(initialRunId);
      if (runId) beginPolling(runId);
      else setState({ kind: "failed", message: "Không thể khôi phục tiến trình AI. Vui lòng thử lại sau." });
    }
    return () => {
      stopAction();
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    };
  }, [beginPolling, initialRunId, stopAction]);

  useEffect(() => {
    onActiveChange?.(isBusy(state));
  }, [onActiveChange, state]);

  useEffect(() => {
    if (!open) return;
    const handleDialogKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isBusy(state)) return;
        setOpen(false);
        restoreTriggerFocus();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((element) => element.getAttribute("aria-hidden") !== "true" && element.tabIndex >= 0);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleDialogKey);
    return () => document.removeEventListener("keydown", handleDialogKey);
  }, [open, restoreTriggerFocus, state]);

  const trimmedInstruction = instruction.trim();
  const canSubmit = !disabled && !isBusy(state) && trimmedInstruction.length > 0 && trimmedInstruction.length <= MAX_INSTRUCTION_LENGTH;

  const closePrompt = useCallback(() => {
    if (isBusy(state)) return;
    setOpen(false);
    restoreTriggerFocus();
  }, [restoreTriggerFocus, state]);

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    const action = ++actionRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ kind: "submitting" });
    const body = { instruction: trimmedInstruction, expectedRevision };
    const fingerprint = JSON.stringify(body);
    const pendingAction = submitActionRef.current?.fingerprint === fingerprint
      ? submitActionRef.current
      : { fingerprint, idempotencyKey: crypto.randomUUID() };
    submitActionRef.current = pendingAction;

    try {
      const response = await fetch(`/api/lesson-plans/${lessonPlanId}/ai-rewrite`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": pendingAction.idempotencyKey,
        },
        body: fingerprint,
        signal: controller.signal,
      });
      const payload = await readJson(response) as StartRewriteResponse;
      if (actionRef.current !== action || controller.signal.aborted) return;
      const runId = canonicalRunId(payload.jobId);
      if (!response.ok || !runId) {
        // A definitive 4xx did not leave an ambiguous server commit. Network,
        // 5xx and malformed-success responses retain the same action UUID so
        // an explicit retry reconciles the original reservation/run.
        if (!response.ok && response.status < 500) submitActionRef.current = null;
        setState({ kind: "failed", message: errorMessage(safeErrorCode(payload.error)) });
        return;
      }

      submitActionRef.current = null;
      setState({ kind: "queued", runId });
      onRunChange?.(runId);
      void poll(runId, action, controller);
    } catch {
      if (actionRef.current === action && !controller.signal.aborted) {
        setState({ kind: "failed", message: "Không thể kết nối đến máy chủ. Vui lòng thử lại." });
      }
    }
  }, [canSubmit, expectedRevision, lessonPlanId, onRunChange, poll, trimmedInstruction]);

  const showDialog = open;
  const statusText = state.kind === "submitting" ? "Đang gửi yêu cầu…" : isActive(state) ? progressLabel(state.kind) : null;

  return (
    <div className="flex flex-col gap-2">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled || isBusy(state)}
        title={disabled ? "Đợi các thay đổi hiện tại được lưu trước khi yêu cầu AI sửa lại." : undefined}
        onClick={() => { setOpen(true); }}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Nội dung chưa ổn? AI sửa lại
      </button>

      {statusText ? (
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-ink-600">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin text-brand-600" aria-hidden="true" />
          {statusText}
        </p>
      ) : null}

      {showDialog ? (
        <BodyPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-ink-900/40 p-3 sm:p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closePrompt(); }}>
            <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="AI sửa lại nội dung" className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-y-auto rounded-2xl border border-canvas-300 bg-canvas-50 p-5 shadow-2xl sm:max-h-[calc(100dvh-2rem)]" onMouseDown={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-ink-900">AI sửa lại nội dung</h2>
                <p className="mt-1 text-sm text-ink-500">Nêu rõ phần bạn muốn AI điều chỉnh trong giáo án.</p>
              </div>
              <button type="button" onClick={closePrompt} disabled={isBusy(state)} aria-label="Đóng AI sửa lại nội dung" className="rounded-lg p-2 text-ink-500 hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-50">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <label className="mt-5 block text-sm font-medium text-ink-800">
              Bạn muốn AI sửa như thế nào?
              <textarea
                aria-label="Bạn muốn AI sửa như thế nào?"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                disabled={isBusy(state)}
                autoFocus
                rows={5}
                maxLength={MAX_INSTRUCTION_LENGTH + 1}
                placeholder="Ví dụ: Viết phần luyện tập chi tiết hơn, có câu hỏi gợi mở phù hợp học sinh."
                className="mt-2 w-full resize-y rounded-xl border border-canvas-300 bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-canvas-100"
              />
            </label>
            <p className={`mt-1 text-right text-xs ${instruction.length > MAX_INSTRUCTION_LENGTH ? "text-red-600" : "text-ink-500"}`}>
              {instruction.length}/{MAX_INSTRUCTION_LENGTH}
            </p>

            {statusText ? (
              <p aria-hidden="true" className="mt-3 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2.5 text-sm text-brand-800">
                <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
                {statusText}
              </p>
            ) : null}
            {state.kind === "failed" ? <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">{state.message}</p> : null}

            <div className="mt-5 flex justify-end gap-3">
              <button type="button" onClick={closePrompt} disabled={isBusy(state)} className="rounded-lg border border-canvas-300 bg-canvas-50 px-4 py-2 text-sm font-medium text-ink-700 hover:bg-canvas-100 disabled:cursor-not-allowed disabled:opacity-60">Hủy</button>
              <button type="button" onClick={() => void submit()} disabled={!canSubmit} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60">
                {isBusy(state) ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                AI tạo lại nội dung
              </button>
            </div>
            </section>
          </div>
        </BodyPortal>
      ) : null}
    </div>
  );
}
