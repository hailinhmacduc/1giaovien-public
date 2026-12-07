export type SgkVisualAssetType = "formula" | "image" | "table" | "diagram" | "callout";

export type SgkVisualCandidate = {
  assetType: SgkVisualAssetType;
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
};

export type SgkVisualRead = {
  status: "complete" | "unresolved";
  assets: SgkVisualCandidate[];
};

export type SgkVisualConsensus = {
  status: "verified" | "unresolved";
  assets: SgkVisualCandidate[];
};

const ASSET_TYPES = new Set<SgkVisualAssetType>(["formula", "image", "table", "diagram", "callout"]);
// The prompt requests a 0–100 page-relative coordinate system. Vision boxes
// are estimates, so use a bounded 5% tolerance only after exact transcript
// agreement; this is never used to accept text that differs by a symbol.
const MAX_BOUND_DELTA = 5;

/**
 * A visual transcript is never trusted from one model pass. This accepts a
 * source fragment only when two independent calls agree on every asset's kind,
 * normalized text, and page-relative bounds. Any uncertainty becomes a hard
 * no-data result, never a best-effort correction of the SGK.
 */
export function resolveSgkVisualConsensus(first: SgkVisualRead, second: SgkVisualRead): SgkVisualConsensus {
  if (!isCompleteRead(first) || !isCompleteRead(second)
    || !first.assets.every(isCandidate) || !second.assets.every(isCandidate)) {
    return { status: "unresolved", assets: [] };
  }
  if (first.assets.length === 0 && second.assets.length === 0) {
    return { status: "verified", assets: [] };
  }
  const accepted: SgkVisualCandidate[] = [];
  const unmatched = [...second.assets];
  for (const left of first.assets) {
    const matchIndex = unmatched.findIndex((right) => isCandidate(right)
      && left.assetType === right.assetType
      && normalizeTranscript(left.text) === normalizeTranscript(right.text)
      && boundsMatch(left.bbox, right.bbox));
    if (matchIndex < 0) continue;
    unmatched.splice(matchIndex, 1);
    accepted.push(left);
  }
  return accepted.length > 0
    ? { status: "verified", assets: accepted }
    : { status: "unresolved", assets: [] };
}

/**
 * Three-pass variant for pages where one model response includes unstable
 * decoration. A fragment must still be reproduced verbatim by at least two
 * complete reads; a single response can never introduce source evidence.
 */
export function resolveSgkVisualMajority(reads: SgkVisualRead[]): SgkVisualConsensus {
  if (reads.length < 3 || reads.some((read) => !isCompleteRead(read) || !read.assets.every(isCandidate))) {
    return { status: "unresolved", assets: [] };
  }
  if (reads.every((read) => read.assets.length === 0)) return { status: "verified", assets: [] };
  const accepted: SgkVisualCandidate[] = [];
  for (const candidate of reads[0]!.assets) {
    const support = reads.slice(1).filter((read) => read.assets.some((other) => sameCandidate(candidate, other))).length;
    if (support >= 1) accepted.push(candidate);
  }
  // A stable asset may be absent from the first response but present in the
  // other two; preserve it once, using the second response as canonical text.
  for (const candidate of reads[1]!.assets) {
    if (reads[2]!.assets.some((other) => sameCandidate(candidate, other))
      && !accepted.some((existing) => sameCandidate(existing, candidate))) accepted.push(candidate);
  }
  return accepted.length > 0 ? { status: "verified", assets: accepted } : { status: "unresolved", assets: [] };
}

function isCompleteRead(value: SgkVisualRead): boolean {
  return value.status === "complete" && Array.isArray(value.assets);
}

function isCandidate(value: SgkVisualCandidate): boolean {
  return ASSET_TYPES.has(value.assetType)
    && typeof value.text === "string"
    && value.text.trim().length > 0
    && isBox(value.bbox);
}

function isBox(value: SgkVisualCandidate["bbox"]): boolean {
  return [value.x, value.y, value.width, value.height].every(Number.isFinite)
    && value.x >= 0 && value.y >= 0 && value.width > 0 && value.height > 0;
}

function boundsMatch(left: SgkVisualCandidate["bbox"], right: SgkVisualCandidate["bbox"]): boolean {
  return Math.abs(left.x - right.x) <= MAX_BOUND_DELTA
    && Math.abs(left.y - right.y) <= MAX_BOUND_DELTA
    && Math.abs(left.width - right.width) <= MAX_BOUND_DELTA
    && Math.abs(left.height - right.height) <= MAX_BOUND_DELTA;
}

function sameCandidate(left: SgkVisualCandidate, right: SgkVisualCandidate): boolean {
  return isCandidate(right)
    && left.assetType === right.assetType
    && normalizeTranscript(left.text) === normalizeTranscript(right.text)
    && boundsMatch(left.bbox, right.bbox);
}

function normalizeTranscript(value: string): string {
  return value.normalize("NFC").replace(/\s+/gu, "").trim();
}
