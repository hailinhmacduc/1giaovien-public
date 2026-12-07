export interface DerivativeSourceContext {
  sourceId: string;
  filename: string;
  text: string;
  pageStart: number | null;
  pageEnd: number | null;
}

export function sourceDocumentIds(context: readonly DerivativeSourceContext[] | undefined): string[] {
  return [...new Set((context ?? []).map((source) => source.sourceId).filter(Boolean))].sort();
}

/**
 * Keeps source grounding visible in generated teaching tools without copying
 * an unbounded private document into every derivative. The worker has already
 * selected ready, tenant-scoped chunks; this helper only formats that frozen
 * context deterministically for the output contract.
 */
export function formatSourceContext(context: readonly DerivativeSourceContext[] | undefined): string | null {
  const sources = (context ?? []).filter((source) => source.sourceId && source.filename && source.text.trim());
  if (sources.length === 0) return null;
  const labels = sources.slice(0, 3).map((source) => {
    const excerpt = source.text.replace(/\s+/gu, " ").trim().slice(0, 180);
    const page = source.pageStart === null || source.pageStart === undefined ? "" : `, tr. ${source.pageStart}`;
    return `${source.filename}${page}: ${excerpt}`;
  });
  const suffix = sources.length > labels.length ? ` (+${sources.length - labels.length} nguồn)` : "";
  return `Học liệu tham chiếu — ${labels.join(" | ")}${suffix}`;
}
