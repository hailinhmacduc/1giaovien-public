"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, FileText, ImageIcon, Loader2, Maximize2, RefreshCw, Sparkles } from "../../ui/icons.js";

import { Button } from "../../ui/button.js";
import { AiSlideGenerating } from "./ai-slide-generating.js";

/**
 * Viewer + editor for one AI Slide Canvas deck. The deck itself is rendered
 * by `/api/ai-slides/:id/render` inside an opaque-origin sandbox iframe (the
 * HTML was written by a model); this component only talks to it through
 * postMessage: `deck-goto`, `deck-edit-mode`, `deck-set-slot-text` in;
 * `deck-slide-changed` / `deck-slide-overflow` / `deck-slot-edited`
 * out.
 */

export interface AiSlideDeckView {
  id: string;
  title: string;
  status: string;
  errorCode: string | null;
  revision: number;
  prompt: string;
  createdAt?: string | null;
  slides: Array<{ id: string; title: string; texts: Array<{ slot: string; text: string }>; hasImage: boolean; imageReady: boolean }>;
}

const BUSY_STATUSES = new Set(["queued", "generating", "updating"]);

export function deckFailureMessage(code: string | null): string {
  if (code === "invalid_ai_output") return "AI trả về bộ slide bị lỗi hai lần liên tiếp nên hệ thống dừng lại. Lượt đã được hoàn lại — bạn thử tạo lại, có thể mô tả yêu cầu rõ hơn.";
  if (code === "enqueue_failed") return "Hệ thống đang bận nên chưa bắt đầu tạo được. Lượt đã được hoàn lại — bạn thử lại sau ít phút.";
  if (code === "generation_timed_out") return "Bộ slide tạo quá lâu nên hệ thống đã dừng. Lượt đã được hoàn lại — bạn thử tạo lại nhé.";
  return "Máy chủ AI đang quá tải nên chưa tạo được bộ slide này. Lượt đã được hoàn lại — bạn thử lại sau ít phút nhé.";
}

function editFailureMessage(code: string | null): string | null {
  if (!code) return null;
  if (code === "illustration_failed") return "Chưa vẽ lại được tranh. Bạn thử lại nhé.";
  if (code === "slide_has_no_image") return "Slide này không có chỗ đặt tranh.";
  if (code === "enqueue_failed") return "Hệ thống đang bận, chưa làm lại được slide. Bạn thử lại sau ít phút.";
  if (code === "edit_timed_out") return "Làm lại slide mất quá lâu nên hệ thống đã dừng. Bạn thử lại nhé.";
  return "AI chưa làm lại được slide này. Bạn thử lại nhé.";
}

