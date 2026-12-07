import { describe, expect, it } from "vitest";

import { isSystemCertificationLifecycleEligible } from "../src/textbook-system-source-eligibility";

describe("system certification source lifecycle eligibility", () => {
  it.each([
    ["processing", "review", "structure_review", true],
    ["review", "completed", "completed", true],
    ["review", "review", "structure_review", false],
    ["processing", "completed", "completed", false],
    ["processing", "review", "asset_review", false],
    ["published", "completed", "completed", false],
    ["processing", "processing", "extracting", false],
  ] as const)("maps %s/%s/%s to %s", (editionContentStatus, ingestionStatus, ingestionStage, expected) => {
    expect(isSystemCertificationLifecycleEligible({ editionContentStatus, ingestionStatus, ingestionStage })).toBe(expected);
  });
});
