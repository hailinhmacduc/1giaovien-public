import { describe, expect, it } from "vitest";
import { normalizeSuggestionJobError } from "../lib/curriculum/suggestion-job.js";

describe("curriculum suggestion job errors", () => {
  it("preserves deterministic service errors and normalizes provider failures", () => {
    expect(normalizeSuggestionJobError("suggestion_error:needs_sgk_source")).toBe("needs_sgk_source");
    expect(normalizeSuggestionJobError("suggestion_error:invalid_ai_output")).toBe("invalid_ai_output");
    expect(normalizeSuggestionJobError("upstream request timed out")).toBe("ai_timeout");
    expect(normalizeSuggestionJobError("502 bad gateway")).toBe("ai_unavailable");
  });
});
