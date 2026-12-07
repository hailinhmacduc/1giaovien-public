/**
 * Every kind a stored `derivative_outputs` row can have. "slide" rows come from
 * the retired slide system (removed 2026-09-25); nothing creates them any more,
 * but their stored objects are still path-checked when a teacher deletes or
 * downloads one.
 */
export type DerivativeStorageKind = "slide" | "quiz" | "worksheet";

const ATTEMPT_TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function derivativeStorageExtension(kind: DerivativeStorageKind): "pptx" | "docx" {
  return kind === "slide" ? "pptx" : "docx";
}

/**
 * Every new render gets an immutable object name. The attempt token prevents
 * a stale worker from overwriting a winner's bytes before its fenced DB CAS.
 */
export function derivativeAttemptStoragePath(
  organizationId: string,
  derivativeId: string,
  kind: DerivativeStorageKind,
  attemptId: string,
): string {
  return `${organizationId}/${derivativeId}/attempt-${attemptId}.${derivativeStorageExtension(kind)}`;
}

/**
 * Extra extensions accepted for a given kind, beyond `derivativeStorageExtension`'s
 * default. Only legacy "slide" rows have a second shape: the retired
 * `beautiful-html` engine stored its deck as `.html` instead of `.pptx`.
 * Quiz/worksheet only ever produce `.docx`.
 */
const EXTRA_SAFE_EXTENSIONS: Partial<Record<DerivativeStorageKind, readonly string[]>> = {
  slide: ["html"],
};

/**
 * Accepts legacy canonical paths and the new UUID-scoped attempt paths only,
 * for either the kind's default extension or (for "slide") the
 * `beautiful-html` engine's `.html` extension.
 * Arbitrary Storage paths from a row must never be signed.
 */
export function isSafeDerivativeStoragePath(
  value: unknown,
  organizationId: string,
  derivativeId: string,
  kind: DerivativeStorageKind,
): value is string {
  if (typeof value !== "string") return false;
  const extensions = [derivativeStorageExtension(kind), ...(EXTRA_SAFE_EXTENSIONS[kind] ?? [])];
  return extensions.some((extension) => isSafePathForExtension(value, organizationId, derivativeId, extension));
}

function isSafePathForExtension(value: string, organizationId: string, derivativeId: string, extension: string): boolean {
  const canonical = `${organizationId}/${derivativeId}.${extension}`;
  if (value === canonical) return true;
  const prefix = `${organizationId}/${derivativeId}/attempt-`;
  if (!value.startsWith(prefix) || !value.endsWith(`.${extension}`)) return false;
  const attemptId = value.slice(prefix.length, -(`.${extension}`).length);
  return ATTEMPT_TOKEN_PATTERN.test(attemptId);
}
