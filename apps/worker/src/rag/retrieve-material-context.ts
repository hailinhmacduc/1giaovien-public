import type { SupabaseClient } from "@supabase/supabase-js";

export const MATERIAL_CONTEXT_LIMITS = Object.freeze({
  maxSourceDocuments: 12,
  maxDatabaseChunks: 384,
  maxChunks: 24,
  maxChunksPerDocument: 32,
  maxCharacters: 32_000,
});

/**
 * The selected-source contract is bounded before any database read. Callers
 * must preserve the complete teacher selection instead of relying on this
 * helper to silently drop sources.
 */
export class MaterialContextLimitError extends Error {
  readonly code = "source_documents_limit_exceeded";

  constructor(limit: number) {
    super(`source_documents_limit_exceeded:max=${limit}`);
    this.name = "MaterialContextLimitError";
  }
}

export interface MaterialContextChunk {
  sourceId: string;
  chunkId: string;
  filename: string;
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface RetrieveMaterialContextArgs {
  organizationId: string;
  gradeId: number;
  subjectId: string;
  sourceDocumentIds: string[];
  query: string;
  maxChunks?: number;
  maxCharacters?: number;
}

interface MaterialDocumentRow {
  id: string;
  filename: string;
}

interface MaterialChunkRow {
  id: string;
  source_document_id: string;
  text: string;
  page_start: number | null;
  page_end: number | null;
}

/**
 * Retrieves only ready, organization-owned documents selected by the teacher.
 * Ranking is deliberately lexical and deterministic: this is a bounded source
 * snapshot, not a second AI call, so every citation can be audited later.
 */
export async function retrieveMaterialContext(
  db: SupabaseClient,
  args: RetrieveMaterialContextArgs,
): Promise<{ chunks: MaterialContextChunk[]; sourceIds: string[] }> {
  const selectedIds = [...new Set(args.sourceDocumentIds.filter(Boolean))];
  if (selectedIds.length > MATERIAL_CONTEXT_LIMITS.maxSourceDocuments) {
    throw new MaterialContextLimitError(MATERIAL_CONTEXT_LIMITS.maxSourceDocuments);
  }
  if (selectedIds.length === 0) return { chunks: [], sourceIds: [] };

  const { data: documents, error: documentError } = await db
    .from("source_documents")
    .select("id, filename")
    .eq("organization_id", args.organizationId)
    .eq("status", "ready")
    .or(`grade_id.eq.${args.gradeId},grade_id.is.null`)
    .or(`subject_id.eq.${args.subjectId},subject_id.is.null`)
    .in("id", selectedIds);
  if (documentError) throw documentError;

  const safeDocuments = (documents ?? []) as MaterialDocumentRow[];
  const safeIds = safeDocuments.map((document) => document.id);
  if (safeIds.length === 0) return { chunks: [], sourceIds: [] };

  const perDocumentLimit = Math.min(
    MATERIAL_CONTEXT_LIMITS.maxChunksPerDocument,
    Math.max(1, Math.floor(MATERIAL_CONTEXT_LIMITS.maxDatabaseChunks / safeIds.length)),
  );
  const chunkResults = await Promise.all(safeIds.map(async (sourceId) => db
    .from("source_chunks")
    .select("id, source_document_id, text, page_start, page_end")
    .eq("source_document_id", sourceId)
    .order("chunk_index", { ascending: true })
    .limit(perDocumentLimit)));
  const chunkError = chunkResults.find((result) => result.error)?.error;
  if (chunkError) throw chunkError;
  const chunks = chunkResults.flatMap((result) => result.data ?? []);

  const byId = new Map(safeDocuments.map((document) => [document.id, document.filename]));
  const ranked = rankMaterialChunks((chunks ?? []) as MaterialChunkRow[], args.query);
  const mandatory = safeIds
    .map((sourceId) => ranked.find((chunk) => chunk.source_document_id === sourceId))
    .filter((chunk): chunk is MaterialChunkRow => Boolean(chunk));
  const ordered = [...new Map([...mandatory, ...ranked].map((chunk) => [chunk.id, chunk])).values()];
  const maxChunks = Math.min(Math.max(Math.floor(args.maxChunks ?? 8), 1), MATERIAL_CONTEXT_LIMITS.maxChunks);
  const maxCharacters = Math.max(
    Math.min(Math.max(Math.floor(args.maxCharacters ?? 8_000), 1), MATERIAL_CONTEXT_LIMITS.maxCharacters),
    safeIds.length,
  );
  const result: MaterialContextChunk[] = [];
  let characters = 0;
  const seenSourceIds = new Set<string>();
  for (const chunk of ordered.slice(0, Math.max(maxChunks, safeIds.length))) {
    const remainingSources = Math.max(1, safeIds.length - seenSourceIds.size);
    const remainingCharacters = maxCharacters - characters;
    if (remainingCharacters <= 0) break;
    const text = chunk.text.slice(0, Math.max(1, Math.floor(remainingCharacters / remainingSources)));
    result.push({
      sourceId: chunk.source_document_id,
      chunkId: chunk.id,
      filename: byId.get(chunk.source_document_id) ?? "Học liệu",
      text,
      pageStart: chunk.page_start ?? null,
      pageEnd: chunk.page_end ?? null,
    });
    characters += text.length;
    seenSourceIds.add(chunk.source_document_id);
  }
  return { chunks: result, sourceIds: [...new Set(result.map((chunk) => chunk.sourceId))] };
}

export function rankMaterialChunks<T extends { text: string }>(chunks: T[], query: string): T[] {
  const terms = tokenize(query);
  return chunks
    .map((chunk, index) => ({ chunk, index, score: scoreChunk(chunk.text, terms) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ chunk }) => chunk);
}

function tokenize(value: string): string[] {
  return [...new Set(value.toLocaleLowerCase("vi-VN").split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 1))];
}

function scoreChunk(text: string, terms: string[]): number {
  const lower = text.toLocaleLowerCase("vi-VN");
  return terms.reduce((score, term) => score + (lower.includes(term) ? 1 : 0), 0);
}
