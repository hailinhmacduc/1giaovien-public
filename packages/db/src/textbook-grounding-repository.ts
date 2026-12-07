import type { SupabaseClient } from "@supabase/supabase-js";
import { parseGroundingPackV1, parseTextbookScopeV1, type GroundingEvidence, type GroundingPackV1, type TextbookScopeV1 } from "@soanday/domain";
import { GroundingUnavailableError, loadCurrentGroundingSource, type ClosedGroundingAsset, type ClosedGroundingChunk, type ClosedGroundingPage } from "./textbook-grounding-source.js";

export { GroundingUnavailableError } from "./textbook-grounding-source.js";
export type { GroundingUnavailableCode } from "./textbook-grounding-source.js";

export interface ResolveGroundingPackArgs {
  scope: TextbookScopeV1;
  query: string;
  requiredTerms?: string[];
  maxTextEvidence?: number;
  maxVisualEvidence?: number;
  maxTextCharacters?: number;
  /** Must be decided at an authenticated server boundary. Defaults fail closed. */
  allowSystemGrounding?: boolean;
}

export async function resolveGroundingPack(db: SupabaseClient, args: ResolveGroundingPackArgs): Promise<GroundingPackV1> {
  const scope = parseTextbookScopeV1(args.scope);
  const source = await loadCurrentGroundingSource(db, scope, args.allowSystemGrounding === true);
  if (source.chunks.length === 0) throw new GroundingUnavailableError("no_published_chunks");
  const queryTerms = normalizeTerms(`${source.lessonTitle} ${args.query}`);
  const requiredTerms = normalizeTerms(args.requiredTerms?.join(" ") ?? "");
  const rankedChunks = rankChunks(source.chunks, queryTerms);
  if (rankedChunks.length === 0 || (requiredTerms.length > 0 && !coversRequiredTerms(rankedChunks, requiredTerms))) {
    throw new GroundingUnavailableError("evidence_not_covered");
  }
  const textEvidence = selectTextEvidence(rankedChunks, {
    maxCount: args.maxTextEvidence ?? 6,
    maxCharacters: args.maxTextCharacters ?? 7_000,
  });
  if (textEvidence.length === 0 || (requiredTerms.length > 0 && !coversRequiredTerms(textEvidence, requiredTerms))) {
    throw new GroundingUnavailableError("evidence_not_covered");
  }
  const pageById = new Map(source.pages.map((page) => [page.pageId, page]));
  if (textEvidence.some((chunk) => chunk.sourcePages.some((locator) => {
    const page = pageById.get(locator.pageId);
    return !page || page.pageNumber !== locator.pageNumber || page.contentHash !== locator.contentHash;
  }))) throw new GroundingUnavailableError("lesson_not_published");
  const selectedAssets = source.sourceKind === "human_publication"
    ? source.assets.filter((asset) => textEvidence.some((chunk) => (
      chunk.sourcePages.some((locator) => locator.pageId === asset.sourcePageId)
    )))
    : source.assets;
  const evidence = allocateEvidenceRefs(textEvidence, selectedAssets, pageById, source.editionId, args.maxVisualEvidence ?? 4);
  if (evidence.length === 0) throw new GroundingUnavailableError("evidence_not_covered");
  return parseGroundingPackV1({
    schemaVersion: "grounding-pack-v1",
    scope,
    textbookLabel: [source.textbookTitle, source.textbookVolume, source.editionLabel, source.lessonTitle]
      .filter((value): value is string => typeof value === "string" && value.length > 0).join(" – "),
    lessonTitle: source.lessonTitle,
    pageStart: source.pageStart,
    pageEnd: source.pageEnd,
    evidence,
  });
}

function rankChunks(chunks: ClosedGroundingChunk[], terms: string[]): ClosedGroundingChunk[] {
  return chunks.map((chunk) => ({ chunk, score: scoreText(chunk.content, terms) }))
    .filter(({ score }) => score > 0)
    .sort(({ chunk: left, score: leftScore }, { chunk: right, score: rightScore }) => rightScore - leftScore
      || left.pageStart - right.pageStart || left.pageEnd - right.pageEnd
      || left.chunkIndex - right.chunkIndex || left.id.localeCompare(right.id))
    .map(({ chunk }) => chunk);
}

function selectTextEvidence(chunks: ClosedGroundingChunk[], limits: { maxCount: number; maxCharacters: number }): ClosedGroundingChunk[] {
  const selected: ClosedGroundingChunk[] = [];
  let characters = 0;
  for (const chunk of chunks) {
    if (selected.length >= limits.maxCount) break;
    if (characters + chunk.content.length > limits.maxCharacters && selected.length > 0) break;
    selected.push(chunk);
    characters += chunk.content.length;
  }
  return selected;
}

function allocateEvidenceRefs(chunks: ClosedGroundingChunk[], assets: ClosedGroundingAsset[], pagesById: Map<string, ClosedGroundingPage>, editionId: string, maxVisualEvidence: number): GroundingEvidence[] {
  const textEvidence: GroundingEvidence[] = chunks.map((chunk, index) => ({
    ref: `T${index + 1}`, kind: chunk.kind, sourceId: chunk.sourcePageId, chunkId: chunk.id,
    assetId: null, editionId, pageStart: chunk.pageStart, pageEnd: chunk.pageEnd,
    contentHash: chunk.contentHash, headingPath: chunk.headingPath.length > 0 ? chunk.headingPath : ["SGK"],
    text: chunk.content, label: null, caption: null,
  }));
  for (const asset of sortAssets(assets.filter((item) => item.kind === "formula")).slice(0, 4)) {
    if (!pagesById.has(asset.sourcePageId)) throw new GroundingUnavailableError("lesson_not_published");
    textEvidence.push({ ref: `T${textEvidence.length + 1}`, kind: "formula", sourceId: asset.sourcePageId,
      chunkId: null, assetId: asset.id, editionId, pageStart: asset.pageNumber, pageEnd: asset.pageNumber,
      contentHash: asset.contentHash, headingPath: ["SGK"], text: asset.text, label: asset.label, caption: asset.caption });
  }
  const visualEvidence: GroundingEvidence[] = sortAssets(assets.filter((item) => item.kind !== "formula"))
    .slice(0, Math.max(0, maxVisualEvidence)).map((asset, index) => ({
      ref: `V${index + 1}`, kind: asset.kind, sourceId: asset.sourcePageId, chunkId: null,
      assetId: asset.id, editionId, pageStart: asset.pageNumber, pageEnd: asset.pageNumber,
      contentHash: asset.contentHash, headingPath: ["SGK"], text: asset.text, label: asset.label, caption: asset.caption,
    }));
  return [...textEvidence, ...visualEvidence];
}

function sortAssets(assets: ClosedGroundingAsset[]): ClosedGroundingAsset[] {
  return [...assets].sort((left, right) => left.sourcePageId.localeCompare(right.sourcePageId)
    || (left.label ?? "").localeCompare(right.label ?? "", "vi-VN") || left.id.localeCompare(right.id));
}
function normalizeTerms(value: string): string[] {
  return [...new Set(value.toLocaleLowerCase("vi-VN").split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1))];
}
function scoreText(value: string, terms: string[]): number {
  const text = value.toLocaleLowerCase("vi-VN");
  return terms.reduce((score, term) => score + (text.includes(term) ? 1 : 0), 0);
}
function coversRequiredTerms(chunks: ClosedGroundingChunk[], terms: string[]): boolean {
  if (terms.length === 0) return true;
  const combined = chunks.map((chunk) => chunk.content).join(" ").toLocaleLowerCase("vi-VN");
  return terms.every((term) => combined.includes(term));
}
