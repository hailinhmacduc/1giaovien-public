/**
 * Returns the first-party endpoint used by the browser's download link.
 *
 * The endpoint resolves a fresh Supabase signed URL at click time. Keeping a
 * signed URL in React state is unsafe because its short TTL can expire while
 * the lesson page remains open.
 */
export function buildArtifactDownloadHref(artifactId: string): string {
  return `/api/artifacts/${encodeURIComponent(artifactId)}/download?download=1`;
}