function editRequestMessage(code: string | undefined): string {
  if (code === "deck_busy") return "AI đang làm lại một slide khác, chờ xong rồi thử lại nhé.";
  if (code === "stale_revision") return "Bộ slide vừa được cập nhật ở nơi khác. Đã tải lại bản mới nhất.";
  if (code === "daily_limit_reached") return "Hôm nay bạn đã dùng hết 40 lượt làm lại slide. Hãy quay lại vào ngày mai.";
  return "Chưa lưu được thay đổi. Bạn thử lại nhé.";
}

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function safeFileName(title: string, extension: string): string {
  const base = title.normalize("NFC").replace(/[\\/:*?"<>|]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 80) || "slide-bai-giang";
  return `${base}.${extension}`;
}

export function AiSlideViewer({ deckId, onDeckChanged }: { deckId: string; onDeckChanged?: () => void }) {
  const [deck, setDeck] = useState<AiSlideDeckView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [current, setCurrent] = useState(0);
  const [overflow, setOverflow] = useState<number[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [instruction, setInstruction] = useState("");
  const [imageInstruction, setImageInstruction] = useState("");
  const [exporting, setExporting] = useState<null | "pptx" | "pdf">(null);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [safeFonts, setSafeFonts] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef(0);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const shownRevision = useRef<number | null>(null);
  // Latest revision the server confirmed (from a load OR a PATCH reply), and a
  // chain that runs saves one after another — so two quick edits never race
  // on the same revision and a save never snaps another box's draft back.
  const revisionRef = useRef<number | null>(null);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async (): Promise<AiSlideDeckView | null> => {
    try {
      const response = await fetch(`/api/ai-slides/${encodeURIComponent(deckId)}`, { cache: "no-store" });
      if (!response.ok) throw new Error("load_failed");
      const body = (await response.json()) as AiSlideDeckView;
      revisionRef.current = body.revision;
      setDeck(body);
      setLoadError(false);
      return body;
    } catch {
      setLoadError(true);
      return null;
    }
  }, [deckId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while the worker owns the deck.
  useEffect(() => {
    if (!deck || !BUSY_STATUSES.has(deck.status)) return;
    const timer = window.setTimeout(() => {
      void load().then((next) => {
        if (next && !BUSY_STATUSES.has(next.status)) onDeckChanged?.();
      });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [deck, load, onDeckChanged]);

  // Reload the frame only when the stored deck actually changed, keeping the slide the teacher was on.
  useEffect(() => {
    if (!deck || deck.status !== "ready" && deck.status !== "updating") return;
    if (deck.slides.length === 0 || shownRevision.current === deck.revision) return;
    shownRevision.current = deck.revision;
    const start = currentRef.current;
    setFrameSrc(`/api/ai-slides/${encodeURIComponent(deckId)}/render?v=${deck.revision}${start > 0 ? `&slide=${start}` : ""}`);
  }, [deck, deckId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return;
      const data = event.data as { type?: string; index?: number; indexes?: number[]; slideId?: unknown; slot?: unknown; text?: unknown };
      if (data?.type === "deck-slide-changed" && typeof data.index === "number") {
        currentRef.current = data.index;
        setCurrent(data.index);
      } else if (data?.type === "deck-slide-overflow" && Array.isArray(data.indexes)) {
        setOverflow(data.indexes.filter((value) => typeof value === "number"));
      } else if (data?.type === "deck-slot-edited" && typeof data.slideId === "string" && typeof data.slot === "string" && typeof data.text === "string") {
        // Typed directly on the slide: becomes a pending change until "Lưu thay đổi".
        if (/^s[0-9]{1,4}$/u.test(data.slideId) && /^t[0-9]{1,4}$/u.test(data.slot)) {
          const key = `${data.slideId}:${data.slot}`;
          const text = data.text.slice(0, 2000);
          setDrafts((all) => ({ ...all, [key]: text }));
        }
      } else if (data?.type === "deck-escape" && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // In fullscreen the parent keeps focus, so forward navigation keys into the deck.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!document.fullscreenElement || document.fullscreenElement !== stageRef.current) return;
      if (!["ArrowRight", "ArrowLeft", "PageDown", "PageUp", " ", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      frameRef.current?.contentWindow?.postMessage({ type: "deck-key", key: event.key }, "*");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // On-slide editing is on whenever the deck is ready and not being presented.
  const editableRef = useRef(false);
  editableRef.current = deck?.status === "ready";
  const sendEditMode = useCallback(() => {
    const on = editableRef.current && document.fullscreenElement !== stageRef.current;
    frameRef.current?.contentWindow?.postMessage({ type: "deck-edit-mode", on }, "*");
  }, []);
  useEffect(() => {
    sendEditMode();
  }, [deck?.status, sendEditMode]);
  useEffect(() => {
    document.addEventListener("fullscreenchange", sendEditMode);
    return () => document.removeEventListener("fullscreenchange", sendEditMode);
  }, [sendEditMode]);

  function goTo(index: number) {
    currentRef.current = index;
    setCurrent(index);
    frameRef.current?.contentWindow?.postMessage({ type: "deck-goto", index }, "*");
  }

  function patchSlide(slideId: string, body: Record<string, unknown>): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const revision = revisionRef.current ?? deck?.revision;
      if (revision === undefined) return false;
      setNotice(null);
      const response = await fetch(`/api/ai-slides/${encodeURIComponent(deckId)}/slides/${encodeURIComponent(slideId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, revision }),
      }).catch(() => null);
      if (!response || !response.ok) {
        const error = (await response?.json().catch(() => ({})) as { error?: string } | undefined)?.error;
        setNotice(editRequestMessage(error));
        await load();
        return false;
      }
      const reply = (await response.json().catch(() => ({}))) as { revision?: unknown };
      if (typeof reply.revision === "number" && (body.action === "text" || body.action === "texts")) revisionRef.current = reply.revision;
      await load();
      return true;
    };
    const next = saveChain.current.then(run, run);
    saveChain.current = next;
    return next;
  }

  const dirty = (deck?.slides ?? []).flatMap((item) => item.texts
    .filter((text) => {
      const draft = drafts[`${item.id}:${text.slot}`];
      return draft !== undefined && draft !== text.text;
    })
    .map((text) => ({ slideId: item.id, slot: text.slot, text: drafts[`${item.id}:${text.slot}`]! })));
  const [saving, setSaving] = useState(false);

  // Warn before leaving the page with unsaved on-slide edits.
  useEffect(() => {
    if (dirty.length === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty.length]);

  async function saveAll() {
    if (dirty.length === 0 || saving) return;
    setSaving(true);
    try {
      const bySlide = new Map<string, Array<{ slot: string; text: string }>>();
      for (const edit of dirty) bySlide.set(edit.slideId, [...(bySlide.get(edit.slideId) ?? []), { slot: edit.slot, text: edit.text }]);
      for (const [slideId, edits] of bySlide) {
        const ok = await patchSlide(slideId, { action: "texts", edits });
        if (!ok) break;
        // Drop only what was saved, and only if the teacher has not typed more since.
        setDrafts((all) => {
          const next = { ...all };
          for (const edit of edits) if (next[`${slideId}:${edit.slot}`] === edit.text) delete next[`${slideId}:${edit.slot}`];
          return next;
        });
      }
    } finally {
      setSaving(false);
    }
  }

  function cancelEdits() {
    setDrafts({});
    // Reload the frame so the slide drops what was typed on it.
    setFrameSrc((src) => (src ? `${src.replace(/&r=[0-9]+$/u, "")}&r=${Date.now()}` : src));
  }

  function editFromPanel(slideId: string, slot: string, text: string) {
    setDrafts((all) => ({ ...all, [`${slideId}:${slot}`]: text }));
    frameRef.current?.contentWindow?.postMessage({ type: "deck-set-slot-text", slideId, slot, text }, "*");
  }

  function clearSlideDrafts(slideId: string) {
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith(`${slideId}:`))));
  }

  async function exportDeck(kind: "pptx" | "pdf") {
    if (!deck) return;
    setExporting(kind);
    setExportProgress(null);
    setNotice(null);
    const renderUrl = `/api/ai-slides/${encodeURIComponent(deckId)}/render`;
    try {
      if (kind === "pptx") {
        const { exportHtmlDeckToPptx } = await import("../../../lib/derivatives/html-deck-export.js");
        const result = await exportHtmlDeckToPptx(deckId, {
          title: deck.title,
          renderUrl,
          safeFonts,
          timeoutMs: 120_000,
          onProgress: ({ done, total }) => setExportProgress(`${done}/${total}`),
        });
        if (!result.editable) setNotice("Đã tải file PowerPoint dạng ảnh (chưa tách được chữ để sửa). Bạn có thể thử lại để lấy bản sửa được chữ.");
      } else {
        const [{ captureDeckImages }, { buildDeckPdfBlob }] = await Promise.all([
          import("../../../lib/derivatives/html-deck-export.js"),
          import("../../../lib/ai-slides/deck-pdf.js"),
        ]);
        const images = await captureDeckImages(deckId, { renderUrl, timeoutMs: 120_000, onProgress: ({ done, total }) => setExportProgress(`${done}/${total}`) });
        triggerDownload(await buildDeckPdfBlob(images, { title: deck.title }), safeFileName(deck.title, "pdf"));
      }
    } catch {
      setNotice(kind === "pptx" ? "Chưa tạo được file PowerPoint. Bạn thử lại nhé." : "Chưa tạo được file PDF. Bạn thử lại nhé.");
    } finally {
      setExporting(null);
      setExportProgress(null);
    }
  }

  if (loadError && !deck) {
    return <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Không tải được bộ slide. <button type="button" className="underline" onClick={() => void load()}>Thử lại</button></p>;
  }
  if (!deck) {
    return <div className="flex items-center gap-2 p-6 text-sm text-ink-600"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Đang mở bộ slide…</div>;
  }

  if (deck.status === "queued" || deck.status === "generating") {
    return <AiSlideGenerating title={deck.title} createdAt={deck.createdAt} />;
  }

  if (deck.status === "failed") {
    return (
      <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-900">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="text-sm leading-6">{deckFailureMessage(deck.errorCode)}</p>
      </div>
    );
  }

  const slide = deck.slides[current] ?? deck.slides[0];
  const updating = deck.status === "updating";
  const editError = editFailureMessage(deck.status === "ready" ? deck.errorCode : null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-ink-900">{deck.title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void stageRef.current?.requestFullscreen?.().catch(() => {})}>
            <Maximize2 className="h-4 w-4" aria-hidden="true" />Trình chiếu
          </Button>
          <Button variant="secondary" disabled={exporting !== null || updating} onClick={() => void exportDeck("pptx")}>
            {exporting === "pptx" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
            {exporting === "pptx" ? `Đang tạo PPTX ${exportProgress ?? ""}` : "Tải PPTX"}
          </Button>
          <Button variant="secondary" disabled={exporting !== null || updating} onClick={() => void exportDeck("pdf")}>
            {exporting === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}
            {exporting === "pdf" ? `Đang tạo PDF ${exportProgress ?? ""}` : "Tải PDF"}
          </Button>
          <label className="flex items-center gap-1.5 text-xs text-ink-600">
            <input type="checkbox" checked={safeFonts} onChange={(event) => setSafeFonts(event.target.checked)} />
            PPTX dùng font Arial
          </label>
        </div>
      </div>

      {notice ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">{notice}</p> : null}
      {editError ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">{editError}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_300px]">
        <nav aria-label="Danh sách slide" className="flex max-h-[70vh] flex-col gap-1 overflow-y-auto rounded-xl border border-canvas-200 bg-white p-2">
          {deck.slides.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => goTo(index)}
              className={`flex items-start gap-2 rounded-lg px-2 py-2 text-left text-sm transition ${index === current ? "bg-brand-50 font-semibold text-brand-800" : "text-ink-700 hover:bg-canvas-100"}`}
            >
              <span className="flex-1">{index + 1}. {item.title || "(không có chữ)"}</span>
              {overflow.includes(index) ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-label="Bị tràn chữ" /> : null}
            </button>
          ))}
        </nav>

        <div className="flex flex-col gap-2">
          {dirty.length > 0 ? (
            <div role="region" aria-label="Thay đổi chưa lưu" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5">
              <span className="text-sm font-medium text-amber-900">{dirty.length} thay đổi chưa lưu</span>
              <span className="flex gap-2">
                <Button variant="secondary" disabled={saving} onClick={cancelEdits}>Huỷ</Button>
                <Button disabled={saving || updating} onClick={() => void saveAll()}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                  Lưu thay đổi
                </Button>
              </span>
            </div>
          ) : null}
          <div ref={stageRef} className="relative aspect-video w-full overflow-hidden rounded-xl bg-ink-900 shadow-sm">
            {frameSrc ? (
              <iframe
                ref={frameRef}
                title={`Bộ slide: ${deck.title}`}
                src={frameSrc}
                sandbox="allow-scripts"
                onLoad={sendEditMode}
                className="absolute inset-0 h-full w-full border-0"
              />
            ) : null}
            {updating ? (
              <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/80 text-sm font-medium text-ink-800">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />AI đang làm lại slide…
              </div>
            ) : null}
          </div>
          <p className="text-xs text-ink-500">Rê chuột vào chữ trên slide để sửa trực tiếp. Chuyển slide bằng danh sách bên trái hoặc phím ← →; khi trình chiếu, nhấn Esc để thoát.</p>
        </div>

        {slide ? (
          <aside className="flex flex-col gap-4 rounded-xl border border-canvas-200 bg-white p-4" aria-label={`Sửa slide ${current + 1}`}>
            <h3 className="text-sm font-semibold text-ink-900">Slide {current + 1}</h3>
            {overflow.includes(current) ? <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">Slide này bị tràn chữ. Hãy rút gọn chữ bên dưới hoặc bấm “Làm lại slide này”.</p> : null}
            <div className="flex flex-col gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Chữ trên slide</p>
              {slide.texts.length === 0 ? <p className="text-xs text-ink-500">Slide này không có chữ.</p> : null}
              {slide.texts.map((text) => {
                const key = `${slide.id}:${text.slot}`;
                return (
                  <textarea
                    key={key}
                    aria-label={`Chữ ${text.slot} của slide ${current + 1}`}
                    className="min-h-[2.5rem] w-full resize-y rounded-md border border-canvas-300 px-2 py-1.5 text-sm text-ink-900 focus:border-brand-500 focus:outline-none"
                    rows={Math.min(5, Math.max(1, Math.ceil(text.text.length / 32)))}
                    value={drafts[key] ?? text.text}
                    disabled={updating}
                    onChange={(event) => editFromPanel(slide.id, text.slot, event.target.value)}
                  />
                );
              })}
              <p className="text-[11px] leading-4 text-ink-500">Sửa ở đây hoặc bấm thẳng vào chữ trên slide, rồi bấm “Lưu thay đổi”. Công thức viết dạng \( ... \), ví dụ \(x^2\).</p>
            </div>
            <div className="flex flex-col gap-2 border-t border-canvas-200 pt-3">
              <label htmlFor="ai-slide-redesign" className="text-xs font-semibold uppercase tracking-wide text-ink-500">Làm lại slide này</label>
              <textarea
                id="ai-slide-redesign"
                className="w-full rounded-md border border-canvas-300 px-2 py-1.5 text-sm"
                rows={2}
                maxLength={500}
                placeholder="Ví dụ: chữ to hơn, thêm ví dụ, đổi thành bảng so sánh…"
                value={instruction}
                disabled={updating}
                onChange={(event) => setInstruction(event.target.value)}
              />
              <Button variant="secondary" disabled={updating} onClick={() => void patchSlide(slide.id, { action: "redesign", ...(instruction.trim() ? { instruction: instruction.trim() } : {}) }).then((ok) => { if (ok) { setInstruction(""); clearSlideDrafts(slide.id); } })}>
                <Sparkles className="h-4 w-4" aria-hidden="true" />Làm lại slide này
              </Button>
            </div>
            {slide.hasImage ? (
              <div className="flex flex-col gap-2 border-t border-canvas-200 pt-3">
                <label htmlFor="ai-slide-redraw" className="text-xs font-semibold uppercase tracking-wide text-ink-500">Tranh minh hoạ</label>
                <input
                  id="ai-slide-redraw"
                  className="w-full rounded-md border border-canvas-300 px-2 py-1.5 text-sm"
                  maxLength={500}
                  placeholder="Muốn tranh khác thế nào? (không bắt buộc)"
                  value={imageInstruction}
                  disabled={updating}
                  onChange={(event) => setImageInstruction(event.target.value)}
                />
                <Button variant="secondary" disabled={updating} onClick={() => void patchSlide(slide.id, { action: "redraw", ...(imageInstruction.trim() ? { instruction: imageInstruction.trim() } : {}) }).then((ok) => { if (ok) setImageInstruction(""); })}>
                  {slide.imageReady ? <RefreshCw className="h-4 w-4" aria-hidden="true" /> : <ImageIcon className="h-4 w-4" aria-hidden="true" />}
                  {slide.imageReady ? "Vẽ lại tranh" : "Vẽ tranh"}
                </Button>
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
