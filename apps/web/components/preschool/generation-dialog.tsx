"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  preschoolDraftSchema,
  preschoolGenerationInputSchema,
  type PreschoolGenerationInput,
} from "@soanday/ai-contracts/src/preschool.js";
import type { PreschoolGenerationDto } from "../../lib/preschool/generation.js";
import { DOMAINS, PLAN_KINDS, type PlanInput } from "../../lib/preschool/plans.js";
import { TOPIC_SUGGESTIONS } from "../../lib/preschool/topics.js";
import { DOMAIN_ICONS } from "../../lib/preschool/illustrations.js";
import { PreschoolIllustration } from "./illustration.js";
import { AGE_GROUPS, type AgeGroup } from "../../lib/preschool/workspace.js";
import { Check, CheckCircle2, Loader2, Sparkles, X } from "../ui/icons.js";

const POLL_INTERVAL_MS = 2_000;
const POLL_DEADLINE_MS = 120_000;
const STORAGE_VERSION = "v3";

type FrozenRequest = {
  runId: string;
  body: string;
  input: PreschoolGenerationInput;
};

type GenerationResponse = { run: PreschoolGenerationDto };

function storageKey(userId: string) {
  return `preschool-ai-generation:${STORAGE_VERSION}:${userId}`;
}

function readFrozen(userId: string): FrozenRequest | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { runId?: unknown; body?: unknown };
    if (
      typeof saved.runId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(saved.runId) ||
      typeof saved.body !== "string"
    ) return null;
    const parsed = preschoolGenerationInputSchema.safeParse(JSON.parse(saved.body));
    if (!parsed.success) return null;
    return { runId: saved.runId, body: saved.body, input: parsed.data };
  } catch {
    return null;
  }
}

