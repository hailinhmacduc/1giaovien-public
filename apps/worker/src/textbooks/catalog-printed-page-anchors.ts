/**
 * Content-free printed-page anchor evidence. Raw crop and OCR text are held by
 * the caller only long enough to call `collectPrintedPageAnchor` and are never
 * returned or persisted.
 */
export type CatalogPrintedPageCropBand =
  | "header" | "header_left" | "header_right" | "footer_left" | "footer_right";

export type CatalogPrintedPageAnchor = {
  physicalPageNumber: number;
  pageId: string;
  pageContentHash: string;
  renderImageSha256: string;
  printedPage: number;
  confidenceBucket: "accepted" | "high";
  cropBand: CatalogPrintedPageCropBand;
  cropSha256: string;
  cropperVersionHash: string;
  ocrModelSha256: string;
};

export type CatalogPrintedPageAnchorInput = Omit<CatalogPrintedPageAnchor,
"printedPage" | "confidenceBucket" | "cropBand" | "cropSha256"> & {
  crops: Array<{
    band: CatalogPrintedPageCropBand;
    cropSha256: string;
    candidates: Array<{ text: string; confidence: number }>;
  }>;
};

export type CatalogPrintedPageResolution = {
  physicalPageNumber: number;
  kind: "direct_anchor" | "bracketed_offset_segment" | "bracketed_low_confidence_sequence";
};

export type CatalogPrintedPageAnchorDiagnostic = {
  physicalPageNumber: number;
  pageId: string;
  pageContentHash: string;
  renderImageSha256: string;
  candidates: Array<{
    printedPage: number;
    confidenceBucket: "low" | "accepted" | "very_high";
    band: CatalogPrintedPageCropBand;
    cropSha256: string;
    profileHash: string;
  }>;
  rejectReasonCounts: {
    no_token: number;
    low_conf: number;
    ambiguous: number;
    out_of_range: number;
    profile_conflict: number;
  };
  acceptedAnchor: CatalogPrintedPageAnchor | null;
};

export type CatalogPrintedPageAnchorDiagnosticInput = Omit<CatalogPrintedPageAnchorInput, "crops"> & {
  profiles: Array<{
    band: CatalogPrintedPageCropBand;
    cropSha256: string;
    profileHash: string;
    candidates: Array<{ text: string; confidence: number }>;
  }>;
};

const SHA256 = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MIN_CONFIDENCE = 0.85;
const HIGH_CONFIDENCE = 0.90;
const VERY_HIGH_CONFIDENCE = 0.93;
const LOW_SEQUENCE_CONFIDENCE = 0.60;

export function collectPrintedPageAnchor(input: CatalogPrintedPageAnchorInput): CatalogPrintedPageAnchor | null {
  assertAnchorIdentity(input);
  if (!Array.isArray(input.crops) || input.crops.length < 1 || input.crops.length > 3
    || new Set(input.crops.map((crop) => crop.band)).size !== input.crops.length) {
    throw new Error("catalog_printed_page_anchor_crop_invalid");
  }
  const eligible: Array<{ printedPage: number; confidence: number; cropBand: CatalogPrintedPageCropBand; cropSha256: string }> = [];
  for (const crop of input.crops) {
    if (!validBand(crop.band)
      || !SHA256.test(crop.cropSha256) || !Array.isArray(crop.candidates) || crop.candidates.length > 8) {
      throw new Error("catalog_printed_page_anchor_crop_invalid");
    }
    for (const candidate of crop.candidates) {
      if (typeof candidate.text !== "string" || !Number.isFinite(candidate.confidence)
        || candidate.confidence < 0 || candidate.confidence > 1) {
        throw new Error("catalog_printed_page_anchor_crop_invalid");
      }
      const normalized = candidate.text.normalize("NFKC").trim();
      if (!/^\d{1,3}$/u.test(normalized) || candidate.confidence < MIN_CONFIDENCE) continue;
      const printedPage = Number(normalized);
      if (!Number.isSafeInteger(printedPage) || printedPage < 1 || printedPage > 600) continue;
      eligible.push({ printedPage, confidence: candidate.confidence, cropBand: crop.band, cropSha256: crop.cropSha256 });
    }
  }
  if (eligible.length !== 1) return null;
  const candidate = eligible[0]!;
  return {
    physicalPageNumber: input.physicalPageNumber,
    pageId: input.pageId,
    pageContentHash: input.pageContentHash,
    renderImageSha256: input.renderImageSha256,
    printedPage: candidate.printedPage,
    confidenceBucket: candidate.confidence >= HIGH_CONFIDENCE ? "high" : "accepted",
    cropBand: candidate.cropBand,
    cropSha256: candidate.cropSha256,
    cropperVersionHash: input.cropperVersionHash,
    ocrModelSha256: input.ocrModelSha256,
  };
}

