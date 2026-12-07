import { describe, expect, it } from "vitest";
import {
  ACTIVATION_PROMOTION_TIMEZONE,
  DEFAULT_ACTIVATION_PROMOTION_DRAFT,
  LEGACY_ACTIVATION_PROMOTION_DRAFT,
  campaignStageAt,
  dbRowToDraft,
  draftToPublicConfig,
  normalizeActivationPromotionDraft,
  validateActivationPromotionDraft,
} from "../lib/activation-promotion-config.js";

describe("activation promotion config rules", () => {
  it("ships the approved Vietnamese CTA defaults and the legacy-safe fallback is disabled", () => {
    expect(DEFAULT_ACTIVATION_PROMOTION_DRAFT.headline).toBe("MIỄN PHÍ MÃ KÍCH HOẠT");
    expect(DEFAULT_ACTIVATION_PROMOTION_DRAFT.facebookCta).toBe("Nhóm Facebook");
    expect(DEFAULT_ACTIVATION_PROMOTION_DRAFT.adminCtaUrl).toBe("https://zalo.me/0900000000");
    expect(LEGACY_ACTIVATION_PROMOTION_DRAFT.enabled).toBe(false);
  });

  it("calculates an inclusive Vietnam-time campaign window", () => {
    const draft = { ...DEFAULT_ACTIVATION_PROMOTION_DRAFT, enabled: true, startDate: "2026-09-10", endDate: "2026-09-30" };
    expect(campaignStageAt(draft, new Date("2026-09-09T16:59:59.999Z"))).toBe("scheduled");
    expect(campaignStageAt(draft, new Date("2026-09-10T00:00:00.000Z"))).toBe("live");
    expect(campaignStageAt(draft, new Date("2026-09-30T16:59:59.999Z"))).toBe("live");
    expect(campaignStageAt(draft, new Date("2026-09-30T17:00:00.000Z"))).toBe("ended");
    expect(campaignStageAt({ ...draft, enabled: false }, new Date("2026-09-15T00:00:00.000Z"))).toBe("disabled");
  });

  it("normalizes whitespace and rejects unsafe or invalid values", () => {
    const normalized = normalizeActivationPromotionDraft({ ...DEFAULT_ACTIVATION_PROMOTION_DRAFT, name: "  Đợt tháng 9  " });
    expect(normalized.name).toBe("Đợt tháng 9");
    expect(() => validateActivationPromotionDraft({ ...normalized, startDate: "2026-09-31" })).toThrow("invalid_input");
    expect(() => validateActivationPromotionDraft({ ...normalized, primaryCtaUrl: "javascript:alert(1)" })).toThrow("invalid_input");
    expect(() => validateActivationPromotionDraft({ ...normalized, endDate: "2026-09-01" })).toThrow("invalid_input");
  });

  it("projects a config without server audit metadata", () => {
    const result = draftToPublicConfig(DEFAULT_ACTIVATION_PROMOTION_DRAFT, 4, "2026-09-17T00:00:00.000Z", new Date("2026-09-17T00:00:00.000Z"));
    expect(result.timezone).toBe(ACTIVATION_PROMOTION_TIMEZONE);
    expect(result.revision).toBe(4);
    expect(result.stage).toBe("live");
    expect(result).not.toHaveProperty("updatedBy");
    expect(result).not.toHaveProperty("audit");
  });

  it("maps timestamptz boundaries back to Vietnam calendar dates", () => {
    const draft = dbRowToDraft({
      ...DEFAULT_ACTIVATION_PROMOTION_DRAFT,
      start_at: "2026-09-09T17:00:00.000Z",
      end_at: "2026-09-30T16:59:59.999Z",
      timezone: ACTIVATION_PROMOTION_TIMEZONE,
      revision: 1,
      updated_at: null,
    } as never);
    expect(draft.startDate).toBe("2026-09-10");
    expect(draft.endDate).toBe("2026-09-30");
  });
});
