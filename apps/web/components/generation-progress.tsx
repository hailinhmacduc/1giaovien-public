"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "./ui/card.js";
import { Button } from "./ui/button.js";
import {
  estimateGeneration,
  formatElapsed,
  timestampAtObservation,
  type GenerationEstimate,
} from "../lib/lessons/generation-estimate.js";
import { invalidateToolkitLessons } from "../lib/client-data/invalidation.js";

/** Mirrors `generation_runs.stage`/`.status` — see `apps/web/app/api/jobs/[jobId]/route.ts`. */
type Stage = "queued" | "retrieving" | "planning" | "generating" | "validating" | "completed";
type RunStatus = Stage | "failed" | "cancelled";

interface JobStatusResponse {
  status: RunStatus;
  // The worker also writes "failed"/"cancelled" here on a terminal run, not
  // just one of the six progress stages — so `stage` shares RunStatus's
  // wider type. The component tracks the last real (non-terminal) stage it
  // saw separately, so the step list can still show *where* it stopped.
  stage: RunStatus;
  errorCode?: string;
  createdAt?: string;
  stageUpdatedAt?: string;
}

interface ObservedTiming {
  jobId: string;
  createdAt: string;
  stage?: Stage;
  stageUpdatedAt?: string;
}

/** Decorative context for the progress header. Every field is optional — a
 *  missing value just drops that tile, never blocks the page. */
export interface GenerationMeta {
  subject?: string;
  grade?: string;
  durationMinutes?: number;
}

type StepState = "done" | "active" | "pending" | "error";

const STEP_ORDER: Stage[] = ["queued", "retrieving", "planning", "generating", "validating", "completed"];

interface StepSpec {
  stage: Stage;
  label: string;
  /** Static description of what this phase does — helper copy, not live sub-progress. */
  tasks: string[];
}

const STEPS: StepSpec[] = [
  {
    stage: "queued",
    label: "Chuẩn hoá yêu cầu",
    tasks: ["Phân tích yêu cầu", "Xác định mục tiêu bài học", "Chuẩn hoá dữ liệu đầu vào"],
  },
  {
    stage: "retrieving",
    label: "Tìm nguồn",
    tasks: ["Tìm học liệu liên quan", "Lọc theo chương trình", "Đối chiếu nội dung SGK"],
  },
  {
    stage: "planning",
    label: "Lập dàn ý",
    tasks: ["Xác định bố cục", "Sắp xếp ý chính", "Hoàn thiện dàn ý"],
  },
  {
    stage: "generating",
    label: "Viết giáo án",
    tasks: ["Soạn hoạt động dạy học", "Viết nội dung chi tiết", "Bổ sung ví dụ minh hoạ"],
  },
  {
    stage: "validating",
    label: "Kiểm tra chất lượng",
    tasks: ["Kiểm tra tính chính xác", "Rà soát mạch lạc & sư phạm", "Đề xuất chỉnh sửa"],
  },
  {
    stage: "completed",
    label: "Hoàn tất",
    tasks: ["Hoàn thiện giáo án", "Chuẩn bị tài liệu kèm theo", "Sẵn sàng để chỉnh sửa"],
  },
];

const STATE_LABEL_VI: Record<StepState, string> = {
  done: "Hoàn tất",
  active: "Đang thực hiện",
  pending: "Chờ xử lý",
  error: "Đã dừng",
};

const ERROR_MESSAGES_VI: Record<string, string> = {
  invalid_output: "AI tạo nội dung chưa hợp lệ",
  invalid_sgk_citation: 'Nguồn SGK của bài này chưa đủ dữ liệu đã duyệt; hãy chọn bài SGK khác hoặc chuyển sang "Tự soạn theo mô tả"',
  needs_sgk_source: 'Bài SGK này chưa có nội dung đã duyệt để AI bám theo; hãy chọn bài SGK khác hoặc chuyển sang "Tự soạn theo mô tả". Lượt tạo chưa bị trừ',
  grounding_temporarily_unavailable: "Nguồn SGK đang được kiểm tra nhưng hệ thống dữ liệu tạm gián đoạn; quota chưa bị trừ, vui lòng thử lại",
  source_documents_limit_exceeded: "Nguồn tài liệu quá lớn; hãy chọn phạm vi SGK hẹp hơn",
  rate_limited: "Hệ thống đang bận",
  timeout: "Quá thời gian",
  provider_unavailable: "Dịch vụ AI tạm gián đoạn",
  internal_error: "AI tạm thời không hoàn tất được giáo án; quota sẽ được hoàn lại, bạn có thể thử lại",
  quota_exhausted: "Quota AI đã hết trong kỳ hiện tại",
  // GET /api/jobs/<id> 404s when RLS hides the run — the lesson was deleted
  // (the read policy requires `deleted_at IS NULL`) or it belongs to another
  // account. The 404 branch used to set a bare failed job with no code, so the
  // teacher got the catch-all "Đã có lỗi xảy ra" plus a "Thử lại" that could
  // only fail again.
  job_not_found: "Không tìm thấy tiến trình này — giáo án có thể đã bị xoá hoặc thuộc tài khoản khác",
};
const DEFAULT_ERROR_VI = "Đã có lỗi xảy ra";

