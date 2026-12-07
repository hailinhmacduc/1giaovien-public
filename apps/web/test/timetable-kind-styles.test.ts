import { describe, expect, it } from "vitest";
import { TIMETABLE_KIND_ORDER } from "@soanday/domain";
import { TIMETABLE_KIND_STYLES } from "../components/timetable/kind-styles.js";

describe("TIMETABLE_KIND_STYLES", () => {
  it("covers all six kinds with both class fields non-empty", () => {
    for (const kind of TIMETABLE_KIND_ORDER) {
      const style = TIMETABLE_KIND_STYLES[kind];
      expect(style).toBeTruthy();
      expect(style.cellClass.length).toBeGreaterThan(0);
      expect(style.titleClass.length).toBeGreaterThan(0);
    }
    expect(Object.keys(TIMETABLE_KIND_STYLES).sort()).toEqual([...TIMETABLE_KIND_ORDER].sort());
  });
});
