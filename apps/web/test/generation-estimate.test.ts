import { describe, expect, it } from "vitest";
import { estimateGeneration, formatElapsed, timestampAtObservation } from "../lib/lessons/generation-estimate.js";

const stageUpdatedAt = "2026-08-31T08:00:00Z";

describe("lesson generation estimates", () => {
  it.each([
    ["queued", "Dự kiến còn khoảng 4–7 phút", 4, 7],
    ["retrieving", "Dự kiến còn khoảng 4–6 phút", 4, 6],
    ["planning", "Dự kiến còn khoảng 3–5 phút", 3, 5],
    ["generating", "Dự kiến còn khoảng 2–4 phút", 2, 4],
    ["validating", "Dự kiến còn tối đa 2 phút", 0, 2],
  ] as const)("keeps the %s stage contract visible while it is within its estimate", (stage, label, minRemainingMinutes, maxRemainingMinutes) => {
    expect(estimateGeneration(stage, stageUpdatedAt, new Date("2026-08-31T08:01:00Z"))).toMatchObject({
      label,
      overdue: false,
      minRemainingMinutes,
      maxRemainingMinutes,
    });
  });

  it("does not count a stage range below its backend-stage contract", () => {
    expect(estimateGeneration("generating", stageUpdatedAt, new Date("2026-08-31T08:03:59Z"))).toMatchObject({
      label: "Dự kiến còn khoảng 2–4 phút",
      overdue: false,
      minRemainingMinutes: 2,
      maxRemainingMinutes: 4,
    });
  });

  it("changes only an overlong stage to the truthful still-working message", () => {
    expect(estimateGeneration("generating", stageUpdatedAt, new Date("2026-08-31T08:05:00Z"))).toMatchObject({
      label: "AI đang rà soát thêm nội dung — tiến trình vẫn hoạt động.",
      overdue: true,
      minRemainingMinutes: 2,
      maxRemainingMinutes: 4,
    });
  });

  it("handles completed work and malformed timestamps without inventing elapsed time", () => {
    expect(estimateGeneration("completed", stageUpdatedAt, new Date("2026-08-31T08:01:00Z"))).toMatchObject({
      label: "Đã hoàn tất",
      overdue: false,
      minRemainingMinutes: 0,
      maxRemainingMinutes: 0,
    });
    expect(formatElapsed("not-a-date", new Date("2026-08-31T08:02:05Z"))).toBe("0 phút 00 giây");
  });

  it("formats elapsed time from the authoritative creation timestamp", () => {
    expect(formatElapsed("2026-08-31T08:00:00Z", new Date("2026-08-31T08:02:05Z"))).toBe("2 phút 05 giây");
  });

  it.each(["not-a-date", "2026-08-31T08:10:00Z", undefined])(
    "captures one stable observation timestamp when the server timestamp is unusable: %s",
    (timestamp) => {
      expect(timestampAtObservation(timestamp, new Date("2026-08-31T08:00:00Z")))
        .toBe("2026-08-31T08:00:00.000Z");
    },
  );

  it("keeps a valid server timestamp instead of replacing it with client time", () => {
    expect(timestampAtObservation("2026-08-31T07:59:00Z", new Date("2026-08-31T08:00:00Z")))
      .toBe("2026-08-31T07:59:00Z");
  });
});
