"use client";

import Link from "next/link";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, CheckCircle2, Loader2, Sparkles, Trash2, Upload } from "../../ui/icons.js";

import { Button } from "../../ui/button.js";
import { ConfirmDialog } from "../../ui/modal.js";
import type { ToolkitLessonOption } from "../toolkit-lesson-option.js";
import { AiSlideViewer } from "./ai-slide-viewer.js";

/**
 * AI Slide Canvas studio: pick a source (one of the teacher's lesson plans,
 * or a .docx/.pdf/.txt file), say in one prompt what the slides should be
 * like, and the AI designs the whole deck — layout, text and illustrations.
 */

interface DeckListItem {
  id: string;
  title: string;
  status: string;
  errorCode: string | null;
  createdAt: string;
}

type SourceKind = "lesson" | "upload";

interface UploadState {
  phase: "idle" | "uploading" | "reading" | "ready" | "failed";
  intakeId: string | null;
  filename: string | null;
  error: string | null;
}

const PROMPT_CHIPS = [
  "Phong cách hoạt hình vui nhộn cho học sinh tiểu học",
  "Trang nhã, gọn gàng cho THCS/THPT",
  "Thêm trò chơi khởi động",
  "Nhiều tranh minh hoạ",
  "Khoảng 10 slide",
  "Có câu hỏi củng cố cuối bài",
];

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function uploadErrorMessage(code: string | null): string {
  if (code === "scanned_pdf_unsupported") return "PDF dạng ảnh scan chưa có lớp chữ nên AI chưa đọc được. Hãy tải PDF bôi đen được chữ, tệp Word hoặc TXT.";
  if (code === "document_too_long") return "Tệp dài quá 80 trang hoặc 120.000 ký tự. Hãy tách thành một bài ngắn hơn.";
  if (code === "invalid_file_size") return "Tệp phải nhỏ hơn hoặc bằng 20 MB.";
  if (code === "invalid_file_type") return "Chỉ nhận tệp PDF, DOCX hoặc TXT.";
  return "Chưa đọc được tệp này. Bạn thử lại hoặc chọn tệp khác nhé.";
}

const BILLING_MESSAGES: Record<string, string> = {
  QUOTA_EXHAUSTED: "Bạn đã dùng hết lượt tạo slide AI của gói trong kỳ này. Nâng cấp gói hoặc chờ sang kỳ mới để tạo tiếp.",
  QUOTA_NOT_CONFIGURED: "Gói hiện tại chưa có lượt tạo slide AI. Hãy nâng cấp gói để dùng tính năng này.",
  ENTITLEMENT_DISABLED: "Gói hiện tại chưa có tính năng tạo slide AI. Hãy nâng cấp gói để dùng tính năng này.",
  ENTITLEMENT_DEMO_ONLY: "Tính năng tạo slide AI chỉ đang ở chế độ dùng thử với gói của bạn. Hãy nâng cấp gói để dùng đầy đủ.",
  SUBSCRIPTION_REQUIRED: "Tài khoản cần có gói đang hoạt động để tạo slide AI.",
  SUBSCRIPTION_INACTIVE: "Gói của bạn đã hết hạn. Gia hạn gói để tiếp tục tạo slide AI.",
};

function createErrorMessage(body: { error?: unknown }): string {
  const error = body.error;
  if (error && typeof error === "object") {
    // Billing errors: { error: { code, message } }. The RPC's message is often
    // just the code itself, so never show it raw.
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof code === "string" && BILLING_MESSAGES[code]) return BILLING_MESSAGES[code];
    if (typeof message === "string" && message.includes(" ")) return message;
    return "Chưa kiểm tra được gói của bạn. Bạn thử lại sau ít phút nhé.";
  }
  if (error === "daily_limit_reached") return "Hôm nay bạn đã tạo đủ 10 bộ slide. Hãy quay lại vào ngày mai nhé.";
  if (error === "source_not_found") return "Không tìm thấy giáo án, hoặc tệp đã hết hạn. Hãy chọn lại nguồn.";
  if (error === "source_empty") return "Giáo án này chưa có nội dung để tạo slide.";
  if (error === "enqueue_failed") return "Hệ thống đang bận nên chưa bắt đầu được. Lượt của bạn đã được hoàn lại — thử lại sau ít phút nhé.";
  return "Chưa tạo được bộ slide. Bạn thử lại nhé.";
}

