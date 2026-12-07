/**
 * Client-side "download an AI Slide Canvas deck as PowerPoint (.pptx)".
 *
 * The deck HTML lives in an opaque-origin sandboxed iframe, so the app can never
 * read its pixels directly. Instead the render route (`?mode=export`) inlines a
 * rasteriser + bridge that, on a `{type:'deck-export'}` postMessage, turns every
 * slide into a JPEG and posts the images back (see derivative-render.ts). Here we
 * drive that bridge from a hidden iframe, then assemble the images into a .pptx
 * with pptxgenjs (its browser bundle) and hand the file to the browser to save —
 * no server-side headless Chrome anywhere.
 *
 * `exportHtmlDeckToPptx` prefers a REAL editable .pptx: `measureDeck` (same
 * hidden-iframe bridge, a sibling `{type:'deck-measure'}` message) reads box
 * geometry and text/math runs straight from the laid-out DOM, and
 * `buildEditableDeckPptx` (pptx-editable.ts) turns that into background image
 * + real text boxes + real Equations.
 *
 * Any measurement failure — timeout, bridge error, empty result, a bug in the
 * builder — falls back to this file's original image-only path
 * (`captureDeckImages` + `buildDeckPptxBlob`) so the teacher still gets a
 * file. That fallback is NEVER silent: the real error goes to `console.error`
 * and `exportHtmlDeckToPptx` resolves with `{ editable: false }` so the
 * calling dialog can say, in Vietnamese, that the file just downloaded is
 * pictures only. Losing editable text and speaker notes without a word would
 * be this pipeline's headline feature failing in silence.
 *
 * `renderUrl` is the deck's export-capable render route
 * (`/api/ai-slides/:id/render`); the bridge is loaded with `?mode=export`.
 */

import { abortError, isAbortError } from "./abort-error.js";

export interface DeckImage {
  /** JPEG data URL of one slide. */
  data: string;
  /** Rendered CSS pixel width/height of the slide (used to keep the pptx aspect). */
  w: number;
  h: number;
}

const EMU_SLIDE_WIDTH_IN = 13.333; // pptxgenjs 16:9 widescreen width in inches

/**
 * Builds a .pptx Blob with one full-bleed image per slide. The slide size is
 * derived from the first image's aspect ratio so images are never distorted
 * (decks are 16:9, but this stays correct for any ratio). Pure and testable:
 * the only side effect is loading pptxgenjs lazily.
 */
export async function buildDeckPptxBlob(images: DeckImage[], opts: { title?: string } = {}): Promise<Blob> {
  const [first] = images;
  if (!first) throw new Error("no-images");
  const mod = await import("pptxgenjs");
  const PptxGenJS = (mod as unknown as { default: new () => PptxLike }).default;
  const pptx = new PptxGenJS();

  const width = EMU_SLIDE_WIDTH_IN;
  const ratio = first.w > 0 ? first.h / first.w : 9 / 16;
  const height = Math.round(width * ratio * 1000) / 1000;
  pptx.defineLayout({ name: "DECK", width, height });
  pptx.layout = "DECK";
  if (opts.title) pptx.title = opts.title;

  for (const img of images) {
    const slide = pptx.addSlide();
    slide.addImage({ data: img.data, x: 0, y: 0, w: width, h: height });
  }
  return (await pptx.write({ outputType: "blob" })) as Blob;
}

/** Minimal shape of pptxgenjs we rely on — keeps the dynamic import typed. */
interface PptxLike {
  defineLayout(opts: { name: string; width: number; height: number }): void;
  layout: string;
  title?: string;
  addSlide(): { addImage(opts: { data: string; x: number; y: number; w: number; h: number }): void };
  write(opts: { outputType: "blob" }): Promise<unknown>;
}

/** Safe, readable .pptx filename from a lesson title (fallback when empty). */
export function deckFileName(title: string | undefined): string {
  const base = (title ?? "").trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return `${base || "bai-giang"}.pptx`;
}

export interface ExportProgress { done: number; total: number }

/**
 * Opens a hidden export iframe, asks the deck to rasterise itself, and resolves
 * with the captured slide images. Rejects on timeout or a bridge error. Only
 * accepts messages coming from the very iframe we created (the sandbox origin is
 * opaque/"null", so we identify the sender by window reference, not by origin).
 */
