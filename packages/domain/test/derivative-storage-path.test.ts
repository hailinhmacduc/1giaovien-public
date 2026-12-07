import { describe, expect, it } from "vitest";
import { derivativeAttemptStoragePath, isSafeDerivativeStoragePath } from "../src/index.js";

const organizationId = "11111111-1111-1111-1111-111111111111";
const derivativeId = "22222222-2222-4222-8222-222222222222";
const attemptA = "33333333-3333-4333-8333-333333333333";
const attemptB = "44444444-4444-4444-8444-444444444444";

describe("derivative Storage paths", () => {
  it("isolates attempts and accepts only legacy or UUID-scoped paths", () => {
    const first = derivativeAttemptStoragePath(organizationId, derivativeId, "quiz", attemptA);
    const second = derivativeAttemptStoragePath(organizationId, derivativeId, "quiz", attemptB);

    expect(first).not.toBe(second);
    expect(isSafeDerivativeStoragePath(first, organizationId, derivativeId, "quiz")).toBe(true);
    expect(isSafeDerivativeStoragePath(second, organizationId, derivativeId, "quiz")).toBe(true);
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}.docx`, organizationId, derivativeId, "quiz")).toBe(true);
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}/attempt-not-a-uuid.docx`, organizationId, derivativeId, "quiz")).toBe(false);
    expect(isSafeDerivativeStoragePath(`${organizationId}/other/attempt-${attemptA}.docx`, organizationId, derivativeId, "quiz")).toBe(false);
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}/attempt-${attemptA}.pptx`, organizationId, derivativeId, "quiz")).toBe(false);
  });

  it("accepts .html for slide derivatives (beautiful-html engine) alongside .pptx", () => {
    const htmlAttempt = `${organizationId}/${derivativeId}/attempt-${attemptA}.html`;
    const htmlCanonical = `${organizationId}/${derivativeId}.html`;
    expect(isSafeDerivativeStoragePath(htmlAttempt, organizationId, derivativeId, "slide")).toBe(true);
    expect(isSafeDerivativeStoragePath(htmlCanonical, organizationId, derivativeId, "slide")).toBe(true);
    // still rejects the usual forgeries for the new extension too
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}/attempt-not-a-uuid.html`, organizationId, derivativeId, "slide")).toBe(false);
    expect(isSafeDerivativeStoragePath(`${organizationId}/other/attempt-${attemptA}.html`, organizationId, derivativeId, "slide")).toBe(false);
    // .html must NOT be accepted for quiz/worksheet (they only ever produce .docx)
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}/attempt-${attemptA}.html`, organizationId, derivativeId, "quiz")).toBe(false);
    // existing .pptx paths for slide must keep working unchanged
    expect(isSafeDerivativeStoragePath(`${organizationId}/${derivativeId}/attempt-${attemptA}.pptx`, organizationId, derivativeId, "slide")).toBe(true);
  });
});
