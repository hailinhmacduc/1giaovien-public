"use client";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AGE_GROUPS, ageLabel } from "../../lib/preschool/workspace.js";
import {
  DOMAINS,
  isVisualPlan,
  normalizePlanV3,
  planInputSchema,
  planKindLabel,
  type RichPlanContent,
  type PlanInput,
  type PreschoolPlan,
  type VisualPlanInput,
} from "../../lib/preschool/plans.js";
import { X, Save, Printer, Pencil } from "../ui/icons.js";
import { PreschoolPlanDocumentV3 } from "./plan-document-v3.js";
import { PlanFormV3 } from "./plan-form-v3.js";

type LegacyEditablePlan = Omit<PlanInput, "content"> & { content: RichPlanContent };
type EditablePlan = LegacyEditablePlan | VisualPlanInput;

function editable(plan: PlanInput): EditablePlan {
  if (isVisualPlan(plan)) {
    return {
      title: plan.title,
      ageGroup: plan.ageGroup,
      kind: plan.kind,
      content: plan.content,
      scheduledDate: plan.scheduledDate,
      scheduledTime: plan.scheduledTime,
    };
  }
  const source = plan.content as Exclude<PlanInput["content"], { schemaVersion: "preschool-plan-v3" }>;
  const content: RichPlanContent = source.schemaVersion === "preschool-plan-v2"
    ? source
    : {
        ...source,
        schemaVersion: "preschool-plan-v2",
        expectedOutcomes: "",
        childContext: "",
        organization: "",
        safetyAndInclusion: "",
        steps: source.steps.map((step) => ({ ...step, teacherSupport: "", childExperience: "", observationCue: "" })),
        familyConnection: "",
        evaluationAndAdjustment: "",
      };
  return {
    title: plan.title,
    ageGroup: plan.ageGroup,
    kind: plan.kind,
    content,
    scheduledDate: plan.scheduledDate,
    scheduledTime: plan.scheduledTime,
  };
}

function DocumentSection({ title, value }: { title: string; value: string }) {
  if (!value.trim()) return null;
  return (
    <section className="ps-document-section">
      <h3>{title}</h3>
      <p>{value}</p>
    </section>
  );
}

export function PreschoolPlanDocument({ plan }: { plan: PlanInput }) {
  if (isVisualPlan(plan)) return <PreschoolPlanDocumentV3 plan={plan} />;
  const content = (editable(plan) as LegacyEditablePlan).content;
  const domain = DOMAINS.find((item) => item.value === content.domain)?.label;
  return (
    <article className="ps-plan-document" aria-label={`Giáo án ${plan.title}`}>
      <header className="ps-document-title">
        <p>{planKindLabel(plan.kind)}</p>
        <h2>{plan.title}</h2>
        <div className="ps-document-meta">
          <span>{ageLabel(plan.ageGroup)}</span>
          <span>{domain}</span>
          <span>{content.durationMinutes} phút</span>
          {plan.scheduledDate ? (
            <span>
              {plan.scheduledDate.split("-").reverse().join("/")}
              {plan.scheduledTime ? ` · ${plan.scheduledTime}` : ""}
            </span>
          ) : null}
        </div>
      </header>
      <DocumentSection title="Chủ đề" value={content.theme} />
      <div className="ps-document-columns">
        <DocumentSection title="Mục tiêu giáo dục" value={content.objectives} />
        <DocumentSection title="Kết quả mong đợi" value={content.expectedOutcomes} />
      </div>
      <DocumentSection title="Khả năng, hứng thú và nhu cầu của trẻ" value={content.childContext} />
      <DocumentSection title="Chuẩn bị và môi trường" value={content.preparation} />
      <div className="ps-document-columns">
        <DocumentSection title="Hình thức tổ chức" value={content.organization} />
        <DocumentSection title="An toàn và hỗ trợ cá nhân" value={content.safetyAndInclusion} />
      </div>
      <section className="ps-document-section ps-document-flow">
        <h3>Tiến trình tổ chức</h3>
        <div className="ps-document-steps">
          {content.steps.map((step, index) => (
            <section key={`${step.title}-${index}`} className="ps-document-step">
              <span>{index + 1}</span>
              <div>
                <h4>{step.title}</h4>
                {step.description ? <p>{step.description}</p> : null}
                <dl>
                  {step.teacherSupport ? <><dt>Cô gợi mở và hỗ trợ</dt><dd>{step.teacherSupport}</dd></> : null}
                  {step.childExperience ? <><dt>Trải nghiệm dự kiến của trẻ</dt><dd>{step.childExperience}</dd></> : null}
                  {step.observationCue ? <><dt>Dấu hiệu cần quan sát</dt><dd>{step.observationCue}</dd></> : null}
                </dl>
              </div>
            </section>
          ))}
        </div>
      </section>
      <DocumentSection title="Quan sát sau hoạt động" value={content.observations} />
      <div className="ps-document-columns">
        <DocumentSection title="Đánh giá và điều chỉnh" value={content.evaluationAndAdjustment} />
        <DocumentSection title="Phối hợp với gia đình" value={content.familyConnection} />
      </div>
      <p className="ps-document-footnote">
        Bản kế hoạch do giáo viên xem xét và điều chỉnh theo tình hình thực tế của lớp.
      </p>
    </article>
  );
}

