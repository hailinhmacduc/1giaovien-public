import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveGroundingPack } from "@soanday/db";
import { parseTextbookScopeV1, resolveSystemGroundingRuntimePolicy, type GroundingPackV1 } from "@soanday/domain";

export interface RetrieveTextbookContextArgs {
  /** Parsed at the server boundary; never inferred from grade/subject alone. */
  scope?: unknown;
  query: string;
  requiredTerms?: string[];
  maxTextEvidence?: number;
  maxVisualEvidence?: number;
  maxTextCharacters?: number;
  /** Authenticated job tenant; never accepted from browser request data. */
  organizationId?: string;
}

/**
 * Worker boundary for exact SGK retrieval. It deliberately has no grade/subject
 * fallback: a caller without the teacher-selected edition and lesson receives a
 * deterministic grounding error before any AI request is made.
 */
export async function retrieveTextbookContext(
  db: SupabaseClient,
  args: RetrieveTextbookContextArgs,
): Promise<GroundingPackV1> {
  return resolveGroundingPack(db, {
    scope: parseTextbookScopeV1(args.scope),
    query: args.query,
    requiredTerms: args.requiredTerms,
    maxTextEvidence: args.maxTextEvidence,
    maxVisualEvidence: args.maxVisualEvidence,
    maxTextCharacters: args.maxTextCharacters,
    allowSystemGrounding: resolveSystemGroundingRuntimePolicy(process.env, args.organizationId).allowSystemGrounding,
  });
}
