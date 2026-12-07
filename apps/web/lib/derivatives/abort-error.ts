/**
 * The rejection an aborted deck export/measure raises.
 *
 * `DOMException` is not reliably constructible everywhere this client code
 * runs (jsdom under vitest, older Safari), so this is a plain `Error` carrying
 * the same `name` every `AbortSignal` consumer checks for. It lives in its own
 * module so `deck-measure.ts` and `html-deck-export.ts` can both use it
 * without a circular import — `html-deck-export` loads `deck-measure` lazily
 * on purpose, so neither may statically import the other.
 */
export function abortError(): Error {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
}

/** True for the rejection above — a cancellation by the caller, never a failure to report or fall back from. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
