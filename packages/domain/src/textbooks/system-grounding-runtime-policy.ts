export const SYSTEM_GROUNDING_MODE_ENV = "SGK_SYSTEM_GROUNDING_MODE" as const;
export const SYSTEM_GROUNDING_CANARY_ORG_IDS_ENV = "SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS" as const;
type PolicyEnvironment = Record<string, string | undefined>;
type PolicyDecision = { mode: "off" | "canary" | "on"; allowSystemGrounding: boolean;
  reasonCode: "configuration_invalid" | "global_off" | "organization_not_allowlisted" | "canary_allowlisted" | "global_on" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Server-only decision. Missing or malformed configuration always denies system sources. */
export function resolveSystemGroundingRuntimePolicy(environment: PolicyEnvironment, organizationId: string | undefined): PolicyDecision {
  const mode = environment[SYSTEM_GROUNDING_MODE_ENV];
  const rawAllowlist = environment[SYSTEM_GROUNDING_CANARY_ORG_IDS_ENV];
  if (mode !== "off" && mode !== "canary" && mode !== "on") return invalid();
  if (!organizationId || !UUID.test(organizationId)) return invalid();
  if (mode === "off") {
    if (rawAllowlist !== undefined && rawAllowlist !== "") return invalid();
    return { mode, allowSystemGrounding: false, reasonCode: "global_off" };
  }
  if (mode === "on") {
    if (rawAllowlist !== undefined && rawAllowlist !== "") return invalid();
    return { mode, allowSystemGrounding: true, reasonCode: "global_on" };
  }
  if (!rawAllowlist) return invalid();
  const ids = rawAllowlist.split(",");
  if (ids.some((id) => id.trim() !== id || !UUID.test(id)) || new Set(ids).size !== ids.length) return invalid();
  return ids.includes(organizationId)
    ? { mode, allowSystemGrounding: true, reasonCode: "canary_allowlisted" }
    : { mode, allowSystemGrounding: false, reasonCode: "organization_not_allowlisted" };
}
function invalid(): PolicyDecision {
  return { mode: "off", allowSystemGrounding: false, reasonCode: "configuration_invalid" };
}
