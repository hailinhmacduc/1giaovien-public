"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { usePathname } from "next/navigation";
import { Modal, modalInputClass } from "../ui/modal.js";
import { Button } from "../ui/button.js";
import { Check, ImageIcon, MessageSquare, Send, Sparkles, TriangleAlert } from "../ui/icons.js";
import {
  FEEDBACK_AREAS,
  FEEDBACK_BODY_MAX,
  FEEDBACK_BODY_MIN,
  FEEDBACK_ERROR_MESSAGES,
  FEEDBACK_IDEA_KINDS,
  FEEDBACK_IDEA_KIND_LABELS,
  FEEDBACK_MAX_ATTACHMENTS,
  FEEDBACK_SEVERITIES,
  FEEDBACK_SEVERITY_LABELS,
  FEEDBACK_TITLE_MAX,
  type FeedbackFailure,
  type FeedbackIdeaKind,
  type FeedbackKind,
  type FeedbackSeverity,
} from "../../lib/feedback/feedback-contract.js";

const HINT_KEY = "sd-feedback-hint-seen";

/** Mỗi loại góp ý là một biểu mẫu riêng, không phải cùng một bộ ô đổi nhãn. */
const KIND_FORMS: Record<FeedbackKind, {
  description: string;
  titleLabel: string;
  titlePlaceholder: string;
  bodyLabel: string;
  bodyPlaceholder: string;
  filesLabel: string;
  filesHint: string;
  submitLabel: string;
  doneNote: string;
  needsTitle: boolean;
  needsContact: boolean;
}> = {
  bug: {
    description: "Thầy cô mô tả càng cụ thể, đội ngũ sửa càng nhanh.",
    titleLabel: "Tóm tắt trong một câu",
    titlePlaceholder: "Ví dụ: Bấm Tạo giáo án bằng AI thì quay vòng mãi",
    bodyLabel: "Mô tả chi tiết",
    bodyPlaceholder:
      "Thầy cô làm gì trước đó, app hiện ra sao, lớp và môn nào đang mở. Ví dụ: Em vào lớp 6A1 môn Ngữ văn, bấm Tạo giáo án bằng AI, chờ 2 phút thì báo Không tạo được kế hoạch, thử 3 lần vẫn vậy.",
    filesLabel: "Ảnh chụp màn hình",
    filesHint: "ảnh chụp màn hình giúp đội ngũ tìm lỗi nhanh hơn nhiều.",
    submitLabel: "Gửi báo lỗi",
    doneNote: "Báo lỗi của thầy cô đã tới nhóm làm việc của đội ngũ 1giaovien. Nếu cần hỏi thêm, đội ngũ sẽ nhắn Zalo theo số thầy cô để lại.",
    needsTitle: true,
    needsContact: true,
  },
  idea: {
    description: "Thầy cô muốn app làm được thêm việc gì? Cứ nói thoải mái.",
    titleLabel: "Đặt tên cho đề xuất",
    titlePlaceholder: "Ví dụ: Cho phép in giáo án nhiều bài một lượt",
    bodyLabel: "Thầy cô muốn nó hoạt động thế nào",
    bodyPlaceholder:
      "Việc này hiện thầy cô đang làm thủ công ra sao, mong app làm giúp phần nào, dùng vào lúc nào trong tuần. Càng rõ thì đội ngũ càng dễ hình dung.",
    filesLabel: "Ảnh minh hoạ",
    filesHint: "ảnh mẫu, bản chụp sổ giấy hay app khác đều giúp ích.",
    submitLabel: "Gửi đề xuất",
    doneNote: "Đề xuất của thầy cô đã tới nhóm làm việc của đội ngũ 1giaovien. Đội ngũ sẽ cân nhắc khi xếp việc cho các bản cập nhật tới.",
    needsTitle: true,
    needsContact: true,
  },
  other: {
    description: "Thầy cô viết vài dòng, đội ngũ đọc hết.",
    titleLabel: "",
    titlePlaceholder: "",
    bodyLabel: "Thầy cô muốn nói gì",
    bodyPlaceholder: "Viết thoải mái: chỗ nào khó dùng, chữ nào khó hiểu, hay chỉ là một lời nhắn cho đội ngũ.",
    filesLabel: "Ảnh đính kèm",
    filesHint: "gửi kèm ảnh nếu thầy cô muốn.",
    submitLabel: "Gửi góp ý",
    doneNote: "Góp ý của thầy cô đã tới nhóm làm việc của đội ngũ 1giaovien. Đội ngũ đọc hết, kể cả khi không trả lời từng ý.",
    needsTitle: false,
    needsContact: false,
  },
};

