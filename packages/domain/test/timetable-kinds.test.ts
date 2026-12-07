import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TIMETABLE_KIND_LABELS, TIMETABLE_KIND_ORDER } from "../src/timetable/kinds.js";

const TIMETABLE_SRC_DIR = fileURLToPath(new URL("../src/timetable/", import.meta.url));

describe("TIMETABLE_KIND_LABELS", () => {
  it("has a Vietnamese label for every kind in TIMETABLE_KIND_ORDER", () => {
    for (const kind of TIMETABLE_KIND_ORDER) {
      expect(TIMETABLE_KIND_LABELS[kind]).toBeTruthy();
      expect(typeof TIMETABLE_KIND_LABELS[kind]).toBe("string");
    }
    expect(Object.keys(TIMETABLE_KIND_LABELS).sort()).toEqual([...TIMETABLE_KIND_ORDER].sort());
  });
});

// This is the guard that would have caught the original defect: Tailwind
// classes for the timetable kinds were once defined in this very file, but
// Tailwind's `content` globs (apps/web/tailwind.config.ts) never scan
// `packages/domain`, so those classes compiled fine and silently produced no
// CSS at all — the legend rendered dots for only 2 of 6 kinds. Presentation
// now lives in apps/web/components/timetable/kind-styles.ts instead; this
// test fails loudly the moment a Tailwind colour class creeps back into
// packages/domain/src/timetable/, instead of failing silently in the browser.
describe("packages/domain/src/timetable/ stays free of Tailwind classes", () => {
  const TAILWIND_COLOR_CLASS = /\b(bg|text|border|ring|hover:bg)-(sky|amber|rose|orange|violet|emerald|slate|gray|red|green|blue|yellow|indigo|purple|pink)-[0-9]{2,3}\b/;

  it("contains no Tailwind-looking colour class in any source file", () => {
    const files = readdirSync(TIMETABLE_SRC_DIR).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const file of files) {
      const content = readFileSync(new URL(file, `file://${TIMETABLE_SRC_DIR}`), "utf8");
      if (TAILWIND_COLOR_CLASS.test(content)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
