import { describe, expect, it, vi } from "vitest";
import {
  getActivationPromotionAdminView,
  updateActivationPromotion,
} from "../lib/admin/activation-promotion-service.js";
import { DEFAULT_ACTIVATION_PROMOTION_DRAFT } from "../lib/activation-promotion-config.js";

function row() {
  return {
    id: 1,
    enabled: true,
    name: DEFAULT_ACTIVATION_PROMOTION_DRAFT.name,
    start_at: "2026-09-09T17:00:00.000Z",
    end_at: "2026-09-30T16:59:59.999Z",
    timezone: "Asia/Ho_Chi_Minh",
    headline: DEFAULT_ACTIVATION_PROMOTION_DRAFT.headline,
    description: DEFAULT_ACTIVATION_PROMOTION_DRAFT.description,
    primary_cta: DEFAULT_ACTIVATION_PROMOTION_DRAFT.primaryCta,
    primary_cta_url: DEFAULT_ACTIVATION_PROMOTION_DRAFT.primaryCtaUrl,
    community_cta: DEFAULT_ACTIVATION_PROMOTION_DRAFT.communityCta,
    community_cta_url: DEFAULT_ACTIVATION_PROMOTION_DRAFT.communityCtaUrl,
    facebook_cta: DEFAULT_ACTIVATION_PROMOTION_DRAFT.facebookCta,
    facebook_cta_url: DEFAULT_ACTIVATION_PROMOTION_DRAFT.facebookCtaUrl,
    admin_cta: DEFAULT_ACTIVATION_PROMOTION_DRAFT.adminCta,
    admin_cta_url: DEFAULT_ACTIVATION_PROMOTION_DRAFT.adminCtaUrl,
    contact_cta_enabled: true,
    contact_cta_heading: DEFAULT_ACTIVATION_PROMOTION_DRAFT.contactCtaHeading,
    revision: 2,
    updated_at: "2026-09-17T00:00:00.000Z",
    updated_by: "admin-1",
  };
}

describe("activation promotion service", () => {
  it("returns the legacy-safe disabled config when the singleton is absent", async () => {
    const db = { from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })) };
    const result = await getActivationPromotionAdminView(db as never, new Date("2026-09-17T00:00:00.000Z"));
    expect(result.stage).toBe("disabled");
    expect(result.contactCtaEnabled).toBe(true);
    expect(result.revision).toBe(0);
  });

  it("uses the atomic revision RPC and preserves local calendar boundaries", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: row(), error: null });
    const db = { rpc };
    const result = await updateActivationPromotion(db as never, "admin-1", 1, DEFAULT_ACTIVATION_PROMOTION_DRAFT, new Date("2026-09-17T00:00:00.000Z"));
    expect(rpc).toHaveBeenCalledWith("update_activation_promotion_config", expect.objectContaining({ p_expected_revision: 1, p_actor_id: "admin-1" }));
    const config = rpc.mock.calls[0]?.[1]?.p_config as Record<string, unknown>;
    expect(config.start_at).toBe("2026-09-09T17:00:00.000Z");
    expect(config.end_at).toBe("2026-09-30T16:59:59.999Z");
    expect(result.startDate).toBe("2026-09-10");
  });

  it("rejects invalid CTA URLs before touching the database", async () => {
    const rpc = vi.fn();
    await expect(updateActivationPromotion({ rpc } as never, "admin-1", 1, { ...DEFAULT_ACTIVATION_PROMOTION_DRAFT, primaryCtaUrl: "javascript:bad" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
