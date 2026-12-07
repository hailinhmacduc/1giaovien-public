import type { SupabaseClient } from "@supabase/supabase-js";
import { GroundingUnavailableError, resolveGroundingPack } from "@soanday/db";
import {
  parseGroundingPackV1,
  textbookLessonTitlesMatch,
  type GroundingPackV1,
  type TextbookScopeV1,
} from "@soanday/domain";

const GROUNDING_UNAVAILABLE_CODES = new Set([
  "scope_mismatch",
  "edition_not_published",
  "lesson_not_published",
  "lesson_range_missing",
  "no_published_chunks",
  "evidence_not_covered",
]);

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 150;

export class GroundingPreflightSourceError extends Error {
  constructor(options?: ErrorOptions) {
    super("needs_sgk_source", options);
    this.name = "GroundingPreflightSourceError";
  }
}

export class GroundingPreflightInfrastructureError extends Error {
  constructor(options?: ErrorOptions) {
    super("grounding_temporarily_unavailable", options);
    this.name = "GroundingPreflightInfrastructureError";
  }
}

export interface GroundingPreflightArgs {
  scope: TextbookScopeV1;
  lessonTitle: string;
  query: string;
  allowSystemGrounding: boolean;
  attempts?: number;
  retryDelayMs?: number;
  /** Test seam; production always uses the database resolver above. */
  resolve?: typeof resolveGroundingPack;
  /** Test seam for deterministic retry tests. */
  wait?: (milliseconds: number) => Promise<void>;
}

/**
 * Fully hydrates and verifies the one teacher-selected SGK package before any
 * billable generation work starts. The returned pack is an immutable job
 * snapshot: callers must enqueue this exact value rather than making the
 * worker re-resolve mutable publication state later.
 */
export async function preflightGroundingPack(
  db: SupabaseClient,
  args: GroundingPreflightArgs,
): Promise<GroundingPackV1> {
  const attempts = args.attempts ?? DEFAULT_ATTEMPTS;
  const retryDelayMs = args.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 3) {
    throw new Error("invalid_grounding_preflight_attempts");
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > 1_000) {
    throw new Error("invalid_grounding_preflight_retry_delay");
  }

  const resolve = args.resolve ?? resolveGroundingPack;
  const wait = args.wait ?? delay;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const pack = parseGroundingPackV1(await resolve(db, {
        scope: args.scope,
        query: args.query,
        allowSystemGrounding: args.allowSystemGrounding,
      }));
      assertExactScope(args.scope, pack);
      if (!textbookLessonTitlesMatch(args.lessonTitle, pack.lessonTitle)) {
        throw new GroundingPreflightSourceError({ cause: new Error("lesson_title_mismatch") });
      }
      return pack;
    } catch (error) {
      if (error instanceof GroundingPreflightSourceError || isGroundingUnavailable(error)) {
        throw new GroundingPreflightSourceError({ cause: error });
      }
      lastError = error;
      if (attempt < attempts) await wait(retryDelayMs * attempt);
    }
  }
  throw new GroundingPreflightInfrastructureError({ cause: lastError });
}

function assertExactScope(expected: TextbookScopeV1, pack: GroundingPackV1): void {
  if (pack.scope.gradeId !== expected.gradeId
    || pack.scope.subjectId !== expected.subjectId
    || pack.scope.editionId !== expected.editionId
    || pack.scope.textbookLessonId !== expected.textbookLessonId) {
    throw new GroundingPreflightSourceError({ cause: new Error("grounding_scope_mismatch") });
  }
}

function isGroundingUnavailable(error: unknown): boolean {
  if (error instanceof GroundingUnavailableError) return true;
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && GROUNDING_UNAVAILABLE_CODES.has(code);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
