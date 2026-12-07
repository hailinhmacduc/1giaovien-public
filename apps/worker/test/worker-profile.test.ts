import { describe, expect, it } from "vitest";

import { QUEUE } from "@soanday/domain";
import {
  parseWorkerProfile,
  profileStartsBillingReconciler,
  profileStartsLessonRewriteDispatcher,
  profileStartsPreschoolReconciler,
  profileStartsSlideIntakeCleanup,
  profileStartsTextbookReconcilers,
  profileStartsZaloReconcilers,
  queueNamesForProfile,
} from "../src/worker-profile.js";

describe("worker profiles", () => {
  it("defaults an unset profile to the backward-compatible all pool", () => {
    expect(parseWorkerProfile(undefined)).toBe("all");
    expect(parseWorkerProfile("")).toBe("all");
    expect(queueNamesForProfile("all")).toEqual([
      QUEUE.generate,
      QUEUE.suggest,
      QUEUE.lessonRewrite,
      QUEUE.interactiveFast,
      QUEUE.interactiveAuthoring,
      QUEUE.quality,
      QUEUE.render,
      QUEUE.derivative,
      QUEUE.worksheet,
      QUEUE.worksheetExport,
      QUEUE.textbookIngest,
      QUEUE.textbookChunk,
      QUEUE.textbookPrepare,
      QUEUE.textbookCertify,
      QUEUE.slideIntake,
      QUEUE.slideCanvas,
      QUEUE.preschoolGenerate,
      QUEUE.examExtract,
      QUEUE.examGenerate,
      QUEUE.examAuthor,
    ]);
  });

  it("maps each dedicated profile to its exact non-overlapping queue set", () => {
    expect(queueNamesForProfile("fast")).toEqual([
      QUEUE.suggest,
      QUEUE.interactiveFast,
    ]);
    expect(queueNamesForProfile("authoring")).toEqual([
      QUEUE.generate,
      QUEUE.lessonRewrite,
      QUEUE.worksheet,
      QUEUE.interactiveAuthoring,
      QUEUE.slideIntake,
      QUEUE.slideCanvas,
      QUEUE.preschoolGenerate,
    ]);
    // Đề kiểm tra cũng là học liệu sinh ra từ tài liệu, nên đi cùng nhóm media.
    expect(queueNamesForProfile("media")).toEqual([
      QUEUE.derivative,
      QUEUE.examExtract,
      QUEUE.examGenerate,
      QUEUE.examAuthor,
    ]);
    expect(queueNamesForProfile("render")).toEqual([
      QUEUE.quality,
      QUEUE.render,
      QUEUE.worksheetExport,
    ]);
    expect(queueNamesForProfile("textbook")).toEqual([
      QUEUE.textbookIngest,
      QUEUE.textbookChunk,
      QUEUE.textbookPrepare,
      QUEUE.textbookCertify,
    ]);
  });

  it("rejects an invalid profile instead of silently consuming every queue", () => {
    expect(() => parseWorkerProfile("everything")).toThrow("invalid WORKER_PROFILE 'everything'");
    expect(() => parseWorkerProfile("ALL")).toThrow("invalid WORKER_PROFILE 'ALL'");
  });

  it("scopes reconcilers to the profiles that own their work", () => {
    expect(profileStartsTextbookReconcilers("all")).toBe(true);
    expect(profileStartsTextbookReconcilers("textbook")).toBe(true);
    expect(profileStartsTextbookReconcilers("authoring")).toBe(false);
    expect(profileStartsTextbookReconcilers("fast")).toBe(false);

    expect(profileStartsBillingReconciler("all")).toBe(true);
    expect(profileStartsBillingReconciler("authoring")).toBe(true);
    expect(profileStartsBillingReconciler("textbook")).toBe(false);
    expect(profileStartsBillingReconciler("fast")).toBe(false);

    expect(profileStartsLessonRewriteDispatcher("all")).toBe(true);
    expect(profileStartsLessonRewriteDispatcher("authoring")).toBe(true);
    expect(profileStartsLessonRewriteDispatcher("textbook")).toBe(false);
    expect(profileStartsLessonRewriteDispatcher("fast")).toBe(false);

    expect(profileStartsPreschoolReconciler("all")).toBe(true);
    expect(profileStartsPreschoolReconciler("authoring")).toBe(true);
    expect(profileStartsPreschoolReconciler("textbook")).toBe(false);
    expect(profileStartsPreschoolReconciler("fast")).toBe(false);

    expect(profileStartsSlideIntakeCleanup("all")).toBe(true);
    expect(profileStartsSlideIntakeCleanup("authoring")).toBe(true);
    expect(profileStartsSlideIntakeCleanup("textbook")).toBe(false);
    expect(profileStartsSlideIntakeCleanup("fast")).toBe(false);

    // Hai vòng lặp Zalo dùng chung con trỏ getUpdates và cột chống gửi trùng,
    // nên chúng chỉ được chạy ở một hồ sơ — hai bản sao song song sẽ giành
    // nhau update và gửi bản tin sáng hai lần.
    expect(profileStartsZaloReconcilers("all")).toBe(true);
    expect(profileStartsZaloReconcilers("authoring")).toBe(true);
    expect(profileStartsZaloReconcilers("textbook")).toBe(false);
    expect(profileStartsZaloReconcilers("fast")).toBe(false);
  });
});
