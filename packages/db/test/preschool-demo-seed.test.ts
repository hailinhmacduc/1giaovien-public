import { describe, expect, it } from "vitest";
import {
  DEMO_SEED_MARKER,
  buildPreschoolDemoSeed,
} from "../scripts/preschool-demo-seed.mjs";

describe("preschool demo seed", () => {
  it("builds a complete, repeatable local fixture for every preschool surface", () => {
    const first = buildPreschoolDemoSeed("2026-09-13");
    const second = buildPreschoolDemoSeed("2026-09-13");

    expect(first).toEqual(second);
    expect(first.classes).toHaveLength(5);
    expect(first.classes.filter((item) => item.status === "active")).toHaveLength(4);
    expect(first.children).toHaveLength(33);
    expect(first.children.filter((item) => item.status === "active")).toHaveLength(32);
    expect(first.children.filter((item) => item.classId === first.activeClassId && item.status === "active")).toHaveLength(8);
    expect(first.attendance).toHaveLength(160);
    expect(new Set(first.attendance.map((item) => item.status))).toEqual(
      new Set(["present", "late", "excused_absent", "unexcused_absent"]),
    );
    expect(first.plans).toHaveLength(13);
    expect(first.events).toHaveLength(8);
    expect(new Set(first.events.map((item) => item.type))).toEqual(new Set(["teaching", "activity", "meeting", "birthday", "field_trip", "custom"]));
    expect(first.plans.filter((item) => item.archived)).toHaveLength(5);
    expect(first.plans.find((item) => item.kind === "week")?.content.steps).toHaveLength(5);
    expect(new Set(first.plans.map((item) => item.ageGroup))).toEqual(new Set(["nursery", "3-4", "4-5", "5-6"]));
    expect(first.classes.every((item) => item.notes?.includes(DEMO_SEED_MARKER))).toBe(true);
  });
});