const STATUS_LABEL: Record<string, string> = {
  queued: "Đang chờ",
  generating: "Đang tạo",
  updating: "Đang sửa",
  ready: "Sẵn sàng",
  failed: "Lỗi",
};

export function AiSlideStudio({
  lessons,
  initialVersionId,
  sourceLoading = false,
}: {
  lessons: ToolkitLessonOption[];
  initialVersionId?: string;
  sourceLoading?: boolean;
}) {
  const selectable = lessons.filter((lesson) => lesson.current_version_id);
  const [sourceKind, setSourceKind] = useState<SourceKind>("lesson");
  const [versionId, setVersionId] = useState(initialVersionId ?? selectable[0]?.current_version_id ?? "");
  const [upload, setUpload] = useState<UploadState>({ phase: "idle", intakeId: null, filename: null, error: null });
  const [prompt, setPrompt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decks, setDecks] = useState<DeckListItem[]>([]);
  const [openDeckId, setOpenDeckId] = useState<string | null>(null);
  const [deckToDelete, setDeckToDelete] = useState<DeckListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!versionId && selectable[0]?.current_version_id) setVersionId(selectable[0].current_version_id);
  }, [selectable, versionId]);

  const loadDecks = useCallback(async () => {
    try {
      const response = await fetch("/api/ai-slides", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { decks?: DeckListItem[] };
      if (mounted.current) setDecks(body.decks ?? []);
    } catch {
      // The list is a convenience; the studio still works without it.
    }
  }, []);

  useEffect(() => {
    void loadDecks();
  }, [loadDecks]);

  // Poll the uploaded file until the worker has extracted its text.
  useEffect(() => {
    if (upload.phase !== "reading" || !upload.intakeId) return;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/slides/intakes/${encodeURIComponent(upload.intakeId!)}`, { cache: "no-store" });
        const body = (await response.json().catch(() => ({}))) as { intake?: { status: string; error?: string | null } };
        const status = body.intake?.status;
        if (!mounted.current) return;
        if (status === "ready" || status === "finalized") setUpload((state) => ({ ...state, phase: "ready" }));
        else if (status === "failed" || status === "expired" || status === "cleanup_pending") setUpload((state) => ({ ...state, phase: "failed", error: body.intake?.error ?? status }));
        else setUpload((state) => ({ ...state }));
      } catch {
        if (mounted.current) setUpload((state) => ({ ...state }));
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [upload]);

  async function uploadFile(file: File) {
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!file.size || file.size > MAX_UPLOAD_BYTES || !["pdf", "docx", "txt"].includes(extension)) {
      setUpload({ phase: "failed", intakeId: null, filename: file.name, error: file.size > MAX_UPLOAD_BYTES ? "invalid_file_size" : "invalid_file_type" });
      return;
    }
    setUpload({ phase: "uploading", intakeId: null, filename: file.name, error: null });
    const form = new FormData();
    form.append("file", file);
    const key = `aislide-${typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Date.now().toString(36)}`;
    try {
      const response = await fetch("/api/slides/intakes", { method: "POST", headers: { "Idempotency-Key": key }, body: form });
      const body = (await response.json().catch(() => ({}))) as { intake?: { id: string; status: string; error?: string | null }; error?: string };
      if (!response.ok || !body.intake) throw new Error(body.error ?? "upload_failed");
      const status = body.intake.status;
      setUpload({
        phase: status === "ready" || status === "finalized" ? "ready" : status === "failed" ? "failed" : "reading",
        intakeId: body.intake.id,
        filename: file.name,
        error: status === "failed" ? body.intake.error ?? "failed" : null,
      });
    } catch (uploadError) {
      setUpload({ phase: "failed", intakeId: null, filename: file.name, error: uploadError instanceof Error ? uploadError.message : "upload_failed" });
    }
  }

  const sourceReady = sourceKind === "lesson" ? Boolean(versionId) : upload.phase === "ready" && Boolean(upload.intakeId);

  async function createDeck() {
    if (!sourceReady || submitting) return;
    setSubmitting(true);
    setError(null);
    const source = sourceKind === "lesson" ? { kind: "lesson", versionId } : { kind: "upload", intakeId: upload.intakeId };
    try {
      const response = await fetch("/api/ai-slides", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source, prompt: prompt.trim() }),
      });
      const body = (await response.json().catch(() => ({}))) as { deckId?: string; error?: unknown };
      if (!response.ok || !body.deckId) {
        setError(createErrorMessage(body));
        return;
      }
      setOpenDeckId(body.deckId);
      void loadDecks();
    } catch {
      setError("Mất kết nối. Bạn kiểm tra mạng rồi thử lại nhé.");
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }

  async function deleteDeck(id: string) {
    setDeleting(true);
    const response = await fetch(`/api/ai-slides/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!mounted.current) return;
    setDeleting(false);
    setDeckToDelete(null);
    if (response?.ok || response?.status === 204) {
      setDecks((all) => all.filter((deck) => deck.id !== id));
      if (openDeckId === id) setOpenDeckId(null);
    } else {
      setError("Chưa xoá được bộ slide. Bạn thử lại nhé.");
    }
  }

  function addChip(chip: string) {
    setPrompt((value) => {
      const trimmed = value.trim();
      if (trimmed.includes(chip)) return value;
      return trimmed ? `${trimmed}. ${chip}` : chip;
    });
  }

  if (openDeckId) {
    return (
      <div className="flex flex-col gap-4">
        <button type="button" onClick={() => { setOpenDeckId(null); void loadDecks(); }} className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />Tạo bộ slide khác
        </button>
        <AiSlideViewer key={openDeckId} deckId={openDeckId} onDeckChanged={() => void loadDecks()} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-ink-900">Tạo slide bài giảng bằng AI</h1>
        <p className="text-sm text-ink-600">Chọn giáo án, nói cho AI biết bạn muốn slide thế nào — AI tự thiết kế cả bộ, có tranh minh hoạ, chữ sửa được và tải về PowerPoint.</p>
      </header>

      <section className="flex flex-col gap-3 rounded-2xl border border-canvas-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-ink-900">1. Nguồn bài dạy</h2>
        <div role="tablist" aria-label="Nguồn bài dạy" className="inline-flex w-fit rounded-lg border border-canvas-300 bg-canvas-50 p-1">
          <button type="button" role="tab" aria-selected={sourceKind === "lesson"} onClick={() => setSourceKind("lesson")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${sourceKind === "lesson" ? "bg-white text-brand-700 shadow-sm" : "text-ink-600"}`}>
            <BookOpen className="h-4 w-4" aria-hidden="true" />Giáo án của tôi
          </button>
          <button type="button" role="tab" aria-selected={sourceKind === "upload"} onClick={() => setSourceKind("upload")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${sourceKind === "upload" ? "bg-white text-brand-700 shadow-sm" : "text-ink-600"}`}>
            <Upload className="h-4 w-4" aria-hidden="true" />Tải file giáo án
          </button>
        </div>

        {sourceKind === "lesson" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ai-slide-lesson" className="text-sm font-medium text-ink-700">Chọn giáo án</label>
            <select
              id="ai-slide-lesson"
              className="w-full max-w-xl rounded-md border border-canvas-300 bg-white px-3 py-2 text-sm"
              value={versionId}
              disabled={sourceLoading || selectable.length === 0}
              onChange={(event) => setVersionId(event.target.value)}
            >
              {selectable.map((lesson) => (
                <option key={lesson.current_version_id!} value={lesson.current_version_id!}>{lesson.title}</option>
              ))}
            </select>
            {sourceLoading ? <p className="text-xs text-ink-500">Đang tải danh sách giáo án…</p> : null}
            {!sourceLoading && selectable.length === 0 ? (
              <p className="text-xs text-ink-500">Bạn chưa có giáo án nào đã lưu. Hãy <Link href="/lessons/new" className="text-brand-700 underline">soạn giáo án</Link> hoặc tải file giáo án lên.</p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <label className="flex w-full max-w-xl cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-canvas-300 bg-canvas-50 px-4 py-6 text-center text-sm text-ink-600 hover:border-brand-400">
              <Upload className="h-6 w-6 text-brand-600" aria-hidden="true" />
              <span><span className="font-medium text-brand-700">Chọn tệp</span> Word (.docx), PDF hoặc TXT — tối đa 20 MB</span>
              <input
                type="file"
                accept=".docx,.pdf,.txt"
                className="sr-only"
                aria-label="Tải file giáo án"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void uploadFile(file);
                  event.target.value = "";
                }}
              />
            </label>
            {upload.phase === "uploading" || upload.phase === "reading" ? (
              <p className="flex items-center gap-2 text-sm text-ink-700"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Đang đọc “{upload.filename}”…</p>
            ) : null}
            {upload.phase === "ready" ? (
              <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Đã đọc xong “{upload.filename}”.</p>
            ) : null}
            {upload.phase === "failed" ? <p role="alert" className="text-sm text-rose-700">{uploadErrorMessage(upload.error)}</p> : null}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-canvas-200 bg-white p-5 shadow-sm">
        <label htmlFor="ai-slide-prompt" className="text-base font-semibold text-ink-900">Bạn muốn slide thế nào?</label>
        <textarea
          id="ai-slide-prompt"
          className="min-h-[96px] w-full rounded-md border border-canvas-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
          maxLength={2000}
          placeholder="Ví dụ: Slide cho lớp 7, phong cách tươi sáng, có tình huống thực tế mở đầu, mỗi ví dụ một slide, kết thúc bằng 3 câu hỏi trắc nghiệm."
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          {PROMPT_CHIPS.map((chip) => (
            <button key={chip} type="button" onClick={() => addChip(chip)}
              className="rounded-full border border-canvas-300 bg-canvas-50 px-3 py-1 text-xs font-medium text-ink-700 hover:border-brand-400 hover:text-brand-700">
              {chip}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button onClick={() => void createDeck()} disabled={!sourceReady || submitting}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            Tạo slide
          </Button>
          <p className="text-xs text-ink-500">Thường mất 2–5 phút. Mỗi bộ slide dùng 1 lượt “Slide AI” của gói.</p>
        </div>
        {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-ink-900">Bộ slide gần đây</h2>
        {decks.length === 0 ? <p className="text-sm text-ink-500">Chưa có bộ slide nào.</p> : (
          <ul className="flex flex-col divide-y divide-canvas-200 rounded-xl border border-canvas-200 bg-white">
            {decks.map((deck) => (
              <li key={deck.id} className="flex items-center gap-3 px-4 py-3">
                <button type="button" aria-label={`Mở bộ slide ${deck.title}`} onClick={() => setOpenDeckId(deck.id)} className="flex-1 truncate text-left text-sm font-medium text-ink-900 hover:text-brand-700">
                  {deck.title}
                </button>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${deck.status === "ready" ? "bg-emerald-50 text-emerald-700" : deck.status === "failed" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                  {STATUS_LABEL[deck.status] ?? deck.status}
                </span>
                <span className="hidden text-xs text-ink-500 sm:inline">{new Date(deck.createdAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}</span>
                <button type="button" aria-label={`Xoá bộ slide ${deck.title}`} onClick={() => setDeckToDelete(deck)} className="rounded-md p-1.5 text-ink-400 hover:bg-rose-50 hover:text-rose-600">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {deckToDelete ? <ConfirmDialog
        title="Xoá bộ slide?"
        message={<>Bộ slide <strong>“{deckToDelete.title}”</strong> sẽ bị xoá và không khôi phục được.</>}
        confirmLabel="Xoá"
        busy={deleting}
        onConfirm={() => void deleteDeck(deckToDelete.id)}
        onCancel={() => { if (!deleting) setDeckToDelete(null); }}
      /> : null}
    </div>
  );
}