export function collectPrintedPageAnchorDiagnostic(
  input: CatalogPrintedPageAnchorDiagnosticInput,
): CatalogPrintedPageAnchorDiagnostic {
  assertAnchorScope(input);
  if (!Array.isArray(input.profiles) || input.profiles.length < 1 || input.profiles.length > 60
    || new Set(input.profiles.map((profile) => profile.profileHash)).size !== input.profiles.length) {
    throw new Error("catalog_printed_page_anchor_profile_invalid");
  }
  const rejectReasonCounts = { no_token: 0, low_conf: 0, ambiguous: 0, out_of_range: 0, profile_conflict: 0 };
  const candidates: CatalogPrintedPageAnchorDiagnostic["candidates"] = [];
  const acceptedCandidates: Array<CatalogPrintedPageAnchorDiagnostic["candidates"][number] & { confidence: number }> = [];
  for (const profile of input.profiles) {
    if (!validBand(profile.band) || !SHA256.test(profile.cropSha256) || !SHA256.test(profile.profileHash)
      || !Array.isArray(profile.candidates) || profile.candidates.length > 8) {
      throw new Error("catalog_printed_page_anchor_profile_invalid");
    }
    const numeric: Array<{ printedPage: number; confidence: number }> = [];
    let outOfRange = false;
    let belowSequenceConfidence = false;
    for (const candidate of profile.candidates) {
      if (typeof candidate.text !== "string" || !Number.isFinite(candidate.confidence)
        || candidate.confidence < 0 || candidate.confidence > 1) {
        throw new Error("catalog_printed_page_anchor_profile_invalid");
      }
      const normalized = candidate.text.normalize("NFKC").trim();
      if (!/^\d{1,4}$/u.test(normalized)) continue;
      const printedPage = Number(normalized);
      if (!Number.isSafeInteger(printedPage) || printedPage < 1 || printedPage > 600) {
        outOfRange = true;
        continue;
      }
      if (candidate.confidence >= LOW_SEQUENCE_CONFIDENCE) numeric.push({ printedPage, confidence: candidate.confidence });
      else belowSequenceConfidence = true;
    }
    if (outOfRange) rejectReasonCounts.out_of_range += 1;
    if (numeric.length === 0) {
      if (belowSequenceConfidence) rejectReasonCounts.low_conf += 1;
      else if (!outOfRange) rejectReasonCounts.no_token += 1;
      continue;
    }
    if (numeric.length !== 1) {
      rejectReasonCounts.ambiguous += 1;
      continue;
    }
    const numericCandidate = numeric[0]!;
    const candidate = {
      printedPage: numericCandidate.printedPage,
      confidenceBucket: numericCandidate.confidence >= VERY_HIGH_CONFIDENCE ? "very_high" as const
        : numericCandidate.confidence >= MIN_CONFIDENCE ? "accepted" as const : "low" as const,
      band: profile.band,
      cropSha256: profile.cropSha256,
      profileHash: profile.profileHash,
    };
    candidates.push(candidate);
    if (candidate.confidenceBucket === "low") rejectReasonCounts.low_conf += 1;
    else acceptedCandidates.push({ ...candidate, confidence: numericCandidate.confidence });
  }
  const values = new Set(candidates.map((candidate) => candidate.printedPage));
  if (values.size > 1) rejectReasonCounts.profile_conflict = 1;
  let acceptedAnchor: CatalogPrintedPageAnchor | null = null;
  if (values.size === 1 && acceptedCandidates.length > 0) {
    const best = [...acceptedCandidates].sort((left, right) => right.confidence - left.confidence
      || left.profileHash.localeCompare(right.profileHash))[0]!;
    if (best.confidence >= VERY_HIGH_CONFIDENCE || acceptedCandidates.length >= 2) {
      acceptedAnchor = {
        physicalPageNumber: input.physicalPageNumber,
        pageId: input.pageId,
        pageContentHash: input.pageContentHash,
        renderImageSha256: input.renderImageSha256,
        printedPage: best.printedPage,
        confidenceBucket: best.confidence >= VERY_HIGH_CONFIDENCE ? "high" : "accepted",
        cropBand: best.band,
        cropSha256: best.cropSha256,
        cropperVersionHash: input.cropperVersionHash,
        ocrModelSha256: input.ocrModelSha256,
      };
    }
  }
  return {
    physicalPageNumber: input.physicalPageNumber,
    pageId: input.pageId,
    pageContentHash: input.pageContentHash,
    renderImageSha256: input.renderImageSha256,
    candidates: candidates.sort((left, right) => left.printedPage - right.printedPage
      || left.profileHash.localeCompare(right.profileHash)),
    rejectReasonCounts,
    acceptedAnchor,
  };
}