const KIND_CARDS: Array<{ kind: FeedbackKind; label: string; hint: string; icon: typeof MessageSquare }> = [
  { kind: "bug", label: "Báo lỗi", hint: "Chạy sai hoặc không dùng được", icon: TriangleAlert },
  { kind: "idea", label: "Đề xuất", hint: "Muốn có thêm tính năng mới", icon: Sparkles },
  { kind: "other", label: "Góp ý khác", hint: "Giao diện, nội dung, trải nghiệm", icon: MessageSquare },
];

/** Đoán khu vực từ đường dẫn đang mở để giáo viên không phải tự chọn. */
export function areaFromPath(pathname: string | null): string {
  if (!pathname) return "Chỗ khác";
  if (pathname === "/" || pathname.startsWith("/dashboard")) return "Tổng quan";
  if (pathname.startsWith("/lessons")) return "Soạn giáo án";
  if (pathname.startsWith("/toolkit/slides")) return "Slide bài giảng";
  if (pathname.startsWith("/exams") || pathname.startsWith("/worksheets")) return "Kiểm tra & phiếu học tập";
  if (pathname.startsWith("/timetable")) return "Thời khoá biểu";
  if (pathname.startsWith("/homeroom")) return "Sổ chủ nhiệm";
  if (pathname.startsWith("/materials")) return "Kho học liệu";
  if (pathname.startsWith("/store") || pathname.startsWith("/toolkit")) return "Kho tiện ích";
  if (pathname.startsWith("/preschool")) return "Mầm non";
  if (pathname.startsWith("/settings") || pathname.startsWith("/billing")) return "Tài khoản & thanh toán";
  return "Chỗ khác";
}

/**
 * Nút "Góp ý" tròn neo góc dưới bên phải mọi trang trong app, mở biểu mẫu góp
 * ý. Góp ý gửi về `POST /api/feedback`, được lưu lại rồi đẩy sang nhóm
 * Telegram của đội ngũ.
 */
