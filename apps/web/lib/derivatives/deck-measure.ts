/**
 * Client-side "measure the rendered deck for PowerPoint export".
 *
 * The deck HTML lives in an opaque-origin sandboxed iframe (see
 * `derivative-render.ts`), and the actual measurement — box geometry, text
 * styling, and text/formula runs — has to happen INSIDE that sandbox, against
 * the real laid-out DOM. `measureDeck` here only drives the bridge the render
 * route inlines: open a hidden iframe onto the export-mode render, ask it to
 * measure itself via `{type:'deck-measure', requestId}`, and resolve with
 * what comes back. This mirrors `captureDeckImages` in `html-deck-export.ts`
 * almost exactly, down to reusing the same `deck-export-ready` handshake (the
 * export-mode render route inlines both the image-capture bridge and this
 * measurement bridge together, since both need the same inlined
 * `htmlToImage` rasteriser).
 */

import { abortError } from "./abort-error.js";

export interface MeasuredRun {
  kind: "text" | "math";
  value: string;
}

export interface MeasuredBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  fontFamily: string;
  fontSizePx: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: "left" | "center" | "right";
  lineHeightPx: number;
  runs: MeasuredRun[];
}

export interface MeasuredSlide {
  /** JPEG data URL of the slide with every `[data-slot]`/`.deck-math` hidden. */
  background: string;
  w: number;
  h: number;
  boxes: MeasuredBox[];
  /**
   * Speaker notes for the slide, read off the rendered `.slide` element's
   * `data-speaker-notes` attribute (see `measureBridgeScript` in
   * `derivative-render.ts`). `[]` when the slide has no notes, the
   * attribute is missing, or it fails to parse as a JSON array of strings.
   */
  notes: string[];
}

const MATH_DELIMITER = /\\\(([\s\S]*?)\\\)/g;

/**
 * Splits a plain string on `\(...\)` formula delimiters into ordered
 * text/math runs, dropping empty text runs at the edges. The in-deck
 * measurement bridge inlined into `derivative-render.ts` carries an
 * identical copy of this function as a plain string (it runs with no module
 * system inside the sandboxed iframe) — keep the two in sync.
 */
export function splitRuns(value: string): MeasuredRun[] {
  const runs: MeasuredRun[] = [];
  let lastIndex = 0;
  for (const match of value.matchAll(MATH_DELIMITER)) {
    const index = match.index ?? 0;
    if (index > lastIndex) runs.push({ kind: "text", value: value.slice(lastIndex, index) });
    runs.push({ kind: "math", value: match[1] ?? "" });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < value.length) runs.push({ kind: "text", value: value.slice(lastIndex) });
  return runs;
}

/**
 * Opens a hidden export-mode iframe, asks the deck to measure itself, and
 * resolves with per-slide box/run/style data. Rejects on timeout or a bridge
 * error. Only accepts messages from the very iframe we created (the sandbox
 * origin is opaque/"null", so the sender is identified by the shared
 * `requestId`, exactly like `captureDeckImages`).
 */
export function measureDeck(
  derivativeId: string,
  opts: { timeoutMs?: number; signal?: AbortSignal; renderUrl: string },
): Promise<MeasuredSlide[]> {
  const timeoutMs = opts.timeoutMs ?? 60000;
  return new Promise<MeasuredSlide[]>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(abortError());
      return;
    }
    const requestId =
      typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `deck-measure-${Date.now()}-${Math.random()}`;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.cssText = "position:fixed;left:-99999px;top:0;width:1280px;height:720px;border:0;opacity:0;pointer-events:none;";
    iframe.src = `${opts.renderUrl}?mode=export&requestId=${encodeURIComponent(requestId)}`;

    let settled = false;
    let requested = false;
    const requestMeasure = () => {
      if (settled || requested) return;
      requested = true;
      try {
        iframe.contentWindow?.postMessage({ type: "deck-measure", requestId }, "*");
      } catch {
        finish(() => reject(new Error("measure-postmessage-failed")));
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
      const d = event.data as { type?: string; requestId?: string; ok?: boolean; slides?: MeasuredSlide[]; error?: string };
      if (!d || typeof d.type !== "string" || d.requestId !== requestId) return;
      if (d.type === "deck-export-ready") {
        requestMeasure();
        return;
      }
      if (d.type === "deck-measure-done") {
        if (d.ok && Array.isArray(d.slides)) finish(() => resolve(d.slides as MeasuredSlide[]));
        else finish(() => reject(new Error(d.error || "measure-failed")));
      }
    };

    const timer = setTimeout(() => finish(() => reject(new Error("measure-timeout"))), timeoutMs);

    iframe.addEventListener("load", () => {
      // Fallback for cached/older render responses without the ready bridge.
      window.setTimeout(requestMeasure, 50);
    });
    window.addEventListener("message", onMessage);
    opts.signal?.addEventListener("abort", onAbort);
    document.body.appendChild(iframe);
  });
}