export function buildPrintedPageAnchorMap(
  anchors: CatalogPrintedPageAnchor[],
  diagnostics: CatalogPrintedPageAnchorDiagnostic[] = [],
): {
  resolve(printedPage: number): CatalogPrintedPageResolution | null;
} {
  anchors.forEach(assertAnchor);
  diagnostics.forEach(assertDiagnostic);
  if (repeated(diagnostics.map((diagnostic) => diagnostic.physicalPageNumber)).size > 0) {
    throw new Error("catalog_printed_page_diagnostic_invalid");
  }
  const duplicatePhysical = repeated(anchors.map((anchor) => anchor.physicalPageNumber));
  const duplicatePrinted = repeated(anchors.map((anchor) => anchor.printedPage));
  const usable = anchors.filter((anchor) => !duplicatePhysical.has(anchor.physicalPageNumber)
    && !duplicatePrinted.has(anchor.printedPage))
    .sort((left, right) => left.physicalPageNumber - right.physicalPageNumber);
  const direct = new Map(usable.map((anchor) => [anchor.printedPage, anchor.physicalPageNumber]));

  const segments: Array<{ offset: number; firstPrinted: number; lastPrinted: number }> = [];
  let current: CatalogPrintedPageAnchor[] = [];
  for (const anchor of usable) {
    const previous = current.at(-1);
    const sameOffset = !previous
      || previous.physicalPageNumber - previous.printedPage === anchor.physicalPageNumber - anchor.printedPage;
    const increasing = !previous
      || (previous.physicalPageNumber < anchor.physicalPageNumber && previous.printedPage < anchor.printedPage);
    if (!sameOffset || !increasing) {
      addSegment(segments, current);
      current = [];
    }
    current.push(anchor);
  }
  addSegment(segments, current);

  const lowSegments = buildLowConfidenceSegments(diagnostics);

  return {
    resolve(printedPage: number): CatalogPrintedPageResolution | null {
      if (!Number.isSafeInteger(printedPage) || printedPage < 1 || printedPage > 600) return null;
      const directPhysical = direct.get(printedPage);
      if (directPhysical !== undefined) return { physicalPageNumber: directPhysical, kind: "direct_anchor" };
      const strongCandidates = segments.filter((segment) => printedPage > segment.firstPrinted && printedPage < segment.lastPrinted)
        .map((segment) => ({ physicalPageNumber: printedPage + segment.offset, kind: "bracketed_offset_segment" as const }));
      const lowCandidates = lowSegments.filter((segment) => printedPage > segment.firstPrinted && printedPage < segment.lastPrinted)
        .map((segment) => ({ physicalPageNumber: printedPage + segment.offset,
          kind: "bracketed_low_confidence_sequence" as const }));
      const candidates = [...strongCandidates, ...lowCandidates];
      const unique = [...new Map(candidates.map((candidate) => [candidate.physicalPageNumber, candidate])).values()];
      return unique.length === 1
        ? unique[0]!
        : null;
    },
  };
}

