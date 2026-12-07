import { describe, expect, it } from "vitest";

import {
  buildPrintedPageAnchorMap,
  collectPrintedPageAnchor,
  collectPrintedPageAnchorDiagnostic,
  type CatalogPrintedPageAnchor,
} from "../src/textbooks/catalog-printed-page-anchors.js";

const hash = (digit: string) => digit.repeat(64);

function anchor(physicalPageNumber: number, printedPage: number): CatalogPrintedPageAnchor {
  return {
    physicalPageNumber,
    pageId: `00000000-0000-4000-8000-${String(physicalPageNumber).padStart(12, "0")}`,
    pageContentHash: hash(String(physicalPageNumber % 10)),
    renderImageSha256: hash("a"),
    printedPage,
    confidenceBucket: "high",
    cropBand: physicalPageNumber % 2 === 0 ? "footer_left" : "footer_right",
    cropSha256: hash("b"),
    cropperVersionHash: hash("c"),
    ocrModelSha256: hash("d"),
  };
}

describe("catalog printed-page anchors", () => {
  it("accepts one high-confidence numeric label in odd/even footer or header bands", () => {
    expect(collectPrintedPageAnchor({
      physicalPageNumber: 8,
      pageId: "00000000-0000-4000-8000-000000000008",
      pageContentHash: hash("8"),
      renderImageSha256: hash("a"),
      cropperVersionHash: hash("c"),
      ocrModelSha256: hash("d"),
      crops: [
        { band: "footer_left", cropSha256: hash("1"), candidates: [{ text: "6", confidence: 0.96 }] },
        { band: "footer_right", cropSha256: hash("2"), candidates: [] },
        { band: "header", cropSha256: hash("3"), candidates: [] },
      ],
    })).toMatchObject({ physicalPageNumber: 8, printedPage: 6, cropBand: "footer_left", confidenceBucket: "high" });

    expect(collectPrintedPageAnchor({
      physicalPageNumber: 9,
      pageId: "00000000-0000-4000-8000-000000000009",
      pageContentHash: hash("9"), renderImageSha256: hash("a"), cropperVersionHash: hash("c"),
      ocrModelSha256: hash("d"),
      crops: [{ band: "header", cropSha256: hash("4"), candidates: [{ text: " 7 ", confidence: 0.88 }] }],
    })).toMatchObject({ printedPage: 7, cropBand: "header", confidenceBucket: "accepted" });
  });

  it("rejects ambiguous digits, low confidence, roman labels, blanks and exercise-like text", () => {
    const base = {
      physicalPageNumber: 8,
      pageId: "00000000-0000-4000-8000-000000000008",
      pageContentHash: hash("8"), renderImageSha256: hash("a"), cropperVersionHash: hash("c"),
      ocrModelSha256: hash("d"),
    };
    expect(collectPrintedPageAnchor({ ...base, crops: [
      { band: "footer_left", cropSha256: hash("1"), candidates: [{ text: "6", confidence: 0.95 }] },
      { band: "footer_right", cropSha256: hash("2"), candidates: [{ text: "8", confidence: 0.97 }] },
    ] })).toBeNull();
    for (const candidate of [
      { text: "6", confidence: 0.79 }, { text: "vi", confidence: 0.99 },
      { text: "", confidence: 0.99 }, { text: "Bài 6", confidence: 0.99 },
      { text: "601", confidence: 0.99 },
    ]) {
      expect(collectPrintedPageAnchor({ ...base, crops: [
        { band: "header", cropSha256: hash("3"), candidates: [candidate] },
      ] })).toBeNull();
    }
  });

  it("maps direct anchors and only bracketed values inside a three-anchor stable offset segment", () => {
    const mapped = buildPrintedPageAnchorMap([
      anchor(8, 6), anchor(10, 8), anchor(12, 10),
    ]);
    expect(mapped.resolve(6)).toEqual({ physicalPageNumber: 8, kind: "direct_anchor" });
    expect(mapped.resolve(7)).toEqual({ physicalPageNumber: 9, kind: "bracketed_offset_segment" });
    expect(mapped.resolve(9)).toEqual({ physicalPageNumber: 11, kind: "bracketed_offset_segment" });
    expect(mapped.resolve(5)).toBeNull();
    expect(mapped.resolve(11)).toBeNull();
  });

  it("does not cross front-matter offset transitions or use sparse/unbracketed offsets", () => {
    const transition = buildPrintedPageAnchorMap([
      anchor(4, 1), anchor(5, 2), anchor(6, 3),
      anchor(10, 6), anchor(11, 7), anchor(12, 8),
    ]);
    expect(transition.resolve(4)).toBeNull();
    expect(transition.resolve(5)).toBeNull();
    expect(transition.resolve(6)).toEqual({ physicalPageNumber: 10, kind: "direct_anchor" });

    const sparse = buildPrintedPageAnchorMap([anchor(8, 6), anchor(12, 10)]);
    expect(sparse.resolve(8)).toBeNull();
    expect(sparse.resolve(6)).toEqual({ physicalPageNumber: 8, kind: "direct_anchor" });
  });

  it("rejects duplicate printed identities and tampered hash-bound anchors", () => {
    const duplicate = buildPrintedPageAnchorMap([anchor(8, 6), anchor(9, 6), anchor(10, 8)]);
    expect(duplicate.resolve(6)).toBeNull();
    expect(() => buildPrintedPageAnchorMap([{ ...anchor(8, 6), cropSha256: "tampered" }]))
      .toThrow("catalog_printed_page_anchor_invalid");
  });

  it("accepts one very-high profile or two independent agreeing profiles", () => {
    const base = {
      physicalPageNumber: 8, pageId: "00000000-0000-4000-8000-000000000008",
      pageContentHash: hash("8"), renderImageSha256: hash("a"), cropperVersionHash: hash("c"),
      ocrModelSha256: hash("d"),
    };
    const veryHigh = collectPrintedPageAnchorDiagnostic({ ...base, profiles: [{
      band: "footer_left", cropSha256: hash("1"), profileHash: hash("2"),
      candidates: [{ text: "6", confidence: 0.94 }],
    }] });
    expect(veryHigh.acceptedAnchor).toMatchObject({ printedPage: 6, confidenceBucket: "high" });

    const consensus = collectPrintedPageAnchorDiagnostic({ ...base, profiles: [
      { band: "footer_left", cropSha256: hash("1"), profileHash: hash("2"),
        candidates: [{ text: "6", confidence: 0.87 }] },
      { band: "footer_left", cropSha256: hash("3"), profileHash: hash("4"),
        candidates: [{ text: "6", confidence: 0.86 }] },
    ] });
    expect(consensus.acceptedAnchor).toMatchObject({ printedPage: 6, confidenceBucket: "accepted" });
    expect(JSON.stringify(consensus)).not.toMatch(/candidateText|ocrText|rawText|imageBytes/u);
  });

  it("records only content-free rejection reasons for stylized, ambiguous and conflicting profiles", () => {
    const diagnostic = collectPrintedPageAnchorDiagnostic({
      physicalPageNumber: 8, pageId: "00000000-0000-4000-8000-000000000008",
      pageContentHash: hash("8"), renderImageSha256: hash("a"), cropperVersionHash: hash("c"),
      ocrModelSha256: hash("d"), profiles: [
        { band: "header_left", cropSha256: hash("1"), profileHash: hash("2"), candidates: [] },
        { band: "header", cropSha256: hash("c"), profileHash: hash("d"),
          candidates: [{ text: "9", confidence: 0.4 }] },
        { band: "footer_left", cropSha256: hash("3"), profileHash: hash("4"),
          candidates: [{ text: "6", confidence: 0.7 }] },
        { band: "footer_right", cropSha256: hash("5"), profileHash: hash("6"),
          candidates: [{ text: "6", confidence: 0.96 }, { text: "8", confidence: 0.95 }] },
        { band: "header_right", cropSha256: hash("7"), profileHash: hash("8"),
          candidates: [{ text: "601", confidence: 0.99 }] },
        { band: "header", cropSha256: hash("9"), profileHash: hash("a"),
          candidates: [{ text: "7", confidence: 0.96 }] },
      ],
    });
    expect(diagnostic.acceptedAnchor).toBeNull();
    expect(diagnostic.rejectReasonCounts).toEqual({
      no_token: 1, low_conf: 2, ambiguous: 1, out_of_range: 1, profile_conflict: 1,
    });
    expect(diagnostic.candidates.map((candidate) => candidate.printedPage)).toEqual([6, 7]);
  });

  it("uses low-confidence labels only inside a five-page exact sequence and never across offsets", () => {
    const low = (physicalPageNumber: number, printedPage: number) => collectPrintedPageAnchorDiagnostic({
      physicalPageNumber,
      pageId: `00000000-0000-4000-8000-${String(physicalPageNumber).padStart(12, "0")}`,
      pageContentHash: hash(String(physicalPageNumber % 10)), renderImageSha256: hash("a"),
      cropperVersionHash: hash("c"), ocrModelSha256: hash("d"), profiles: [{
        band: physicalPageNumber % 2 === 0 ? "footer_left" : "footer_right",
        cropSha256: hash("b"), profileHash: hash(String((physicalPageNumber + 1) % 10)),
        candidates: [{ text: String(printedPage), confidence: 0.7 }],
      }],
    });
    const five = [low(8, 6), low(9, 7), low(10, 8), low(11, 9), low(12, 10)];
    const mapped = buildPrintedPageAnchorMap([], five);
    expect(mapped.resolve(8)).toEqual({ physicalPageNumber: 10, kind: "bracketed_low_confidence_sequence" });
    expect(mapped.resolve(6)).toBeNull();
    expect(mapped.resolve(10)).toBeNull();
    expect(buildPrintedPageAnchorMap([], five.slice(0, 4)).resolve(8)).toBeNull();
    const transition = [...five.slice(0, 3), low(11, 8), low(12, 9), low(13, 10)];
    expect(buildPrintedPageAnchorMap([], transition).resolve(8)).toBeNull();
    expect(() => buildPrintedPageAnchorMap([], [{
      ...five[0]!, candidates: [...five[0]!.candidates, {
        ...five[0]!.candidates[0]!, profileHash: hash("f"), printedPage: 8,
      }], rejectReasonCounts: { ...five[0]!.rejectReasonCounts, profile_conflict: 0 },
    }])).toThrow("catalog_printed_page_diagnostic_invalid");
  });
});
