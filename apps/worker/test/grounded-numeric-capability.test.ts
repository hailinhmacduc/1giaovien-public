import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { GroundingPackV1 } from "@soanday/domain";

import { materializeGroundedPlan } from "../src/jobs/generate-lesson.js";

const here = fileURLToPath(new URL(".", import.meta.url));

const scope = {
  gradeId: 2,
  subjectId: "11111111-1111-1111-1111-111111111111",
  editionId: "b65ac26f-1498-449c-87e0-3a973c448307",
  textbookLessonId: "08e8b101-47da-4b5e-9f95-926508c65fc1",
};

/**
 * The shape EVERY certified lesson in production actually has: text chunks and
 * nothing else. `textbook_system_certification_assets` is empty, so all of the
 * certified lessons report `capabilities = {text}`.
 */
const textOnlyPack: GroundingPackV1 = {
  schemaVersion: "grounding-pack-v1",
  scope,
  textbookLabel: "Toán 2 – Bài 2",
  lessonTitle: "Bài 2. Tia số. Số liền trước, số liền sau",
  pageStart: 10,
  pageEnd: 12,
  evidence: [{
    ref: "T1",
    kind: "text",
    sourceId: "44444444-4444-4444-8444-444444444444",
    chunkId: "55555555-5555-4555-8555-555555555555",
    assetId: null,
    editionId: scope.editionId,
    pageStart: 10,
    pageEnd: 11,
    contentHash: "a".repeat(64),
    headingPath: ["Tia số"],
    text: "Tia số. Số liền trước, số liền sau.",
    label: null,
    caption: null,
  }],
};

/** The same lesson if its formulas HAD been digitised into certified assets. */
const packWithFormula: GroundingPackV1 = {
  ...textOnlyPack,
  evidence: [
    ...textOnlyPack.evidence,
    {
      ref: "T2",
      kind: "formula",
      sourceId: "66666666-6666-4666-8666-666666666666",
      chunkId: "77777777-7777-4777-8777-777777777777",
      assetId: null,
      editionId: scope.editionId,
      pageStart: 11,
      pageEnd: 11,
      contentHash: "b".repeat(64),
      headingPath: ["Tia số"],
      text: "5 + 1 = 6",
      label: "Số liền sau",
      caption: null,
    },
  ],
};

/**
 * A schema-valid grounded draft where one NON-formation activity carries no
 * `sourceRefs` and mentions numbers — exactly what the writer is told to
 * produce when the pack has no formula assets, and what a bài about "tia số"
 * cannot avoid producing.
 */
function draftWithUncitedNumbers(): unknown {
  const draft = JSON.parse(readFileSync(
    join(here, "../../../packages/ai-contracts/fixtures/toan-lop12-v2.json"),
    "utf8",
  )).plan;
  draft.citations = [{ ref: "T1" }];
  for (const activity of draft.activities) {
    activity.content = ["Nêu nội dung trọng tâm của bài học."];
    activity.product = ["Bản trình bày ngắn của học sinh."];
    activity.organization = {
      transfer: ["GV giao nhiệm vụ học tập."],
      perform: ["HS đọc nguồn và trao đổi."],
      report: ["HS trình bày kết quả."],
      conclude: ["GV chuẩn hoá nội dung."],
    };
    activity.sourceRefs = ["T1"];
  }
  const luyenTap = draft.activities.find((activity: { phase: string }) => activity.phase === "luyen_tap");
  luyenTap.sourceRefs = [];
  luyenTap.content = ["Chia lớp thành 4 nhóm, mỗi nhóm đếm tiếp 5 số trên tia số: 6, 7, 8, 9, 10."];
  return draft;
}

describe("grounded numeric claims against a text-only certified pack", () => {
  it("accepts uncited numbers when the pack has no formula assets to cite", () => {
    const result = materializeGroundedPlan(draftWithUncitedNumbers(), textOnlyPack);

    expect(result).toMatchObject({ ok: true });
  });

  it("still rejects uncited numbers when the pack does hold formula assets", () => {
    const result = materializeGroundedPlan(draftWithUncitedNumbers(), packWithFormula);

    expect(result).toMatchObject({
      ok: false,
      code: "invalid_sgk_citation",
      errors: ["grounded_numeric_evidence_required"],
    });
  });
});