function buildLowConfidenceSegments(
  diagnostics: CatalogPrintedPageAnchorDiagnostic[],
): Array<{ offset: number; firstPrinted: number; lastPrinted: number }> {
  const eligible = diagnostics.flatMap((diagnostic) => {
    if (diagnostic.acceptedAnchor || diagnostic.rejectReasonCounts.ambiguous > 0
      || diagnostic.rejectReasonCounts.profile_conflict > 0) return [];
    const values = [...new Set(diagnostic.candidates
      .filter((candidate) => candidate.confidenceBucket === "low")
      .map((candidate) => candidate.printedPage))];
    return values.length === 1 ? [{ physicalPageNumber: diagnostic.physicalPageNumber, printedPage: values[0]! }] : [];
  }).sort((left, right) => left.physicalPageNumber - right.physicalPageNumber);
  const result: Array<{ offset: number; firstPrinted: number; lastPrinted: number }> = [];
  let current: typeof eligible = [];
  for (const candidate of eligible) {
    const previous = current.at(-1);
    if (previous && (candidate.physicalPageNumber !== previous.physicalPageNumber + 1
      || candidate.printedPage !== previous.printedPage + 1
      || candidate.physicalPageNumber - candidate.printedPage
        !== previous.physicalPageNumber - previous.printedPage)) {
      addLowSegment(result, current);
      current = [];
    }
    current.push(candidate);
  }
  addLowSegment(result, current);
  return result;
}

function addLowSegment(
  segments: Array<{ offset: number; firstPrinted: number; lastPrinted: number }>,
  values: Array<{ physicalPageNumber: number; printedPage: number }>,
): void {
  if (values.length < 5) return;
  segments.push({ offset: values[0]!.physicalPageNumber - values[0]!.printedPage,
    firstPrinted: values[0]!.printedPage, lastPrinted: values.at(-1)!.printedPage });
}

function addSegment(
  segments: Array<{ offset: number; firstPrinted: number; lastPrinted: number }>,
  anchors: CatalogPrintedPageAnchor[],
): void {
  if (anchors.length < 3) return;
  segments.push({
    offset: anchors[0]!.physicalPageNumber - anchors[0]!.printedPage,
    firstPrinted: anchors[0]!.printedPage,
    lastPrinted: anchors.at(-1)!.printedPage,
  });
}

function repeated(values: number[]): Set<number> {
  const seen = new Set<number>();
  const result = new Set<number>();
  for (const value of values) {
    if (seen.has(value)) result.add(value);
    seen.add(value);
  }
  return result;
}

function assertAnchorIdentity(input: CatalogPrintedPageAnchorInput): void {
  assertAnchorScope(input);
}

function assertAnchorScope(input: Omit<CatalogPrintedPageAnchorInput, "crops">): void {
  if (!Number.isSafeInteger(input.physicalPageNumber) || input.physicalPageNumber < 1
    || !UUID.test(input.pageId) || !SHA256.test(input.pageContentHash)
    || !SHA256.test(input.renderImageSha256) || !SHA256.test(input.cropperVersionHash)
    || !SHA256.test(input.ocrModelSha256)) {
    throw new Error("catalog_printed_page_anchor_invalid");
  }
}