export function captureDeckImages(
  derivativeId: string,
  opts: { onProgress?: (p: ExportProgress) => void; timeoutMs?: number; signal?: AbortSignal; renderUrl: string },
): Promise<DeckImage[]> {
  const timeoutMs = opts.timeoutMs ?? 60000;
  return new Promise<DeckImage[]>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(abortError());
      return;
    }
    const requestId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `deck-export-${Date.now()}-${Math.random()}`;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    // Keep the frame paintable: Chromium suspends requestAnimationFrame and
    // rasterisation work in `visibility:hidden` frames. Opacity plus an
    // off-screen position keeps it invisible without stopping the export bridge.
    iframe.style.cssText = "position:fixed;left:-99999px;top:0;width:1280px;height:720px;border:0;opacity:0;pointer-events:none;";
    iframe.src = `${opts.renderUrl}?mode=export&requestId=${encodeURIComponent(requestId)}`;

    let settled = false;
    let exportRequested = false;
    const requestExport = () => {
      if (settled || exportRequested) return;
      exportRequested = true;
      try {
        iframe.contentWindow?.postMessage({ type: "deck-export", requestId }, "*");
      } catch {
        finish(() => reject(new Error("export-postmessage-failed")));
      }
    };
    const onAbort = () => finish(() => reject(abortError()));
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      opts.signal?.removeEventListener("abort", onAbort);
      clearTimeout(timer);
      iframe.remove();
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onMessage = (event: MessageEvent) => {
      const d = event.data as { type?: string; requestId?: string; ok?: boolean; images?: DeckImage[]; error?: string; done?: number; total?: number };
      if (!d || typeof d.type !== "string" || d.requestId !== requestId) return;
      if (d.type === "deck-export-ready") {
        requestExport();
        return;
      }
      if (d.type === "deck-export-progress" && typeof d.done === "number" && typeof d.total === "number") {
        opts.onProgress?.({ done: d.done, total: d.total });
        return;
      }
      if (d.type === "deck-export-done") {
        if (d.ok && Array.isArray(d.images) && d.images.length) finish(() => resolve(d.images as DeckImage[]));
        else finish(() => reject(new Error(d.error || "export-failed")));
      }
    };

    const timer = setTimeout(() => finish(() => reject(new Error("export-timeout"))), timeoutMs);

    iframe.addEventListener("load", () => {
      // Fallback for cached/older render responses without the ready bridge.
      window.setTimeout(requestExport, 50);
    });
    window.addEventListener("message", onMessage);
    opts.signal?.addEventListener("abort", onAbort);
    document.body.appendChild(iframe);
  });
}

/** Hands a Blob to the browser as a file download. */
function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export interface DeckExportResult {
  /**
   * `false` when the editable path failed and the teacher was handed a
   * picture-only .pptx instead — no editable text, no speaker notes. The
   * caller MUST tell them; the file downloads either way.
   */
  editable: boolean;
}

/** End-to-end: measure the deck → build an editable .pptx → download, falling back (loudly) to the image-only path when measurement or the builder fails. */
export async function exportHtmlDeckToPptx(
  derivativeId: string,
  opts: { title?: string; onProgress?: (p: ExportProgress) => void; timeoutMs?: number; safeFonts?: boolean; signal?: AbortSignal; renderUrl: string },
): Promise<DeckExportResult> {
  const editable = await tryBuildEditableDeck(derivativeId, opts);
  if (editable) {
    triggerDownload(editable, deckFileName(opts.title));
    return { editable: true };
  }
  const blob = await buildImageOnlyDeck(derivativeId, opts);
  triggerDownload(blob, deckFileName(opts.title));
  return { editable: false };
}

/**
 * Measures the deck and builds a real, editable .pptx. Returns `null` when
 * that isn't possible, having first written the real cause to `console.error`
 * — the only diagnosis anyone gets for "my .pptx has no editable text".
 * An abort is re-thrown rather than swallowed: the teacher cancelled, so
 * there is nothing to fall back to.
 */
async function tryBuildEditableDeck(
  derivativeId: string,
  opts: { title?: string; timeoutMs?: number; safeFonts?: boolean; signal?: AbortSignal; renderUrl: string },
): Promise<Blob | null> {
  try {
    const { measureDeck } = await import("./deck-measure.js");
    const slides = await measureDeck(derivativeId, { timeoutMs: opts.timeoutMs, signal: opts.signal, renderUrl: opts.renderUrl });
    if (slides.length === 0) {
      console.error("[deck-export] editable .pptx unavailable: deck measured to zero slides; falling back to an image-only file", { derivativeId });
      return null;
    }
    const { buildEditableDeckPptx } = await import("./pptx-editable.js");
    return await buildEditableDeckPptx(slides, { title: opts.title, safeFonts: opts.safeFonts });
  } catch (error) {
    if (isAbortError(error)) throw error;
    console.error("[deck-export] editable .pptx failed; falling back to an image-only file", { derivativeId }, error);
    return null;
  }
}

/** Original image-only export path — the fallback used whenever the editable path above could not produce a file. */
async function buildImageOnlyDeck(
  derivativeId: string,
  opts: { title?: string; onProgress?: (p: ExportProgress) => void; timeoutMs?: number; signal?: AbortSignal; renderUrl: string },
): Promise<Blob> {
  const images = await captureDeckImages(derivativeId, opts);
  return buildDeckPptxBlob(images, { title: opts.title });
}