export function PlanEditor({
  initial,
  existing,
  onClose,
  onSaved,
}: {
  initial: PlanInput;
  existing?: PreschoolPlan;
  onClose: () => void;
  onSaved: (plan: PreschoolPlan) => void;
}) {
  const [draft, setDraft] = useState(() => editable(initial));
  const [mode, setMode] = useState<"read" | "edit">(existing ? "read" : "edit");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isGenerating = existing?.generationStatus === "generating";
  const pendingCreate = useRef<PlanInput | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestId = useRef<string>(existing?.id ?? crypto.randomUUID());
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    // The dialog itself scrolls; printing while scrolled would cut off the top of the plan.
    const resetScroll = () => {
      if (node) node.scrollTop = 0;
    };
    window.addEventListener("beforeprint", resetScroll);
    return () => {
      window.removeEventListener("beforeprint", resetScroll);
      node?.close();
    };
  }, []);
  function close() {
    if (
      !busy &&
      (mode === "read" ||
        JSON.stringify(draft) === JSON.stringify(editable(initial)) ||
        window.confirm("Bản nháp chưa lưu. Bạn muốn đóng và bỏ thay đổi?"))
    )
      onClose();
  }
  async function save() {
    const parsed = planInputSchema.safeParse(isVisualPlan(draft) ? normalizePlanV3(draft) : draft);
    if (!parsed.success) {
      setError(
        "Kiểm tra tên kế hoạch, ngày/giờ và nội dung (mỗi mục tối đa 5.000 ký tự).",
      );
      return;
    }
    const body = JSON.stringify(
      existing
        ? { revision: existing.revision, plan: parsed.data }
        : { id: requestId.current, plan: pendingCreate.current ?? parsed.data },
    );
    if (new TextEncoder().encode(body).byteLength > 65536) {
      setError(
        "Kế hoạch vượt giới hạn 64 KB. Nội dung vẫn được giữ; hãy rút gọn trước khi lưu.",
      );
      return;
    }
    setBusy(true);
    setError("");
    if (!existing) pendingCreate.current ??= parsed.data;
    try {
      const response = await fetch(
        existing
          ? `/api/preschool/plans/${existing.id}`
          : "/api/preschool/plans",
        {
          method: existing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body,
        },
      );
      if (response.status === 409)
        throw new Error(
          "Kế hoạch đã thay đổi ở nơi khác. Bản nhập vẫn được giữ; hãy sao chép nội dung trước khi đóng và tải lại.",
        );
      if (response.status === 400) {
        pendingCreate.current = null;
        throw new Error(
          "Nội dung chưa hợp lệ. Bản nhập vẫn được giữ để bạn chỉnh sửa rồi lưu lại.",
        );
      }
      if (!response.ok)
        throw new Error(
          "Chưa lưu được kế hoạch. Nội dung vẫn được giữ, bạn có thể thử lại.",
        );
      const result = (await response.json()) as { plan: PreschoolPlan };
      onSaved(result.plan);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Không thể lưu kế hoạch.",
      );
    } finally {
      setBusy(false);
    }
  }
  function content<K extends keyof RichPlanContent>(
    key: K,
    value: RichPlanContent[K],
  ) {
    setDraft((current) => (isVisualPlan(current)
      ? current
      : { ...current, content: { ...current.content, [key]: value } }));
  }
  const legacy = isVisualPlan(draft) ? null : draft;
  return createPortal(
    <dialog
      ref={dialog}
      className="ps-editor"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <header className="ps-editor-head">
          <div>
            <p className="ps-eyebrow">KHÔNG GIAN MẦM NON</p>
            <h2>
              {mode === "read"
                ? "Xem kế hoạch"
                : existing
                  ? "Chỉnh sửa kế hoạch"
                : draft.kind === "week"
                  ? "Kế hoạch tuần mới"
                  : `${planKindLabel(draft.kind)} mới`}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Đóng kế hoạch"
            className="ps-icon-button"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </header>
        {mode === "read" ? (
          <div className="ps-editor-body ps-document-body">
            <PreschoolPlanDocument plan={draft} />
          </div>
        ) : (
        <fieldset
          disabled={busy || pendingCreate.current !== null}
          className="ps-editor-body"
        >
          {legacy ? (
            <>
            <p className="ps-notice">
              Giáo viên biên soạn và điều chỉnh theo lớp. Mẫu tham khảo không phải
              văn bản quy định hay nội dung đã được thẩm định.
            </p>
            <label>
              Tên kế hoạch
              <input
                required
                maxLength={160}
                value={legacy.title}
                onChange={(e) => setDraft({ ...legacy, title: e.target.value })}
                placeholder="VD: Bé khám phá thế giới động vật"
              />
            </label>
            <div className="ps-form-grid">
              <label>
                Độ tuổi
                <select
                  value={legacy.ageGroup}
                  onChange={(e) =>
                    setDraft({
                      ...legacy,
                      ageGroup: e.target.value as PlanInput["ageGroup"],
                    })
                  }
                >
                  {AGE_GROUPS.map((age) => (
                    <option key={age.code} value={age.code}>
                      {age.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Lĩnh vực phát triển
                <select
                  value={legacy.content.domain}
                  onChange={(e) =>
                    content(
                      "domain",
                      e.target.value as PlanInput["content"]["domain"],
                    )
                  }
                >
                  {DOMAINS.map((domain) => (
                    <option key={domain.value} value={domain.value}>
                      {domain.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="ps-form-grid">
              <label>
                Chủ đề
                <input
                  maxLength={120}
                  value={legacy.content.theme}
                  onChange={(e) => content("theme", e.target.value)}
                  placeholder="VD: Thế giới động vật"
                />
              </label>
              <label>
                Thời lượng một hoạt động (phút)
                <input
                  type="number"
                  min={5}
                  max={120}
                  required
                  value={legacy.content.durationMinutes}
                  onChange={(e) =>
                    content("durationMinutes", Number(e.target.value))
                  }
                />
              </label>
            </div>
            <div className="ps-form-grid">
              <label>
                {legacy.kind === "week"
                  ? "Ngày bắt đầu tuần (tùy chọn)"
                  : "Ngày tổ chức (tùy chọn)"}
                <input
                  type="date"
                  value={legacy.scheduledDate ?? ""}
                  onChange={(e) =>
                    setDraft({
                      ...legacy,
                      scheduledDate: e.target.value || null,
                      scheduledTime: e.target.value ? legacy.scheduledTime : null,
                    })
                  }
                />
              </label>
              <label>
                Giờ bắt đầu (tùy chọn)
                <input
                  type="time"
                  disabled={!legacy.scheduledDate}
                  value={legacy.scheduledTime ?? ""}
                  onChange={(e) =>
                    setDraft({ ...legacy, scheduledTime: e.target.value || null })
                  }
                />
              </label>
            </div>
            <label>
              Mục tiêu
              <textarea
                rows={3}
                maxLength={5000}
                value={legacy.content.objectives}
                onChange={(e) => content("objectives", e.target.value)}
                placeholder="Trẻ được trải nghiệm và phát triển những gì?"
              />
            </label>
            <label>
              Kết quả mong đợi
              <textarea rows={3} maxLength={5000} value={legacy.content.expectedOutcomes} onChange={(e) => content("expectedOutcomes", e.target.value)} placeholder="Trẻ có thể thể hiện điều gì sau trải nghiệm?" />
            </label>
            <label>
              Khả năng, hứng thú và nhu cầu của trẻ
              <textarea rows={3} maxLength={5000} value={legacy.content.childContext} onChange={(e) => content("childContext", e.target.value)} placeholder="Điều trẻ đã biết, trẻ đang quan tâm và hỗ trợ đang cần…" />
            </label>
            <label>
              Chuẩn bị & lưu ý an toàn
              <textarea
                rows={3}
                maxLength={5000}
                value={legacy.content.preparation}
                onChange={(e) => content("preparation", e.target.value)}
                placeholder="Đồ dùng của cô, của trẻ, tổ chức không gian…"
              />
            </label>
            <div className="ps-form-grid">
              <label>
                Hình thức và không gian tổ chức
                <textarea rows={3} maxLength={3000} value={legacy.content.organization} onChange={(e) => content("organization", e.target.value)} />
              </label>
              <label>
                An toàn và hỗ trợ cá nhân
                <textarea rows={3} maxLength={5000} value={legacy.content.safetyAndInclusion} onChange={(e) => content("safetyAndInclusion", e.target.value)} />
              </label>
            </div>
            {legacy.content.steps.map((step, index) => (
              <section className="ps-plan-step" key={index}>
                <h3>{step.title}</h3>
                <label>
                  Mục đích và nội dung
                  <textarea rows={3} maxLength={5000} value={step.description} onChange={(e) => content("steps", legacy.content.steps.map((item, i) => i === index ? { ...item, description: e.target.value } : item))} />
                </label>
                <div className="ps-form-grid">
                  <label>
                    Cô gợi mở và hỗ trợ
                    <textarea rows={3} maxLength={5000} value={step.teacherSupport} onChange={(e) => content("steps", legacy.content.steps.map((item, i) => i === index ? { ...item, teacherSupport: e.target.value } : item))} />
                  </label>
                  <label>
                    Trải nghiệm dự kiến của trẻ
                    <textarea rows={3} maxLength={5000} value={step.childExperience} onChange={(e) => content("steps", legacy.content.steps.map((item, i) => i === index ? { ...item, childExperience: e.target.value } : item))} />
                  </label>
                </div>
                <label>
                  Dấu hiệu cần quan sát
                  <textarea rows={2} maxLength={2000} value={step.observationCue} onChange={(e) => content("steps", legacy.content.steps.map((item, i) => i === index ? { ...item, observationCue: e.target.value } : item))} />
                </label>
              </section>
            ))}
            <label>
              Quan sát & điều chỉnh sau hoạt động
              <textarea
                rows={3}
                maxLength={5000}
                value={legacy.content.observations}
                onChange={(e) => content("observations", e.target.value)}
              />
            </label>
            <label>
              Đánh giá và điều chỉnh cho lần sau
              <textarea rows={3} maxLength={5000} value={legacy.content.evaluationAndAdjustment} onChange={(e) => content("evaluationAndAdjustment", e.target.value)} placeholder="Dựa trên quan sát, cô sẽ thay đổi điều gì?" />
            </label>
            <label>
              Phối hợp với gia đình (tùy chọn)
              <textarea rows={3} maxLength={3000} value={legacy.content.familyConnection} onChange={(e) => content("familyConnection", e.target.value)} />
            </label>
            </>
          ) : (
            <PlanFormV3 draft={draft as VisualPlanInput} onChange={setDraft} />
          )}
        </fieldset>
        )}
        <footer className="ps-editor-foot">
          {mode === "read" ? (
            isGenerating ? (
              <span role="status">AI đang hoàn thiện giáo án này</span>
            ) : (
              <span>
                {existing?.generationSource === "fake"
                  ? <span className="ps-fake-label">Dữ liệu thử nghiệm (AI giả lập)</span>
                  : existing?.generationSource === "ai"
                    ? <span className="ps-ai-label">Bản nháp do AI đề xuất</span>
                    : "Chế độ đọc · Nội dung được trình bày như một văn bản thống nhất"}
              </span>
            )
          ) : error ? (
            <p role="alert">{error}</p>
          ) : (
            <span>
              {busy
                ? "Đang lưu kế hoạch…"
                : "Lưu riêng trong không gian Mầm non"}
            </span>
          )}
          <button
            type="button"
            className="ps-secondary"
            onClick={() => {
              if (dialog.current) dialog.current.scrollTop = 0;
              window.print();
            }}
            disabled={busy}
          >
            <Printer size={18} />
            In bản đang xem
          </button>
          {mode === "read" && !isGenerating ? (
            <button
              key="enter-edit-mode"
              className="ps-primary"
              type="button"
              onClick={(event) => {
                event.preventDefault();
                setMode("edit");
              }}
            >
              <Pencil size={18} />
              Chỉnh sửa
            </button>
          ) : mode === "edit" ? (
            <button key="save-plan" className="ps-primary" type="submit" disabled={busy}>
              <Save size={18} />
              {busy ? "Đang lưu…" : "Lưu kế hoạch"}
            </button>
          ) : null}
        </footer>
      </form>
    </dialog>,
    document.body,
  );
}