export function errorMessageFor(errorCode?: string): string {
  const normalized = errorCode?.toLowerCase();
  if (normalized && normalized in ERROR_MESSAGES_VI) return ERROR_MESSAGES_VI[normalized]!;
  return DEFAULT_ERROR_VI;
}

/** Accepts both normal job errors and the nested billing API error envelope. */
export function extractGenerationErrorCode(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") return error.toLowerCase();
  if (error && typeof error === "object" && !Array.isArray(error)) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code.toLowerCase();
  }
  return undefined;
}

/** True for one of the six real progress stages — false for "failed"/"cancelled". */
function isProgressStage(value: RunStatus): value is Stage {
  return (STEP_ORDER as readonly string[]).includes(value);
}

/**
 * Never fabricates a percentage — state is derived only from the real
 * `status` plus `lastRealStage`, the highest progress stage actually
 * observed. `lastRealStage` (not `status`/`stage` directly) is what locates
 * the step on a terminal run: the worker writes `stage: "failed"` on
 * failure, which isn't one of the six progress stages, so indexing by it
 * directly would make every step fall back to "pending".
 */
function stepStateFor(stepStage: Stage, lastRealStage: Stage, status: RunStatus): StepState {
  if (status === "completed") return "done";

  const stepIndex = STEP_ORDER.indexOf(stepStage);
  const lastRealIndex = STEP_ORDER.indexOf(lastRealStage);

  if (status === "failed" || status === "cancelled") {
    if (stepIndex < lastRealIndex) return "done";
    if (stepIndex === lastRealIndex) return "error";
    return "pending";
  }

  if (stepIndex < lastRealIndex) return "done";
  if (stepIndex === lastRealIndex) return "active";
  return "pending";
}

/**
 * Coarse overall progress, derived transparently from real step states: one
 * whole share per finished step, plus a half-share for the step in flight.
 * It only advances when the observed stage advances, so it never invents a
 * number the backend didn't earn — a failed run freezes at what completed.
 */
function overallPercent(states: StepState[]): number {
  const done = states.filter((s) => s === "done").length;
  if (done === states.length) return 100;
  const active = states.some((s) => s === "active") ? 0.5 : 0;
  return Math.round(((done + active) / states.length) * 100);
}

const POLL_INTERVAL_MS = 1500;

/**
 * Owns starting + polling generation for a lesson draft. Reload-safe: the
 * job id lives in the URL (`?job=`) via `history.replaceState`, and a
 * missing job id is filled in by POSTing `/generate` with a stable
 * idempotency key (`gen:<lessonId>`) so a reload never enqueues a second run.
 */