function assertAnchor(anchor: CatalogPrintedPageAnchor): void {
  assertAnchorIdentity({ ...anchor, crops: [] });
  if (!Number.isSafeInteger(anchor.printedPage) || anchor.printedPage < 1 || anchor.printedPage > 600
    || !new Set(["accepted", "high"]).has(anchor.confidenceBucket)
    || !validBand(anchor.cropBand)
    || !SHA256.test(anchor.cropSha256)) {
    throw new Error("catalog_printed_page_anchor_invalid");
  }
}

function assertDiagnostic(diagnostic: CatalogPrintedPageAnchorDiagnostic): void {
  assertAnchorScope({
    physicalPageNumber: diagnostic.physicalPageNumber,
    pageId: diagnostic.pageId,
    pageContentHash: diagnostic.pageContentHash,
    renderImageSha256: diagnostic.renderImageSha256,
    cropperVersionHash: diagnostic.acceptedAnchor?.cropperVersionHash ?? "0".repeat(64),
    ocrModelSha256: diagnostic.acceptedAnchor?.ocrModelSha256 ?? "0".repeat(64),
  });
  const reasonKeys = ["no_token", "low_conf", "ambiguous", "out_of_range", "profile_conflict"] as const;
  if (!Array.isArray(diagnostic.candidates) || diagnostic.candidates.length > 60
    || Object.keys(diagnostic.rejectReasonCounts).length !== reasonKeys.length
    || reasonKeys.some((key) => !Number.isSafeInteger(diagnostic.rejectReasonCounts[key])
      || diagnostic.rejectReasonCounts[key] < 0 || diagnostic.rejectReasonCounts[key] > 60)) {
    throw new Error("catalog_printed_page_diagnostic_invalid");
  }
  for (const candidate of diagnostic.candidates) {
    if (!Number.isSafeInteger(candidate.printedPage) || candidate.printedPage < 1 || candidate.printedPage > 600
      || !new Set(["low", "accepted", "very_high"]).has(candidate.confidenceBucket)
      || !validBand(candidate.band) || !SHA256.test(candidate.cropSha256) || !SHA256.test(candidate.profileHash)) {
      throw new Error("catalog_printed_page_diagnostic_invalid");
    }
  }
  if (new Set(diagnostic.candidates.map((candidate) => candidate.profileHash)).size !== diagnostic.candidates.length) {
    throw new Error("catalog_printed_page_diagnostic_invalid");
  }
  const values = new Set(diagnostic.candidates.map((candidate) => candidate.printedPage));
  if (values.size > 1 && diagnostic.rejectReasonCounts.profile_conflict < 1) {
    throw new Error("catalog_printed_page_diagnostic_invalid");
  }
  if (diagnostic.acceptedAnchor) {
    assertAnchor(diagnostic.acceptedAnchor);
    const eligible = diagnostic.candidates.filter((candidate) => candidate.printedPage === diagnostic.acceptedAnchor!.printedPage
      && candidate.confidenceBucket !== "low");
    if (values.size !== 1 || diagnostic.acceptedAnchor.physicalPageNumber !== diagnostic.physicalPageNumber
      || diagnostic.acceptedAnchor.pageId !== diagnostic.pageId
      || diagnostic.acceptedAnchor.pageContentHash !== diagnostic.pageContentHash
      || diagnostic.acceptedAnchor.renderImageSha256 !== diagnostic.renderImageSha256
      || !eligible.some((candidate) => candidate.cropSha256 === diagnostic.acceptedAnchor!.cropSha256
        && candidate.band === diagnostic.acceptedAnchor!.cropBand)
      || (!eligible.some((candidate) => candidate.confidenceBucket === "very_high") && eligible.length < 2)) {
      throw new Error("catalog_printed_page_diagnostic_invalid");
    }
  }
}

function validBand(value: unknown): value is CatalogPrintedPageCropBand {
  return new Set(["header", "header_left", "header_right", "footer_left", "footer_right"]).has(String(value));
}
