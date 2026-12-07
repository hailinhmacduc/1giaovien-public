import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type ActivationPromotionDbRow,
  type ActivationPromotionDraft,
  type ActivationPromotionPublicConfig,
  dbRowToDraft,
  draftToDbPayload,
  draftToPublicConfig,
  LEGACY_ACTIVATION_PROMOTION_DRAFT,
  validateActivationPromotionDraft,
} from "../activation-promotion-config.js";

export const ACTIVATION_PROMOTION_TABLE = "activation_promotion_configs";
export const ACTIVATION_PROMOTION_COLUMNS = "id, enabled, name, start_at, end_at, timezone, headline, description, primary_cta, primary_cta_url, community_cta, community_cta_url, facebook_cta, facebook_cta_url, admin_cta, admin_cta_url, contact_cta_enabled, contact_cta_heading, revision, updated_at, updated_by";

export class ActivationPromotionServiceError extends Error {
  readonly code: "invalid_input" | "conflict" | "unavailable";
  readonly status: 400 | 409 | 503;

  constructor(code: "invalid_input" | "conflict" | "unavailable") {
    super(code);
    this.name = "ActivationPromotionServiceError";
    this.code = code;
    this.status = code === "invalid_input" ? 400 : code === "conflict" ? 409 : 503;
  }
}

type SupabaseLike = SupabaseClient;

function asRow(value: unknown): ActivationPromotionDbRow | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) return asRow(value[0]);
  return value as ActivationPromotionDbRow;
}

function fromRow(row: ActivationPromotionDbRow, now: Date): ActivationPromotionPublicConfig {
  return draftToPublicConfig(dbRowToDraft(row), row.revision, row.updated_at ?? null, now);
}

async function readRow(db: SupabaseLike): Promise<ActivationPromotionDbRow | null> {
  const result = await db
    .from(ACTIVATION_PROMOTION_TABLE)
    .select(ACTIVATION_PROMOTION_COLUMNS)
    .eq("id", 1)
    .maybeSingle();
  if (result.error) throw new ActivationPromotionServiceError("unavailable");
  return asRow(result.data);
}

export async function getActivationPromotionAdminView(db: SupabaseLike, now = new Date()): Promise<ActivationPromotionPublicConfig> {
  const row = await readRow(db);
  if (!row) return draftToPublicConfig(LEGACY_ACTIVATION_PROMOTION_DRAFT, 0, null, now);
  return fromRow(row, now);
}

/** Safe, cache-free projection consumed by the activation gate. */
export async function getPublicActivationPromotion(db: SupabaseLike, now = new Date()): Promise<ActivationPromotionPublicConfig> {
  const row = await readRow(db);
  if (!row) return draftToPublicConfig(LEGACY_ACTIVATION_PROMOTION_DRAFT, 0, null, now);
  return fromRow(row, now);
}

export async function updateActivationPromotion(
  db: SupabaseLike,
  actorId: string,
  expectedRevision: number,
  input: unknown,
  now = new Date(),
): Promise<ActivationPromotionPublicConfig> {
  if (!actorId || !Number.isInteger(expectedRevision) || expectedRevision < 1) throw new ActivationPromotionServiceError("invalid_input");
  let draft: ActivationPromotionDraft;
  try {
    draft = validateActivationPromotionDraft(input);
  } catch {
    throw new ActivationPromotionServiceError("invalid_input");
  }

  const payload = draftToDbPayload(draft);
  const result = await db.rpc("update_activation_promotion_config", {
    p_expected_revision: expectedRevision,
    p_actor_id: actorId,
    p_config: payload,
  });
  if (result.error) {
    if (result.error.code === "40001" || /activation_promotion_conflict/u.test(result.error.message ?? "")) {
      throw new ActivationPromotionServiceError("conflict");
    }
    throw new ActivationPromotionServiceError("unavailable");
  }
  const row = asRow(result.data);
  if (!row) throw new ActivationPromotionServiceError("unavailable");
  return fromRow(row, now);
}
