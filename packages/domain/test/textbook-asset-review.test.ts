import { describe, expect, it } from "vitest";
import { parseTextbookPageAssetReviewSubmission } from "../src/textbooks/asset-review.js";

const pageId = "11111111-1111-1111-1111-111111111111";
const pageHash = "a".repeat(64);

describe("textbook page asset-review contracts", () => {
  it("accepts an explicit no-asset page attestation", () => {
    expect(parseTextbookPageAssetReviewSubmission({
      pageId,
      expectedPageContentHash: pageHash,
      assets: [],
    })).toEqual({ pageId, expectedPageContentHash: pageHash, assets: [] });
  });

  it("requires a verified formula transcription and a precise bounded shape", () => {
    expect(() => parseTextbookPageAssetReviewSubmission({
      pageId,
      expectedPageContentHash: pageHash,
      assets: [{
        assetType: "formula",
        bbox: { x: 20, y: 30, width: 180, height: 44 },
        label: "Công thức (1)",
        captionText: null,
        extractedText: "S = πr²",
      }],
    })).not.toThrow();

    expect(() => parseTextbookPageAssetReviewSubmission({
      pageId,
      expectedPageContentHash: pageHash,
      assets: [{
        assetType: "formula",
        bbox: { x: 20, y: 30, width: 0, height: 44 },
        label: null,
        captionText: null,
        extractedText: "",
      }],
    })).toThrow("textbook_asset_formula_transcription_required");
  });

  it("rejects ambiguous visual evidence and unknown payload fields", () => {
    expect(() => parseTextbookPageAssetReviewSubmission({
      pageId,
      expectedPageContentHash: pageHash,
      assets: [{
        assetType: "diagram",
        bbox: { x: 20, y: 30, width: 180, height: 44 },
        label: null,
        captionText: null,
        extractedText: null,
      }],
    })).toThrow("textbook_asset_description_required");

    expect(() => parseTextbookPageAssetReviewSubmission({
      pageId,
      expectedPageContentHash: pageHash,
      assets: [],
      reviewerUserId: crypto.randomUUID(),
    })).toThrow("textbook_asset_review_invalid");
  });
});