export function GenerationProgress({
  lessonId,
  initialJobId,
  meta,
}: {
  lessonId: string;
  initialJobId?: string;
  meta?: GenerationMeta;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [jobId, setJobId] = useState<string | undefined>(initialJobId);
  const [job, setJob] = useState<JobStatusResponse | null>(null);
  // Highest real progress stage seen so far. A terminal failed/cancelled
  // status must not overwrite this — it's what the step list uses to show
  // where generation actually stopped.
  const [lastRealStage, setLastRealStage] = useState<Stage>("queued");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [observedTiming, setObservedTiming] = useState<ObservedTiming | null>(null);

  const startedOnMount = useRef(false);

  const beginRun = useCallback(
    async (idempotencyKey: string) => {
      setStarting(true);
      setStartError(null);
      try {
        const response = await fetch(`/api/lesson-plans/${lessonId}/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          const code = extractGenerationErrorCode(body);
          throw new Error(code ?? `request failed with status ${response.status}`);
        }
        const body = (await response.json()) as { jobId: string };

        const url = new URL(window.location.href);
        url.searchParams.set("job", body.jobId);
        window.history.replaceState(null, "", url.toString());

        setJob(null);
        setObservedTiming(null);
        setLastRealStage("queued");
        setJobId(body.jobId);
      } catch (error) {
        const code = error instanceof Error ? error.message.toLowerCase() : undefined;
        setStartError(code && code in ERROR_MESSAGES_VI
          ? errorMessageFor(code)
          : "Không bắt đầu được quá trình soạn giáo án. Vui lòng thử lại.");
      } finally {
        setStarting(false);
      }
    },
    [lessonId],
  );

  // Reload-safe start: only POST /generate when the URL didn't already carry
  // a job id. The idempotency key is stable per lesson, so a re-mount (e.g.
  // React strict-mode double-invoke, or a genuine reload before ?job= landed)
  // dedups server-side instead of enqueuing a duplicate run.
  useEffect(() => {
    if (initialJobId || startedOnMount.current) return;
    startedOnMount.current = true;
    void beginRun(`gen:${lessonId}`);
  }, [initialJobId, lessonId, beginRun]);

  // Poll GET /api/jobs/[jobId] every ~1.5s while jobId is set. Self-stops on
  // a terminal status (completed → navigate away; failed/cancelled → error
  // UI takes over) so it never polls forever.
  useEffect(() => {
    if (!jobId) return;
    const activeJobId = jobId;
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    async function tick() {
      try {
        const response = await fetch(`/api/jobs/${activeJobId}`, { cache: "no-store" });
        if (response.ok) {
          const body = (await response.json()) as JobStatusResponse;
          if (cancelled) return;
          const observedAt = new Date();
          setObservedTiming((previous) => {
            const previousForJob = previous?.jobId === activeJobId ? previous : null;
            const confirmedStage = isProgressStage(body.stage) ? body.stage : undefined;
            return {
              jobId: activeJobId,
              createdAt: previousForJob
                ? previousForJob.createdAt
                : timestampAtObservation(body.createdAt, observedAt),
              stage: confirmedStage ?? previousForJob?.stage,
              stageUpdatedAt: confirmedStage
                ? previousForJob?.stage === confirmedStage
                  ? previousForJob.stageUpdatedAt
                  : timestampAtObservation(body.stageUpdatedAt, observedAt)
                : previousForJob?.stageUpdatedAt,
            };
          });
          setJob(body);
          // Only a real progress stage advances "where we got to" — a
          // terminal failed/cancelled stage must not overwrite it, or the
          // step list would lose track of where generation actually stopped.
          if (isProgressStage(body.stage)) {
            setLastRealStage(body.stage);
          }
          if (body.status === "completed") {
            await invalidateToolkitLessons(queryClient);
            router.push(`/lessons/${lessonId}`);
            return;
          }
          if (body.status === "failed" || body.status === "cancelled") {
            return;
          }
        } else if (response.status === 404) {
          // Stale/foreign ?job= (e.g. reloaded after switching accounts) —
          // stop polling and surface a retry instead of looping forever.
          // lastRealStage is left as-is (whatever was last observed, or the
          // "queued" default if nothing was ever seen).
          if (!cancelled) setJob({ status: "failed", stage: "failed", errorCode: "job_not_found" });
          return;
        }
        // Any other non-ok response is treated as transient — keep polling.
      } catch {
        // Network hiccup — keep polling.
      }
      if (!cancelled) {
        timeoutId = setTimeout(tick, POLL_INTERVAL_MS);
      }
    }

    void tick();

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [jobId, lessonId, queryClient, router]);

  async function handleRetry() {
    setRetrying(true);
    try {
      await beginRun(`gen:${lessonId}:${Date.now()}`);
    } finally {
      setRetrying(false);
    }
  }

  const hasConfirmedJob = job !== null;
  const isTerminalError = job?.status === "failed" || job?.status === "cancelled";
  // A retry can be rejected synchronously by POST /generate (for example a
  // stale draft whose SGK lesson is no longer published) while `job` still
  // points at the previous failed run. Prefer that fresh start error so the
  // user does not keep seeing the old generic terminal message.
  const errorMessage = startError ?? (isTerminalError ? errorMessageFor(job?.errorCode) : null);
  const isMissingRun = startError === null && job?.errorCode === "job_not_found";

  const states = hasConfirmedJob
    ? STEPS.map((step) => stepStateFor(step.stage, lastRealStage, job.status))
    : STEPS.map(() => "pending" as const);
  const isComplete = job?.status === "completed";
  const percent = hasConfirmedJob ? overallPercent(states) : 0;
  const activeIndex = states.findIndex((s) => s === "active");
  const errorIndex = states.findIndex((s) => s === "error");

  const heroTone: HeroTone = errorMessage || isTerminalError ? "error" : isComplete ? "done" : hasConfirmedJob ? "active" : "awaiting";
  const currentStepLabel = isComplete
    ? "Đã hoàn tất"
    : errorIndex >= 0
      ? STEPS[errorIndex]!.label
      : activeIndex >= 0
        ? STEPS[activeIndex]!.label
        : hasConfirmedJob
          ? STEPS[0]!.label
          : "Đang chờ hệ thống xác nhận";
  const timingStage = job && isProgressStage(job.stage) ? job.stage : undefined;

  useEffect(() => {
    if (heroTone !== "active") return;
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, [heroTone]);

  return (
    <div className="flex flex-col gap-6">
      <div className={meta ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}>
        <HeroBanner
          tone={heroTone}
          percent={percent}
          currentStepLabel={currentStepLabel}
          stage={timingStage}
          createdAt={observedTiming && observedTiming.jobId === jobId ? observedTiming.createdAt : undefined}
          stageUpdatedAt={observedTiming && observedTiming.jobId === jobId && observedTiming.stage === timingStage
            ? observedTiming.stageUpdatedAt
            : undefined}
          now={now}
        />
        {meta && <MetaCard meta={meta} />}
      </div>

      <Card className="overflow-hidden">
        <Stepper states={states} />
        <ol
          aria-label="Tiến trình soạn giáo án"
          className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
        >
          {STEPS.map((step, index) => (
            <StepCard
              key={step.stage}
              index={index}
              step={step}
              state={states[index]!}
              stageUpdatedAt={observedTiming && observedTiming.jobId === jobId && observedTiming.stage === step.stage
                ? observedTiming.stageUpdatedAt
                : undefined}
              now={now}
            />
          ))}
        </ol>
      </Card>

      {errorMessage ? (
        <Card className="border-red-200 bg-red-50">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600"
            >
              <AlertIcon className="h-4 w-4" />
            </span>
            <div className="flex-1">
              <p role="alert" className="text-sm font-semibold text-red-700">
                {errorMessage}
              </p>
              <p className="mt-1 text-sm text-red-600/80">
                {isMissingRun
                  ? "Tiến trình này không còn nữa nên không thể chạy lại từ đây."
                  : "Tiến trình đã được lưu. Bạn có thể thử lại mà không mất dữ liệu đã xử lý."}
              </p>
              <div className="mt-3">
                {isMissingRun ? (
                  <Link
                    href="/lessons"
                    className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600"
                  >
                    Về Kho giáo án
                  </Link>
                ) : (
                  <Button type="button" onClick={handleRetry} disabled={retrying || starting}>
                    {retrying || starting ? "Đang thử lại..." : "Thử lại"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-brand-100 bg-brand-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-600"
            >
              <InfoIcon className="h-4 w-4" />
            </span>
            <p className="text-sm text-ink-700">
              Vui lòng giữ màn hình này mở — khi AI hoàn tất, tab này sẽ tự chuyển sang trình soạn. Nếu cần làm việc
              khác, hãy mở ở tab mới.
            </p>
          </div>
          <p className="pl-11 text-xs text-ink-500 sm:pl-0 sm:text-right">
            Sau khi xong: tạo phiếu bài tập và slide bài giảng từ giáo án.
          </p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Hero                                                                */
/* ------------------------------------------------------------------ */

type HeroTone = "awaiting" | "active" | "done" | "error";

const HERO_STATUS_LABEL: Record<HeroTone, string> = {
  awaiting: "Đang chờ xác nhận",
  active: "Đang xử lý",
  done: "Hoàn tất",
  error: "Đã dừng",
};

/**
 * The headline, blurb and background used to be hard-coded to the "đang chạy"
 * case while only the status pill and the ring read `tone`. Reopening a run
 * that had stopped therefore showed a cheerful blue "AI đang soạn giáo án cho
 * bạn ✨ — quá trình này có thể mất vài phút" above a red "Đã dừng" chip, with
 * the real reason pushed below the fold. The banner now says the same thing as
 * the rest of the screen.
 */
const HERO_COPY: Record<HeroTone, { title: string; blurb: string; background: string }> = {
  awaiting: {
    title: "Đang chuẩn bị soạn giáo án",
    blurb: "Hệ thống đang xác nhận yêu cầu của bạn. Việc này thường chỉ mất vài giây.",
    background: "bg-gradient-to-br from-brand-600 to-brand-500",
  },
  active: {
    title: "AI đang soạn giáo án cho bạn ✨",
    blurb: "Quá trình này có thể mất vài phút. Vui lòng giữ màn hình này mở để tab tự chuyển sang trình soạn khi hoàn tất.",
    background: "bg-gradient-to-br from-brand-600 to-brand-500",
  },
  done: {
    title: "Đã soạn xong giáo án 🎉",
    blurb: "Bạn có thể mở trình soạn để xem lại, chỉnh sửa và xuất file.",
    background: "bg-gradient-to-br from-emerald-600 to-emerald-500",
  },
  error: {
    title: "Chưa soạn xong giáo án",
    blurb: "Xem lý do ngay bên dưới rồi thử lại. Tiến trình đã được lưu nên bạn không mất dữ liệu đã xử lý.",
    background: "bg-gradient-to-br from-rose-700 to-rose-600",
  },
};

function HeroBanner({
  tone,
  percent,
  currentStepLabel,
  stage,
  createdAt,
  stageUpdatedAt,
  now,
}: {
  tone: HeroTone;
  percent: number;
  currentStepLabel: string;
  stage?: Stage;
  createdAt?: string;
  stageUpdatedAt?: string;
  now: Date;
}) {
  const timing = tone === "active" && stage
    ? { elapsed: formatElapsed(createdAt, now), estimate: estimateGeneration(stage, stageUpdatedAt, now) }
    : null;
  const liveAnnouncement = timing
    ? `${HERO_STATUS_LABEL[tone]}. ${currentStepLabel}. ${timing.estimate.label}`
    : `${HERO_STATUS_LABEL[tone]}. ${currentStepLabel}`;

  const copy = HERO_COPY[tone];

  return (
    <section className={`relative overflow-hidden rounded-2xl ${copy.background} p-6 text-white shadow-sm sm:p-8`}>
      <RobotGlyph className="pointer-events-none absolute -right-4 -top-4 hidden h-40 w-40 text-white/10 sm:block" />
      <div className="relative z-10 flex flex-col gap-6">
        <div>
          <h2 className="text-xl font-semibold sm:text-2xl">{copy.title}</h2>
          <p className="mt-2 max-w-xl text-sm text-white/80">{copy.blurb}</p>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <ProgressRing percent={percent} tone={tone} />
          <p role="status" aria-live="polite" className="sr-only">{liveAnnouncement}</p>
          <dl className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center gap-2.5">
              <ClockIcon className="h-4 w-4 shrink-0 text-white/70" />
              <dt className="text-sm text-white/80">Trạng thái</dt>
              <dd>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium">
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${
                      tone === "error" ? "bg-red-300" : tone === "done" ? "bg-emerald-300" : "bg-white"
                    } ${tone === "active" ? "motion-safe:animate-pulse" : ""}`}
                  />
                  {HERO_STATUS_LABEL[tone]}
                </span>
              </dd>
            </div>
            <div className="flex items-center gap-2.5">
              <ListIcon className="h-4 w-4 shrink-0 text-white/70" />
              <dt className="text-sm text-white/80">Bước hiện tại</dt>
              <dd className="truncate text-sm font-semibold">{currentStepLabel}</dd>
            </div>
            {timing && (
              <>
                <div className="flex items-center gap-2.5">
                  <ClockIcon className="h-4 w-4 shrink-0 text-white/70" />
                  <dt className="text-sm text-white/80">Đã trôi qua</dt>
                  <dd className="text-sm font-semibold">{timing.elapsed}</dd>
                </div>
                <div className="flex items-center gap-2.5">
                  <ClockIcon className="h-4 w-4 shrink-0 text-white/70" />
                  <dt className="text-sm text-white/80">Thời gian dự kiến</dt>
                  <dd className="text-sm font-semibold">{timing.estimate.label}</dd>
                </div>
              </>
            )}
          </dl>
        </div>
      </div>
    </section>
  );
}

function ProgressRing({ percent, tone }: { percent: number; tone: HeroTone }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const offset = circumference * (1 - clamped / 100);
  return (
    <div
      className={`relative h-[120px] w-[120px] shrink-0 ${tone === "active" ? "motion-safe:animate-[pulse_2s_ease-in-out_infinite]" : ""}`}
      role="img"
      aria-label={`Tổng tiến trình ${clamped}%`}
    >
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={radius} fill="none" stroke="currentColor" strokeWidth="10" className="text-white/20" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={`transition-[stroke-dashoffset] duration-700 ease-out ${
            tone === "error" ? "text-red-200" : "text-white"
          }`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold leading-none">{clamped}%</span>
        <span className="mt-1 text-[11px] text-white/70">Tổng tiến trình</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Metadata summary                                                    */
/* ------------------------------------------------------------------ */

function MetaCard({ meta }: { meta: GenerationMeta }) {
  const tiles: { icon: JSX.Element; label: string; value: string }[] = [];
  if (meta.subject) tiles.push({ icon: <BookIcon className="h-5 w-5" />, label: "Môn học", value: meta.subject });
  if (meta.grade) tiles.push({ icon: <CapIcon className="h-5 w-5" />, label: "Lớp", value: meta.grade });
  if (meta.durationMinutes)
    tiles.push({ icon: <ClockIcon className="h-5 w-5" />, label: "Thời lượng", value: `${meta.durationMinutes} phút` });
  tiles.push({ icon: <DocIcon className="h-5 w-5" />, label: "Đầu ra", value: "Giáo án" });

  return (
    <Card className="grid grid-cols-2 gap-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="flex items-start gap-2.5">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600"
          >
            {tile.icon}
          </span>
          <div className="min-w-0">
            <p className="text-xs text-ink-500">{tile.label}</p>
            <p className="truncate text-sm font-semibold text-ink-900">{tile.value}</p>
          </div>
        </div>
      ))}
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* Horizontal stepper                                                  */
/* ------------------------------------------------------------------ */

function Stepper({ states }: { states: StepState[] }) {
  return (
    <ol aria-hidden="true" className="flex items-center">
      {STEPS.map((step, index) => {
        const state = states[index]!;
        const connectorFilled = states[index]! === "done";
        return (
          <li key={step.stage} className={`flex items-center ${index < STEPS.length - 1 ? "flex-1" : ""}`}>
            <StepNode index={index} state={state} />
            {index < STEPS.length - 1 && (
              <span
                className={`mx-1 h-0.5 flex-1 rounded-full transition-colors sm:mx-2 ${
                  connectorFilled ? "bg-brand-500" : "bg-canvas-300"
                }`}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function StepNode({ index, state }: { index: number; state: StepState }) {
  if (state === "done") {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 text-white shadow-sm">
        <CheckIcon className="h-4 w-4" />
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-500 text-white shadow-sm">
        <AlertIcon className="h-4 w-4" />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 text-sm font-semibold text-white shadow-sm ring-4 ring-brand-100 motion-safe:animate-[pulse_2s_ease-in-out_infinite]">
        {index + 1}
      </span>
    );
  }
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-canvas-300 bg-canvas-50 text-sm font-semibold text-ink-500">
      {index + 1}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Step card                                                           */
/* ------------------------------------------------------------------ */

const STEP_CARD_CLASSES: Record<StepState, string> = {
  done: "border-canvas-300 bg-canvas-50",
  active: "border-brand-300 bg-brand-50 ring-1 ring-brand-200 shadow-sm",
  pending: "border-canvas-200 bg-canvas-100",
  error: "border-red-300 bg-red-50",
};

const STEP_BADGE_CLASSES: Record<StepState, string> = {
  done: "bg-emerald-50 text-emerald-700",
  active: "bg-brand-100 text-brand-700",
  pending: "bg-canvas-200 text-ink-500",
  error: "bg-red-100 text-red-700",
};

function StepCard({
  index,
  step,
  state,
  stageUpdatedAt,
  now,
}: {
  index: number;
  step: StepSpec;
  state: StepState;
  stageUpdatedAt?: string;
  now: Date;
}) {
  const activeEstimate: GenerationEstimate | null = state === "active"
    ? estimateGeneration(step.stage, stageUpdatedAt, now)
    : null;

  return (
    <li
      aria-current={state === "active" ? "step" : undefined}
      className={`flex flex-col rounded-xl border p-4 transition-colors ${STEP_CARD_CLASSES[state]}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className={`text-sm font-semibold ${state === "pending" ? "text-ink-700" : "text-ink-900"}`}>
          {step.label}
        </h3>
        <span
          aria-hidden="true"
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-canvas-50 text-[11px] font-semibold text-ink-500 ring-1 ring-canvas-300"
        >
          {index + 1}
        </span>
      </div>
      <span
        className={`mt-2 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${STEP_BADGE_CLASSES[state]}`}
      >
        {state === "active" && (
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand-500 motion-safe:animate-pulse" />
        )}
        {STATE_LABEL_VI[state]}
      </span>

      {activeEstimate && <p className="mt-2 text-xs font-medium text-brand-700">{activeEstimate.label}</p>}

      {state === "active" && (
        <span aria-hidden="true" className="mt-3 block h-1 overflow-hidden rounded-full bg-brand-100">
          <span className="block h-full w-2/3 rounded-full bg-brand-500 motion-safe:animate-[progress-shimmer_1.4s_linear_infinite]" />
        </span>
      )}

      <ul className="mt-3 flex flex-col gap-2">
        {step.tasks.map((task) => (
          <li key={task} className="flex items-center gap-2 text-xs">
            <TaskMarker state={state} />
            <span className={state === "pending" ? "text-ink-500" : "text-ink-700"}>{task}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

function TaskMarker({ state }: { state: StepState }) {
  if (state === "done") {
    return (
      <span
        aria-hidden="true"
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600"
      >
        <CheckIcon className="h-2.5 w-2.5" />
      </span>
    );
  }
  if (state === "error") {
    return <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full border-2 border-red-300" />;
  }
  const dot = state === "active" ? "bg-brand-400" : "bg-ink-300";
  return (
    <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Icons — decorative, all aria-hidden by their container              */
/* ------------------------------------------------------------------ */

type IconProps = { className?: string };

function CheckIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M16.704 5.29a1 1 0 010 1.415l-7.25 7.25a1 1 0 01-1.414 0l-3.25-3.25a1 1 0 111.414-1.414l2.543 2.543 6.543-6.543a1 1 0 011.414 0z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function AlertIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M8.257 3.099c.765-1.36 2.72-1.36 3.486 0l6.518 11.598c.75 1.334-.213 2.987-1.743 2.987H3.482c-1.53 0-2.493-1.653-1.743-2.987L8.257 3.1zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-.25-6.5a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function InfoIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 11-2 0 1 1 0 012 0zm-1 3a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 10z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function ClockIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="7.25" />
      <path d="M10 6v4l2.5 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ListIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
      <path d="M7 6h9M7 10h9M7 14h9" strokeLinecap="round" />
      <circle cx="3.5" cy="6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="10" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="3.5" cy="14" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function BookIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
      <path
        d="M10 5.5C8.5 4.3 6.5 4 4.5 4.3V15c2-.3 4 0 5.5 1.2 1.5-1.2 3.5-1.5 5.5-1.2V4.3C13.5 4 11.5 4.3 10 5.5z"
        strokeLinejoin="round"
      />
      <path d="M10 5.5v10.7" />
    </svg>
  );
}

function CapIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
      <path d="M10 4.5L18 8l-8 3.5L2 8l8-3.5z" strokeLinejoin="round" />
      <path d="M5.5 9.5v3.2c0 1 2 2 4.5 2s4.5-1 4.5-2V9.5" strokeLinecap="round" />
    </svg>
  );
}

function DocIcon({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
      <path d="M6 3h5l4 4v10a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1z" strokeLinejoin="round" />
      <path d="M11 3v4h4M8 11h4M8 14h4" strokeLinecap="round" />
    </svg>
  );
}

function RobotGlyph({ className = "" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
      <rect x="5" y="8" width="14" height="10" rx="2.5" />
      <path d="M12 8V5M12 5a1.4 1.4 0 100-2.8A1.4 1.4 0 0012 5z" strokeLinecap="round" />
      <path d="M2.5 12v3M21.5 12v3" strokeLinecap="round" />
      <circle cx="9.5" cy="13" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="13" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}
