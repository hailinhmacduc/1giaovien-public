export type SuggestionJobErrorCode =
  | "needs_sgk_source"
  | "lesson_title_mismatch"
  | "invalid_ai_output"
  | "ai_timeout"
  | "ai_unavailable";

/** Maps a BullMQ failure reason to the stable browser-facing error contract. */
export function normalizeSuggestionJobError(reason: string): SuggestionJobErrorCode {
  const normalized = reason.trim();
  if (normalized.startsWith("suggestion_error:")) {
    const code = normalized.slice("suggestion_error:".length);
    if (code === "needs_sgk_source" || code === "lesson_title_mismatch" || code === "invalid_ai_output") {
      return code;
    }
  }
  const lower = normalized.toLowerCase();
  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("aborted")) return "ai_timeout";
  return "ai_unavailable";
}