export function FeedbackWidget() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(true);
  const [kind, setKind] = useState<FeedbackKind>("bug");
  const [severity, setSeverity] = useState<FeedbackSeverity>("minor");
  const [ideaKind, setIdeaKind] = useState<FeedbackIdeaKind>("new_feature");
  const [area, setArea] = useState<string>("Tổng quan");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [contact, setContact] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneCode, setDoneCode] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const form = KIND_FORMS[kind];

  useEffect(() => {
    try {
      setHintDismissed(window.localStorage.getItem(HINT_KEY) === "1");
    } catch {
      setHintDismissed(true);
    }
  }, []);

  useEffect(() => {
    if (open) setArea(areaFromPath(pathname));
  }, [open, pathname]);

  const detailCount = useMemo(() => `${body.length}/${FEEDBACK_BODY_MAX}`, [body]);

  function dismissHint() {
    setHintDismissed(true);
    try {
      window.localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Chặn lưu trữ: bong bóng gợi ý sẽ hiện lại lần sau, không sao.
    }
  }

  function openForm() {
    dismissHint();
    setError(null);
    setDoneCode(null);
    setOpen(true);
  }

  function resetForm() {
    setKind("bug");
    setSeverity("minor");
    setIdeaKind("new_feature");
    setTitle("");
    setBody("");
    setContact("");
    setFiles([]);
    setError(null);
    setDoneCode(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function onPickFiles(event: ChangeEvent<HTMLInputElement>) {
    setFiles(Array.from(event.target.files ?? []).slice(0, FEEDBACK_MAX_ATTACHMENTS));
  }

  async function submit() {
    if (submitting) return;
    if (form.needsTitle && !title.trim()) {
      setError(FEEDBACK_ERROR_MESSAGES.title_required);
      return;
    }
    if (body.trim().length < FEEDBACK_BODY_MIN) {
      setError(FEEDBACK_ERROR_MESSAGES.body_too_short);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload = new FormData();
      payload.set("kind", kind);
      if (kind === "bug") {
        payload.set("severity", severity);
        payload.set("area", area);
      }
      if (kind === "idea") payload.set("ideaKind", ideaKind);
      if (form.needsTitle) payload.set("title", title.trim());
      if (form.needsContact && contact.trim()) payload.set("contact", contact.trim());
      payload.set("body", body.trim());
      payload.set("pagePath", pathname ?? "");
      payload.set("viewport", `${window.innerWidth}×${window.innerHeight}`);
      for (const file of files) payload.append("attachments", file);

      const response = await fetch("/api/feedback", { method: "POST", body: payload });
      const result = (await response.json().catch(() => null)) as { code?: string; error?: FeedbackFailure } | null;
      if (!response.ok || !result?.code) {
        setError(FEEDBACK_ERROR_MESSAGES[result?.error ?? "internal_error"] ?? FEEDBACK_ERROR_MESSAGES.internal_error);
        return;
      }
      setDoneCode(result.code);
    } catch {
      setError(FEEDBACK_ERROR_MESSAGES.internal_error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2 print:hidden">
        {hintDismissed ? null : (
          <div className="max-w-[15rem] rounded-2xl rounded-br-sm border border-gold-300 bg-canvas-50 p-3 text-xs leading-5 text-ink-700 shadow-lg">
            <strong className="block text-sm font-semibold text-ink-900">Thầy cô thấy gì chưa ổn?</strong>
            Bấm vào đây để báo lỗi hoặc xin thêm tính năng. Đội ngũ đọc mỗi ngày.
            <button type="button" onClick={dismissHint} className="mt-1.5 block text-xs font-semibold text-brand-600 hover:underline">
              Đã hiểu
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={openForm}
          aria-label="Góp ý cho 1giaovien"
          className="group flex h-14 items-center rounded-full bg-brand-600 px-3.5 text-white shadow-xl ring-2 ring-gold-400 transition hover:-translate-y-0.5 hover:bg-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500"
        >
          <MessageSquare className="h-6 w-6 shrink-0" aria-hidden="true" />
          <span className="max-w-0 overflow-hidden whitespace-nowrap text-sm font-semibold transition-all duration-200 group-hover:ml-2 group-hover:max-w-[7rem] group-focus-visible:ml-2 group-focus-visible:max-w-[7rem]">
            Góp ý
          </span>
        </button>
      </div>

      {open ? (
        doneCode ? (
          <Modal
            title="Đã gửi tới đội ngũ"
            icon={
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100">
                <Check className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              </span>
            }
            onClose={() => setOpen(false)}
            size="sm"
            footer={
              <>
                <Button variant="secondary" onClick={resetForm}>Gửi góp ý khác</Button>
                <Button onClick={() => setOpen(false)} data-autofocus>Xong</Button>
              </>
            }
          >
            <p className="text-sm leading-6 text-ink-700">{form.doneNote}</p>
            <p className="mt-3 inline-flex rounded-full border border-gold-300 bg-gold-100 px-3 py-1 font-mono text-sm font-semibold text-ink-900">
              {doneCode}
            </p>
          </Modal>
        ) : (
          <Modal
            title="Góp ý cho 1giaovien"
            description={form.description}
            icon={
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-50">
                <MessageSquare className="h-5 w-5 text-brand-600" aria-hidden="true" />
              </span>
            }
            size="lg"
            onClose={() => setOpen(false)}
            onSubmit={() => void submit()}
            footer={
              <>
                <span className="mr-auto text-xs text-ink-500">Đội ngũ đọc mỗi ngày</span>
                <Button variant="secondary" onClick={() => setOpen(false)}>Huỷ</Button>
                <Button type="submit" disabled={submitting}>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  {submitting ? "Đang gửi…" : form.submitLabel}
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-semibold text-ink-900">Loại góp ý</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {KIND_CARDS.map((card) => {
                    const Icon = card.icon;
                    const active = kind === card.kind;
                    return (
                      <label
                        key={card.kind}
                        className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition ${
                          active ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500" : "border-canvas-300 bg-canvas-50 hover:border-gold-300"
                        }`}
                      >
                        <input
                          type="radio"
                          name="feedback-kind"
                          className="sr-only"
                          checked={active}
                          onChange={() => {
                            setKind(card.kind);
                            setError(null);
                          }}
                        />
                        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${active ? "bg-brand-600 text-white" : "bg-canvas-100 text-ink-500"}`}>
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="text-sm font-semibold text-ink-900">{card.label}</span>
                        <span className="text-xs leading-4 text-ink-500">{card.hint}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {kind === "bug" ? (
                <>
                  <fieldset className="flex flex-col gap-2">
                    <legend className="text-sm font-semibold text-ink-900">Lỗi ảnh hưởng thế nào?</legend>
                    <div className="flex flex-wrap gap-2">
                      {FEEDBACK_SEVERITIES.map((value) => (
                        <label
                          key={value}
                          className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition ${
                            severity === value ? "border-gold-500 bg-gold-100 font-semibold text-ink-900" : "border-canvas-300 bg-canvas-50 text-ink-700"
                          }`}
                        >
                          <input type="radio" name="feedback-severity" className="sr-only" checked={severity === value} onChange={() => setSeverity(value)} />
                          {FEEDBACK_SEVERITY_LABELS[value]}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <label className="flex flex-col gap-1.5 text-sm">
                    <span className="font-semibold text-ink-900">Chỗ nào trong app</span>
                    <select className={modalInputClass} value={area} onChange={(event) => setArea(event.target.value)}>
                      {FEEDBACK_AREAS.map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                    <span className="text-xs text-ink-500">Tự điền theo trang thầy cô đang mở, đổi được nếu cần.</span>
                  </label>
                </>
              ) : null}

              {kind === "idea" ? (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-semibold text-ink-900">Đề xuất của thầy cô là</legend>
                  <div className="flex flex-wrap gap-2">
                    {FEEDBACK_IDEA_KINDS.map((value) => (
                      <label
                        key={value}
                        className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition ${
                          ideaKind === value ? "border-gold-500 bg-gold-100 font-semibold text-ink-900" : "border-canvas-300 bg-canvas-50 text-ink-700"
                        }`}
                      >
                        <input type="radio" name="feedback-idea-kind" className="sr-only" checked={ideaKind === value} onChange={() => setIdeaKind(value)} />
                        {FEEDBACK_IDEA_KIND_LABELS[value]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}

              {form.needsTitle ? (
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="flex items-baseline gap-2">
                    <span className="font-semibold text-ink-900">{form.titleLabel}</span>
                    <span className="ml-auto text-xs tabular-nums text-ink-500">{title.length}/{FEEDBACK_TITLE_MAX}</span>
                  </span>
                  <input
                    type="text"
                    className={modalInputClass}
                    maxLength={FEEDBACK_TITLE_MAX}
                    placeholder={form.titlePlaceholder}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </label>
              ) : null}

              <label className="flex flex-col gap-1.5 text-sm">
                <span className="flex items-baseline gap-2">
                  <span className="font-semibold text-ink-900">{form.bodyLabel}</span>
                  <span className="ml-auto text-xs tabular-nums text-ink-500">{detailCount}</span>
                </span>
                <textarea
                  className={`${modalInputClass} min-h-[7rem]`}
                  maxLength={FEEDBACK_BODY_MAX}
                  placeholder={form.bodyPlaceholder}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                />
              </label>

              <div className="flex flex-col gap-1.5 text-sm">
                <span className="flex items-baseline gap-2">
                  <span className="font-semibold text-ink-900">{form.filesLabel}</span>
                  <span className="text-xs text-ink-500">không bắt buộc · tối đa {FEEDBACK_MAX_ATTACHMENTS} ảnh</span>
                </span>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-gold-300 bg-cream-100 px-3 py-2.5 text-xs text-ink-700 transition hover:border-brand-400">
                  <ImageIcon className="h-5 w-5 shrink-0 text-gold-700" aria-hidden="true" />
                  <span>Chọn ảnh từ máy — {form.filesHint}</span>
                  <input ref={fileInputRef} type="file" accept="image/*" multiple className="sr-only" onChange={onPickFiles} />
                </label>
                {files.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((file) => (
                      <span key={file.name} className="max-w-full truncate rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">
                        {file.name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {form.needsContact ? (
                <label className="flex flex-col gap-1.5 text-sm">
                  <span className="flex items-baseline gap-2">
                    <span className="font-semibold text-ink-900">Số Zalo để liên hệ lại</span>
                    <span className="text-xs text-ink-500">không bắt buộc</span>
                  </span>
                  <input
                    type="text"
                    className={modalInputClass}
                    placeholder="Ví dụ: 0900 000 000"
                    value={contact}
                    onChange={(event) => setContact(event.target.value)}
                  />
                  <span className="text-xs text-ink-500">Chỉ dùng khi đội ngũ cần hỏi thêm cho rõ.</span>
                </label>
              ) : null}

              <p className="rounded-xl border border-canvas-300 bg-canvas-100 px-3 py-2 text-xs leading-5 text-ink-500">
                Gửi kèm tự động: tên và email tài khoản, gói đang dùng, trang thầy cô đang mở
                {kind === "bug" ? ", trình duyệt và cỡ màn hình" : ""}.
              </p>

              {error ? <p className="text-sm font-semibold text-rose-600">{error}</p> : null}
            </div>
          </Modal>
        )
      ) : null}
    </>
  );
}
