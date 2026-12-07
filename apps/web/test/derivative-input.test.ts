import { describe, expect, it } from "vitest";
import { classifyDerivativeSources, hashDerivativeConfig, parseDerivativeRequest } from "../lib/derivatives/derivative-input.js";

const SOURCE_A = "11111111-1111-4111-8111-111111111111";
const SOURCE_B = "22222222-2222-4222-8222-222222222222";

describe("derivative input", () => {
  it("normalizes defaults and rejects unknown keys", () => {
    const parsed = parseDerivativeRequest({ versionId: "v1", kind: "quiz" });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.config).toEqual({
      sourceDocumentIds: [],
      questionCount: 10,
      questionTypes: ["multiple_choice", "short_answer", "true_false"],
      difficultyDistribution: { remember: 25, understand: 35, apply: 30, advanced: 10 },
      includeAnswerKey: true,
    });
    expect(parseDerivativeRequest({ versionId: "v1", kind: "quiz", nope: true }).ok).toBe(false);
    expect(parseDerivativeRequest({ versionId: "v1", kind: "quiz", config: { slideCount: 5 } }).ok).toBe(false);
    expect(parseDerivativeRequest({ versionId: "v1", kind: "quiz", config: { questionCount: 51 } })).toMatchObject({ ok: false });
  });

  it("canonicalizes set-like config before hashing", () => {
    const first = parseDerivativeRequest({ versionId: "v1", kind: "quiz", config: { sourceDocumentIds: [SOURCE_B, SOURCE_A], questionTypes: ["true_false", "short_answer"] } });
    const second = parseDerivativeRequest({ versionId: "v1", kind: "quiz", config: { questionTypes: ["short_answer", "true_false"], sourceDocumentIds: [SOURCE_A, SOURCE_B, SOURCE_A] } });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.config).toEqual(second.value.config);
    expect(hashDerivativeConfig(first.value.config)).toBe(hashDerivativeConfig(second.value.config));

    const changed = parseDerivativeRequest({ versionId: "v1", kind: "quiz", config: { sourceDocumentIds: [SOURCE_A], questionCount: 11 } });
    expect(changed.ok).toBe(true);
    if (changed.ok) expect(hashDerivativeConfig(first.value.config)).not.toBe(hashDerivativeConfig(changed.value.config));
  });

  it("distinguishes not-ready and cross-tenant source documents", () => {
    expect(classifyDerivativeSources([SOURCE_A], [{ id: SOURCE_A, organization_id: "org-a", status: "processing" }], "org-a")).toEqual({ ok: false, status: 400, error: "source_not_ready" });
    expect(classifyDerivativeSources([SOURCE_A], [{ id: SOURCE_A, organization_id: "org-b", status: "ready" }], "org-a")).toEqual({ ok: false, status: 403, error: "source_forbidden" });
    expect(classifyDerivativeSources([SOURCE_A], [{ id: SOURCE_A, organization_id: "org-a", status: "ready" }], "org-a")).toEqual({ ok: true });
  });

  it("rejects slide requests: slides are made by AI Slide Canvas", () => {
    expect(parseDerivativeRequest({ versionId: "v1", kind: "slide" }).ok).toBe(false);
    expect(parseDerivativeRequest({ versionId: "v1", kind: "slide", config: { engine: "beautiful-html" } }).ok).toBe(false);
  });
});
