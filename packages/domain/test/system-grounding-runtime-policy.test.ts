import { describe, expect, it } from "vitest";

import { resolveSystemGroundingRuntimePolicy } from "../src/textbooks/system-grounding-runtime-policy.js";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

describe("system grounding runtime policy", () => {
  it.each([
    {},
    { SGK_SYSTEM_GROUNDING_MODE: "" },
    { SGK_SYSTEM_GROUNDING_MODE: "invalid" },
    { SGK_SYSTEM_GROUNDING_MODE: "canary" },
    { SGK_SYSTEM_GROUNDING_MODE: "canary", SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS: "not-a-uuid" },
    { SGK_SYSTEM_GROUNDING_MODE: "on", SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS: ORG_A },
  ])("fails closed for missing or malformed configuration %#", (environment) => {
    expect(resolveSystemGroundingRuntimePolicy(environment, ORG_A)).toEqual({
      mode: "off", allowSystemGrounding: false, reasonCode: "configuration_invalid",
    });
  });

  it("defaults globally off and keeps the decision server-side", () => {
    expect(resolveSystemGroundingRuntimePolicy({ SGK_SYSTEM_GROUNDING_MODE: "off" }, ORG_A)).toEqual({
      mode: "off", allowSystemGrounding: false, reasonCode: "global_off",
    });
  });

  it("allows only an exact organization in canary mode", () => {
    const env = { SGK_SYSTEM_GROUNDING_MODE: "canary", SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS: `${ORG_A},${ORG_B}` };
    expect(resolveSystemGroundingRuntimePolicy(env, ORG_A).allowSystemGrounding).toBe(true);
    expect(resolveSystemGroundingRuntimePolicy(env, "33333333-3333-4333-8333-333333333333")).toEqual({
      mode: "canary", allowSystemGrounding: false, reasonCode: "organization_not_allowlisted",
    });
  });

  it("allows all authenticated organizations only for an exact valid on configuration", () => {
    expect(resolveSystemGroundingRuntimePolicy({ SGK_SYSTEM_GROUNDING_MODE: "on" }, ORG_A)).toEqual({
      mode: "on", allowSystemGrounding: true, reasonCode: "global_on",
    });
    expect(resolveSystemGroundingRuntimePolicy({ SGK_SYSTEM_GROUNDING_MODE: "on" }, undefined).allowSystemGrounding).toBe(false);
  });
});
