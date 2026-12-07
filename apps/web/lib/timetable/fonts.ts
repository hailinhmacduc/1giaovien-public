import { readFileSync } from "node:fs";
import path from "node:path";
import type { WeekPdfFontBytes } from "./pdf-render.js";

let cached: WeekPdfFontBytes | null = null;

/**
 * Reads the Be Vietnam Pro font files bundled for the timetable PDF export.
 *
 * Anchored to `process.cwd()` rather than a path built from
 * `import.meta.url` or a bundler-relative import: Next's output file
 * tracer (see next.config.mjs's `outputFileTracingIncludes` for this route)
 * only ships files it can statically see referenced, and `process.cwd()` +
 * a literal string is exactly what a route can rely on at runtime in both
 * `next dev` and a built `next start` — `process.cwd()` is the app's own
 * root (`apps/web`) in both cases, matching where `assets/fonts/` lives.
 *
 * Cached after the first successful read — the bytes never change while
 * the server process is alive, and re-reading two ~130KB files on every
 * PDF download would be pure waste.
 */
export function loadTimetableFonts(): WeekPdfFontBytes {
  if (cached) return cached;
  const dir = path.join(process.cwd(), "assets", "fonts");
  cached = {
    regular: readFileSync(path.join(dir, "BeVietnamPro-Regular.ttf")),
    bold: readFileSync(path.join(dir, "BeVietnamPro-Bold.ttf")),
  };
  return cached;
}