function writeFrozen(userId: string, request: FrozenRequest | null) {
  try {
    const key = storageKey(userId);
    if (request) {
      window.localStorage.setItem(key, JSON.stringify({
        runId: request.runId,
        body: request.body,
      }));
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable or full. The in-memory request stays usable.
  }
}

function friendlyFailure(code: string | null) {
  switch (code) {
    case "generation_expired":
      return "Yêu cầu đã hết thời gian xử lý. Cô có thể bắt đầu một yêu cầu mới.";
    case "enqueue_failed":
      return "Hệ thống chưa đưa được yêu cầu vào hàng chờ. Lượt đã được hoàn lại.";
    case "provider_mismatch":
      return "Nguồn AI đang được cập nhật. Lượt đã được hoàn lại; cô hãy tạo yêu cầu mới.";
    default:
      return "AI chưa tạo được bản nháp. Lượt không thành công sẽ được hệ thống xử lý theo chính sách gói.";
  }
}

function responseError(status: number) {
  if (status === 400)
    return "Thông tin chưa hợp lệ. Cô có thể chỉnh lại rồi gửi yêu cầu mới.";
  if (status === 409)
    return "Yêu cầu trùng mã nhưng nội dung không khớp. Không tự tạo mã mới để tránh dùng thêm lượt.";
  if (status === 401 || status === 403)
    return "Phiên đăng nhập hoặc quyền sử dụng chưa hợp lệ. Yêu cầu được giữ để cô thử lại sau khi kiểm tra tài khoản.";
  if (status === 429)
    return "Gói hiện tại chưa còn lượt soạn giáo án AI. Yêu cầu được giữ để cô kiểm tra lại.";
  return "Kết nối bị gián đoạn; hệ thống có thể đã nhận yêu cầu. Hãy thử gửi lại đúng yêu cầu này.";
}

export function GenerationDialog({
  ageGroup,
  userId,
  onClose,
  onDraft,
  onPlanReady,
}: {
  ageGroup: AgeGroup;
  userId: string;
  onClose: () => void;
  onDraft: (draft: PlanInput) => void;
  onPlanReady?: (planId: string) => void;
}) {
  const [form, setForm] = useState<PreschoolGenerationInput>({
    topic: "",
    ageGroup,
    kind: "activity",
    domain: "integrated",
    durationMinutes: 25,
    objectives: "",
    materials: "",
    notes: "",
    programFramework: "current-vietnam-preschool",
    className: "",
    expectedOutcomes: "",
    childContext: "",
    organization: "",
    safetyAndInclusion: "",
    localRequirements: "",
  });
  const [frozen, setFrozen] = useState<FrozenRequest | null>(() =>
    readFrozen(userId),
  );
  const [run, setRun] = useState<PreschoolGenerationDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [timedOut, setTimedOut] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const topicRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deadlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const deadlineRef = useRef(0);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [elapsed, setElapsed] = useState(0);
  const startedAtRef = useRef(0);
  const autoOpenedRef = useRef(false);

  const stopRequestAndPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    requestRef.current?.abort();
    requestRef.current = null;
  }, []);

  const clearDeadline = useCallback(() => {
    if (deadlineTimerRef.current !== null) {
      clearTimeout(deadlineTimerRef.current);
      deadlineTimerRef.current = null;
    }
  }, []);

  const stopAsync = useCallback(() => {
    stopRequestAndPoll();
    clearDeadline();
  }, [clearDeadline, stopRequestAndPoll]);

  const startDeadline = useCallback(() => {
    clearDeadline();
    deadlineRef.current = Date.now() + POLL_DEADLINE_MS;
    deadlineTimerRef.current = setTimeout(() => {
      deadlineTimerRef.current = null;
      stopRequestAndPoll();
      if (mountedRef.current) {
        setBusy(false);
        setTimedOut(true);
      }
    }, POLL_DEADLINE_MS);
  }, [clearDeadline, stopRequestAndPoll]);

  const acceptRun = useCallback((next: PreschoolGenerationDto) => {
    if (!mountedRef.current) return;
    if (startedAtRef.current) setElapsed(Math.round((Date.now() - startedAtRef.current) / 1000));
    setRun(next);
    setError("");
    if (next.status === "failed") setError(friendlyFailure(next.error));
  }, []);

  const getRun = useCallback(async (request: FrozenRequest) => {
    stopRequestAndPoll();
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch(`/api/preschool/generations/${request.runId}`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(responseError(response.status));
      const payload = await response.json() as GenerationResponse;
      acceptRun(payload.run);
      if (payload.run.status === "queued" || payload.run.status === "running") {
        if (Date.now() >= deadlineRef.current) {
          clearDeadline();
          if (mountedRef.current) {
            setBusy(false);
            setTimedOut(true);
          }
          return;
        }
        pollTimerRef.current = setTimeout(() => {
          void getRun(request);
        }, POLL_INTERVAL_MS);
      } else {
        clearDeadline();
      }
    } catch (caught) {
      if (!controller.signal.aborted && mountedRef.current) {
        clearDeadline();
        setError(caught instanceof Error ? caught.message : responseError(503));
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (mountedRef.current) setBusy(false);
    }
  }, [acceptRun, clearDeadline, stopRequestAndPoll]);

  const postFrozen = useCallback(async (request: FrozenRequest) => {
    stopAsync();
    setBusy(true);
    setError("");
    setTimedOut(false);
    startedAtRef.current = Date.now();
    setElapsed(0);
    startDeadline();
    const controller = new AbortController();
    requestRef.current = controller;
    try {
      const response = await fetch("/api/preschool/generations", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": request.runId,
        },
        body: request.body,
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 400) {
          setFrozen(null);
          writeFrozen(userId, null);
        }
        throw new Error(responseError(response.status));
      }
      const payload = await response.json() as GenerationResponse;
      acceptRun(payload.run);
      if (payload.run.status === "queued" || payload.run.status === "running") {
        pollTimerRef.current = setTimeout(() => {
          void getRun(request);
        }, POLL_INTERVAL_MS);
      } else {
        clearDeadline();
      }
    } catch (caught) {
      if (!controller.signal.aborted && mountedRef.current) {
        clearDeadline();
        setError(caught instanceof Error ? caught.message : responseError(503));
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
      if (mountedRef.current) setBusy(false);
    }
  }, [acceptRun, clearDeadline, getRun, startDeadline, stopAsync, userId]);

  useEffect(() => {
    mountedRef.current = true;
    const node = dialogRef.current;
    node?.showModal();
    topicRef.current?.focus();
    if (frozen) {
      setForm(frozen.input);
      startedAtRef.current = Date.now();
      setBusy(true);
      startDeadline();
      void getRun(frozen);
    }
    return () => {
      mountedRef.current = false;
      stopAsync();
      node?.close();
    };
    // Restore is intentionally evaluated only when this dialog instance opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit() {
    if (!form.topic.trim()) {
      setStep(2);
      setError("Cô nhập chủ đề trước khi tạo giáo án.");
      return;
    }
    const parsed = preschoolGenerationInputSchema.safeParse(form);
    if (!parsed.success) {
      setError("Kiểm tra chủ đề, lĩnh vực, thời lượng và độ dài nội dung trước khi gửi.");
      return;
    }
    const body = JSON.stringify(parsed.data);
    const request = { runId: crypto.randomUUID(), body, input: parsed.data };
    setFrozen(request);
    setRun(null);
    writeFrozen(userId, request);
    void postFrozen(request);
  }

  function newRequest() {
    stopAsync();
    setFrozen(null);
    setRun(null);
    setError("");
    setTimedOut(false);
    deadlineRef.current = 0;
    writeFrozen(userId, null);
    setStep(2);
    autoOpenedRef.current = false;
    queueMicrotask(() => topicRef.current?.focus());
  }

  function close() {
    stopAsync();
    onClose();
  }

  function review() {
    if (run?.planId) {
      stopAsync();
      writeFrozen(userId, null);
      onPlanReady?.(run.planId);
      onClose();
      return;
    }
    const parsed = preschoolDraftSchema.safeParse(run?.result);
    if (!parsed.success) {
      setError("Bản nháp trả về chưa đúng định dạng an toàn. Vui lòng tạo yêu cầu mới.");
      return;
    }
    stopAsync();
    writeFrozen(userId, null);
    onDraft(parsed.data);
    onClose();
  }

  useEffect(() => {
    if (run?.status === "completed" && run.planId && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      review();
    }
    // review reads the latest run; the ref guards a single auto-open per run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run?.status, run?.planId]);

  const locked = frozen !== null;
  const waiting = run?.status === "queued" || run?.status === "running";

  return createPortal(
    <dialog
      ref={dialogRef}
      className="ps-editor ps-generation-dialog"
      aria-labelledby="preschool-ai-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <header className="ps-editor-head">
          <div>
            <p className="ps-eyebrow">TRỢ LÝ SOẠN GIÁO ÁN</p>
            <h2 id="preschool-ai-title">Soạn bằng AI</h2>
          </div>
          <button type="button" aria-label="Đóng soạn bằng AI" className="ps-icon-button" onClick={close}>
            <X />
          </button>
        </header>
        {locked ? (
          <div className="ps-editor-body">
            <section className="ps-ai-waiting">
              <PreschoolIllustration name="storytelling" fallback={Sparkles} size="cover" />
              <h3>{form.topic}</h3>
              {run?.status !== "completed" && run?.status !== "failed" ? (
                <p role="status">
                  {timedOut ? "Đã chờ 2 phút. Yêu cầu có thể vẫn đang được xử lý." : (
                    <>
                      <Loader2 className="ps-spin" size={17} />
                      {run?.status === "running" ? "AI đang viết giáo án…" : "Đang xếp hàng…"}
                    </>
                  )}
                </p>
              ) : null}
              {waiting && !timedOut && elapsed > 0 ? <p className="ps-ai-elapsed">Đã chờ khoảng {elapsed} giây</p> : null}
              {run?.status === "completed" ? (
                <div className="ps-generation-complete">
                  <p><CheckCircle2 size={18} /> Giáo án đã được AI soạn và tự động lưu vào kho.</p>
                  <span className={run.source === "fake" ? "ps-fake-label" : "ps-ai-label"}>
                    {run.source === "fake" ? "Dữ liệu thử nghiệm (AI giả lập)" : "Bản nháp do AI đề xuất"}
                  </span>
                </div>
              ) : null}
              {error ? <p role="alert">{error}</p> : null}
            </section>
          </div>
        ) : (
          <fieldset className="ps-editor-body ps-ai-steps" disabled={busy}>
            <ol className="ps-ai-stepper" aria-label="Các bước soạn">
              {["Soạn gì cho bé", "Chủ đề", "Chi tiết"].map((label, index) => (
                <li key={label} aria-current={step === index + 1 ? "step" : undefined} className={step >= index + 1 ? "is-done" : undefined}>
                  <span>{index + 1}</span> {label}
                </li>
              ))}
            </ol>
            <details className="ps-ai-basis">
              <summary>Tham chiếu Chương trình GDMN hiện hành</summary>
              <p>Thông tư 17/2009, sửa đổi bởi Thông tư 28/2016 và 51/2020. AI chỉ tạo bản nháp; cô cần điều chỉnh theo kế hoạch nhà trường và tình hình thực tế của trẻ.</p>
            </details>
            {step === 1 ? <KindStep form={form} setForm={setForm} /> : null}
            {step === 2 ? <TopicStep form={form} setForm={setForm} topicRef={topicRef} /> : null}
            {step === 3 ? <DetailsStep form={form} setForm={setForm} /> : null}
            {error ? <p role="alert">{error}</p> : null}
          </fieldset>
        )}
        <footer className="ps-editor-foot ps-generation-foot">
          {run?.status === "completed" && !run.planId ? (
            <button type="button" className="ps-primary" onClick={review}>Xem lại và chỉnh sửa</button>
          ) : locked ? (
            error || timedOut || run?.status === "failed" ? (
              <>
                <button type="button" className="ps-secondary" disabled={busy} onClick={() => { stopAsync(); startDeadline(); setTimedOut(false); setBusy(true); void getRun(frozen); }}>Kiểm tra lại</button>
                <button type="button" className="ps-secondary" disabled={busy} onClick={() => void postFrozen(frozen)}>Thử gửi lại đúng yêu cầu</button>
                <button type="button" className="ps-secondary" disabled={busy} onClick={newRequest}>Bắt đầu yêu cầu mới</button>
              </>
            ) : <span>Cô có thể đóng cửa sổ, giáo án vẫn được soạn và lưu vào kho.</span>
          ) : step === 1 ? (
            <button type="button" className="ps-primary" onClick={() => setStep(2)}>Tiếp tục</button>
          ) : (
            <>
              <button type="button" className="ps-secondary" onClick={() => setStep(step === 3 ? 2 : 1)}>Quay lại</button>
              {step === 2 ? <button type="button" className="ps-secondary" onClick={() => setStep(3)}>Thêm chi tiết</button> : null}
              <span>Dùng 1 lượt soạn giáo án AI</span>
              <button type="submit" className="ps-primary" aria-label="Tạo giáo án" disabled={busy}><Sparkles size={17} /> <span>Tạo giáo án</span></button>
            </>
          )}
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}

type FormProps = {
  form: PreschoolGenerationInput;
  setForm: React.Dispatch<React.SetStateAction<PreschoolGenerationInput>>;
};

function RadioCards<T extends string>({ label, options, value, onChange, className }: {
  label: string;
  options: readonly { value: T; label: string; icon?: React.ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`ps-ai-radios ${className}`}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={value === option.value} aria-label={option.label} className="ps-ai-radio" onClick={() => onChange(option.value)}>
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

const KIND_ILLUSTRATIONS = { theme: "rainbow", week: "books", day: "sun", activity: "circle-time" } as const;
const DURATIONS = [15, 20, 25, 30, 35] as const;

function KindStep({ form, setForm }: FormProps) {
  return (
    <>
      <h3 className="ps-ai-step-title">Soạn gì cho bé?</h3>
      <RadioCards
        label="Loại kế hoạch"
        className="ps-ai-kinds"
        value={form.kind}
        options={PLAN_KINDS.map((kind) => ({ value: kind.value, label: kind.label, icon: <PreschoolIllustration name={KIND_ILLUSTRATIONS[kind.value]} fallback={Sparkles} size="step" /> }))}
        onChange={(kind) => setForm((current) => ({ ...current, kind }))}
      />
      <h3 className="ps-ai-step-title">Độ tuổi</h3>
      <RadioCards
        label="Độ tuổi"
        className="ps-ai-chips"
        value={form.ageGroup}
        options={AGE_GROUPS.map((age) => ({ value: age.code, label: age.label }))}
        onChange={(ageGroup) => setForm((current) => ({ ...current, ageGroup }))}
      />
    </>
  );
}

function TopicStep({ form, setForm, topicRef }: FormProps & { topicRef: React.RefObject<HTMLInputElement> }) {
  return (
    <>
      <label className="ps-ai-topic">
        Chủ đề
        <input ref={topicRef} required maxLength={160} value={form.topic} onChange={(event) => setForm((current) => ({ ...current, topic: event.target.value }))} placeholder="VD: Cây xanh quanh bé" />
      </label>
      <div className="ps-ai-suggestions">
        {TOPIC_SUGGESTIONS[form.ageGroup].map((topic) => (
          <button key={topic} type="button" aria-label={`Gợi ý: ${topic}`} className="ps-ai-suggestion" onClick={() => setForm((current) => ({ ...current, topic }))}>
            {topic}
          </button>
        ))}
      </div>
      <h3 className="ps-ai-step-title">Lĩnh vực phát triển</h3>
      <RadioCards
        label="Lĩnh vực phát triển"
        className="ps-ai-domains"
        value={form.domain}
        options={DOMAINS.map((domain) => {
          const Icon = DOMAIN_ICONS[domain.value];
          return { value: domain.value, label: domain.label, icon: <Icon size={20} /> };
        })}
        onChange={(domain) => setForm((current) => ({ ...current, domain }))}
      />
      <h3 className="ps-ai-step-title">Thời lượng</h3>
      <div className="ps-ai-duration">
        <RadioCards
          label="Thời lượng"
          className="ps-ai-chips"
          value={String(form.durationMinutes)}
          options={DURATIONS.map((minutes) => ({ value: String(minutes), label: `${minutes} phút` }))}
          onChange={(value) => setForm((current) => ({ ...current, durationMinutes: Number(value) }))}
        />
        <label>
          Số phút
          <input type="number" min={5} max={120} required value={form.durationMinutes} onChange={(event) => setForm((current) => ({ ...current, durationMinutes: Number(event.target.value) }))} />
        </label>
      </div>
    </>
  );
}

function Group({ title, filled, children }: { title: string; filled: boolean; children: React.ReactNode }) {
  return (
    <details className="ps-ai-group">
      <summary>
        <span>{title}</span>
        {filled ? <span className="ps-ai-filled" role="img" aria-label="Đã điền"><Check size={14} /></span> : null}
      </summary>
      <div className="ps-ai-group-body">{children}</div>
    </details>
  );
}

function DetailsStep({ form, setForm }: FormProps) {
  const field = (key: keyof PreschoolGenerationInput) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));
  const has = (...keys: (keyof PreschoolGenerationInput)[]) => keys.some((key) => String(form[key] ?? "").trim() !== "");
  return (
    <>
      <p className="ps-ai-hint">Không bắt buộc. Thêm thông tin để giáo án sát với lớp hơn.</p>
      <Group title="Mục tiêu & kết quả mong đợi" filled={has("objectives", "expectedOutcomes")}>
        <label>Mục tiêu giáo dục (tùy chọn)<textarea rows={3} maxLength={2000} value={form.objectives} onChange={field("objectives")} /></label>
        <label>Kết quả mong đợi<textarea rows={3} maxLength={2000} value={form.expectedOutcomes} onChange={field("expectedOutcomes")} placeholder="Trẻ có thể thể hiện điều gì sau trải nghiệm?" /></label>
      </Group>
      <Group title="Về lớp và trẻ" filled={has("className", "childContext", "notes")}>
        <label>Tên lớp (tùy chọn)<input maxLength={120} value={form.className} onChange={field("className")} placeholder="VD: Mẫu giáo Nhỡ B1" /></label>
        <label>Khả năng, hứng thú và nhu cầu của trẻ<textarea rows={3} maxLength={2000} value={form.childContext} onChange={field("childContext")} placeholder="Điều trẻ đã biết, điều trẻ đang quan tâm, trẻ cần hỗ trợ…" /></label>
        <label>Lưu ý cho lớp (tùy chọn)<textarea rows={2} maxLength={1000} value={form.notes} onChange={field("notes")} /></label>
      </Group>
      <Group title="Đồ dùng & không gian" filled={has("materials", "organization")}>
        <label>Đồ dùng sẵn có (tùy chọn)<textarea rows={3} maxLength={2000} value={form.materials} onChange={field("materials")} /></label>
        <label>Hình thức và không gian tổ chức<textarea rows={2} maxLength={1000} value={form.organization} onChange={field("organization")} placeholder="Cá nhân, nhóm nhỏ, ngoài trời…" /></label>
      </Group>
      <Group title="An toàn & yêu cầu của trường" filled={has("safetyAndInclusion", "localRequirements")}>
        <label>An toàn và hỗ trợ cá nhân<textarea rows={3} maxLength={2000} value={form.safetyAndInclusion} onChange={field("safetyAndInclusion")} placeholder="Rủi ro cần tránh, trẻ cần hỗ trợ, cách điều chỉnh…" /></label>
        <label>Yêu cầu riêng của trường hoặc địa phương (tùy chọn)<textarea rows={2} maxLength={2000} value={form.localRequirements} onChange={field("localRequirements")} placeholder="VD: trình bày theo mẫu hai cột của trường" /></label>
      </Group>
    </>
  );
}
