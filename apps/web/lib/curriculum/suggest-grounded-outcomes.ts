import type { SupabaseClient } from "@supabase/supabase-js";
import { createGateway, type AIGateway } from "@soanday/ai-contracts";
import { resolveGroundingPack } from "@soanday/db";
import {
  suggestGroundedOutcomes as suggestSharedGroundedOutcomes,
  OutcomeSuggestionServiceError,
} from "@soanday/domain";

export { OutcomeSuggestionServiceError };
export type { OutcomeSuggestionServiceErrorCode } from "@soanday/domain";

export interface SuggestGroundedOutcomesArgs {
  db: SupabaseClient;
  gateway?: AIGateway;
  retrieveGroundingPack?: typeof resolveGroundingPack;
  scope?: unknown;
  title: string;
  topic: string;
  allowSystemGrounding?: boolean;
}

export function suggestGroundedOutcomes(args: SuggestGroundedOutcomesArgs) {
  return suggestSharedGroundedOutcomes({
    db: args.db,
    gateway: args.gateway ?? createGateway(),
    retrieveGroundingPack: (db, input) => (args.retrieveGroundingPack ?? resolveGroundingPack)(db as SupabaseClient, input),
    scope: args.scope,
    title: args.title,
    topic: args.topic,
    allowSystemGrounding: args.allowSystemGrounding,
  });
}
