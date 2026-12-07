import {
  LESSON_PLAN_V1_SCHEMA,
  parseLessonPlanV1,
  type LessonPlanV1,
} from "./lesson-plan-v1.js";
import {
  LESSON_PLAN_V2_SCHEMA,
  parseLessonPlanV2,
  type LessonActivityV2,
  type LessonPlanV2,
} from "./lesson-plan-v2.js";

export type GroundingEvidenceKind = "text" | "formula" | "image" | "table" | "diagram" | "callout";

export const GROUNDED_FORMULA_EVIDENCE_KINDS = ["formula"] as const satisfies readonly GroundingEvidenceKind[];
export const GROUNDED_VISUAL_EVIDENCE_KINDS = ["image", "table", "diagram"] as const satisfies readonly GroundingEvidenceKind[];

export interface GroundedClaimEvidenceAnalysis {
  hasFormulaClaim: boolean;
  hasVisualClaim: boolean;
  hasNumericClaim: boolean;
  hasFormulaEvidence: boolean;
  hasVisualEvidence: boolean;
}

const CLAIM_ACTION_TARGET_MAX_FILLERS = 4;
const FORMULA_ACTIONS = [
  ["tìm"], ["lập"], ["giải"], ["viết"], ["chứng", "minh"], ["tính"],
  ["biểu", "diễn"], ["xác", "định"], ["biến", "đổi"], ["sử", "dụng"],
  ["vận", "dụng"], ["thiết", "lập"], ["nêu"], ["nhận", "biết"],
] as const;
const VISUAL_ACTIONS = [
  ["quan", "sát"], ["dựa", "vào"], ["dựa", "trên"], ["đọc"], ["xem"],
  ["phân", "tích"], ["nhận", "xét"], ["mô", "tả"], ["khảo", "sát"],
] as const;
const CLAIM_CLAUSE_BOUNDARY_RE = /[\p{P}\p{S}\r\n\u000B\u000C\u0085\u2028\u2029]+/u;

interface DelimiterCandidate { open: boolean; hasContent: boolean }

function hasMathDelimitedContent(text: string): boolean {
  const inlineDollar: DelimiterCandidate = { open: false, hasContent: false };
  const displayDollar: DelimiterCandidate = { open: false, hasContent: false };
  const parenthesis: DelimiterCandidate = { open: false, hasContent: false };
  const bracket: DelimiterCandidate = { open: false, hasContent: false };
  const candidates = [inlineDollar, displayDollar, parenthesis, bracket] as const;
  let precedingBackslashIsOdd = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (isClaimLineBoundary(character)) {
      for (const candidate of candidates) resetDelimiterCandidate(candidate);
      precedingBackslashIsOdd = false;
      continue;
    }

    const isEscaped = precedingBackslashIsOdd;
    if (character === "\\" && !isEscaped) {
      const delimiter = text[index + 1];
      if (delimiter === "(" || delimiter === "[") {
        const ownCandidate = delimiter === "(" ? parenthesis : bracket;
        markOtherDelimiterCandidates(candidates, ownCandidate);
        if (ownCandidate.open) ownCandidate.hasContent = true;
        else ownCandidate.open = true;
        index += 1;
        precedingBackslashIsOdd = false;
        continue;
      }
      if (delimiter === ")" || delimiter === "]") {
        const ownCandidate = delimiter === ")" ? parenthesis : bracket;
        markOtherDelimiterCandidates(candidates, ownCandidate);
        if (ownCandidate.open && ownCandidate.hasContent) return true;
        resetDelimiterCandidate(ownCandidate);
        index += 1;
        precedingBackslashIsOdd = false;
        continue;
      }
    }

    if (character === "$" && !isEscaped) {
      if (text[index + 1] === "$") {
        markDelimiterCandidates([parenthesis, bracket]);
        if (inlineDollar.open && inlineDollar.hasContent) return true;
        resetDelimiterCandidate(inlineDollar);
        if (displayDollar.open) {
          if (displayDollar.hasContent) return true;
          resetDelimiterCandidate(displayDollar);
        } else displayDollar.open = true;
        index += 1;
        precedingBackslashIsOdd = false;
        continue;
      }
      markDelimiterCandidates([displayDollar, parenthesis, bracket]);
      if (inlineDollar.open) {
        if (inlineDollar.hasContent) return true;
        resetDelimiterCandidate(inlineDollar);
      } else inlineDollar.open = true;
      precedingBackslashIsOdd = false;
      continue;
    }

    if (!/\s/u.test(character)) markDelimiterCandidates(candidates);
    precedingBackslashIsOdd = character === "\\" ? !precedingBackslashIsOdd : false;
  }
  return false;
}

function resetDelimiterCandidate(candidate: DelimiterCandidate): void {
  candidate.open = false;
  candidate.hasContent = false;
}

function markDelimiterCandidates(candidates: readonly DelimiterCandidate[]): void {
  for (const candidate of candidates) if (candidate.open) candidate.hasContent = true;
}

function markOtherDelimiterCandidates(candidates: readonly DelimiterCandidate[], excluded: DelimiterCandidate): void {
  for (const candidate of candidates) if (candidate !== excluded && candidate.open) candidate.hasContent = true;
}

function isClaimLineBoundary(character: string): boolean {
  return character === "\r" || character === "\n"
    || character === "\u000B" || character === "\u000C" || character === "\u0085"
    || character === "\u2028" || character === "\u2029";
}

function hasBoundedActionTarget(claimParts: readonly string[], targetKind: "formula" | "visual"): boolean {
  const actions = targetKind === "formula" ? FORMULA_ACTIONS : VISUAL_ACTIONS;
  for (const claimPart of claimParts) {
    for (const clause of claimPart.split(CLAIM_CLAUSE_BOUNDARY_RE)) {
      const tokens = clause.match(/[\p{L}\p{N}]+/gu) ?? [];
      for (let actionIndex = 0; actionIndex < tokens.length; actionIndex += 1) {
        for (const action of actions) {
          if (!matchesTokensAt(tokens, actionIndex, action)) continue;
          const targetStart = actionIndex + action.length;
          if (targetKind === "formula" && action.length === 1 && action[0] === "tìm" && tokens[targetStart] === "hiểu") continue;
          const targetEnd = Math.min(tokens.length, targetStart + CLAIM_ACTION_TARGET_MAX_FILLERS + 1);
          for (let targetIndex = targetStart; targetIndex < targetEnd; targetIndex += 1) {
            if (targetKind === "formula" && isFormulaTargetAt(tokens, targetIndex)) return true;
            if (targetKind === "visual" && isVisualTargetAt(tokens, targetIndex)) return true;
          }
        }
      }
    }
  }
  return false;
}

function matchesTokensAt(tokens: readonly string[], index: number, expected: readonly string[]): boolean {
  return expected.every((token, offset) => tokens[index + offset] === token);
}

function isFormulaTargetAt(tokens: readonly string[], index: number): boolean {
  const isIncidentalKnowledgeTitle = tokens[index - 2] === "kiến" && tokens[index - 1] === "thức";
  return (!isIncidentalKnowledgeTitle && tokens[index] === "phương" && tokens[index + 1] === "trình")
    || (tokens[index] === "công" && tokens[index + 1] === "thức")
    || (tokens[index] === "biểu" && tokens[index + 1] === "thức")
    || (tokens[index] === "đẳng" && tokens[index + 1] === "thức");
}

function isVisualTargetAt(tokens: readonly string[], index: number): boolean {
  const token = tokens[index];
  const next = tokens[index + 1];
  return (token === "hình" && next !== "thành") || (token === "bảng" && next !== "kiểm") || (token === "ảnh" && next !== "hưởng");
}

function hasStandaloneRelativeVisualReference(claimParts: readonly string[]): boolean {
  for (const claimPart of claimParts) {
    const clauses = claimPart.split(CLAIM_CLAUSE_BOUNDARY_RE).map((clause) => clause.trim()).filter((clause) => clause.length > 0);
    for (const clause of clauses) {
      const tokens = clause.match(/[\p{L}\p{N}]+/gu) ?? [];
      for (let index = 0; index < tokens.length; index += 1) {
        const noun = tokens[index];
        const suffix = tokens[index + 1];
        if ((noun === "hình" || noun === "bảng" || noun === "ảnh") && (suffix === "bên" || suffix === "sau" || suffix === "dưới" || suffix === "trên")) return true;
        if ((noun === "hình" || noun === "bảng" || noun === "ảnh") && suffix === "trong" && (tokens[index + 2] === "sách" || tokens[index + 2] === "sgk")) return true;
      }
    }
  }
  return false;
}

/** Shared classifier for caller-selected structured claim fields; never pass titles or prompts. */
export function analyzeGroundedClaimEvidence(
  claimParts: readonly string[],
  evidenceKinds: readonly GroundingEvidenceKind[],
): GroundedClaimEvidenceAnalysis {
  const sourceClaimParts = claimParts.map((part) => part.normalize("NFC").toLocaleLowerCase("vi-VN"));
  const normalizedClaimParts = sourceClaimParts.map((part) => part.normalize("NFKC"));
  const hasFormulaClaim = normalizedClaimParts.some((text) => (
    /(?:công thức|biểu thức|đẳng thức|[∫√∑∏])/u.test(text)
      || /\\(?:begin|frac|dfrac|tfrac|sqrt|sum|prod|int|lim|left|right|cdot|times|leq|geq|neq|overline|vec|sin|cos|tan|log|ln)\b/u.test(text)
      || hasMathDelimitedContent(text)
      || /[\p{L}\p{N})\]}]\s*(?:=|≠|≤|≥|<|>)\s*[\p{L}\p{N}(\[{]/u.test(text)
      || /[\p{L}\p{N})\]}]\s*\^\s*(?:\{[^}\r\n]+\}|[\p{L}\p{N}])/u.test(text)
      || /(?:(?:^|[^\p{L}\p{N}_])\p{L}|[)\]}])\s*_\s*(?:\{[^}\r\n]+\}|\d+)/u.test(text)
  )) || hasBoundedActionTarget(normalizedClaimParts, "formula")
    || sourceClaimParts.some((text) => /[\p{L}\p{N})\]}][⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉]+/u.test(text));
  const hasVisualClaim = normalizedClaimParts.some((text) => (
    /(?:biểu\s*đồ|sơ\s*đồ|đồ\s*thị)/u.test(text)
      || /hình\s+(?:\d+(?:[.]\d+)*|minh\s*họa|vẽ|ảnh)/u.test(text)
      || /bảng\s+(?:\d+(?:[.]\d+)*|dữ\s+liệu)/u.test(text)
      || /ảnh\s+minh\s*họa/u.test(text)
  )) || hasBoundedActionTarget(normalizedClaimParts, "visual") || hasStandaloneRelativeVisualReference(normalizedClaimParts);

  return {
    hasFormulaClaim,
    hasVisualClaim,
    hasNumericClaim: normalizedClaimParts.some((text) => /\d+(?:[.,]\d+)?%?/u.test(text)),
    hasFormulaEvidence: evidenceKinds.some((kind) => (GROUNDED_FORMULA_EVIDENCE_KINDS as readonly GroundingEvidenceKind[]).includes(kind)),
    hasVisualEvidence: evidenceKinds.some((kind) => (GROUNDED_VISUAL_EVIDENCE_KINDS as readonly GroundingEvidenceKind[]).includes(kind)),
  };
}

export function buildLessonRewriteInput(params: { instruction: string; current: LessonPlanV1 | LessonPlanV2 }): Record<string, unknown> {
  return {
    task: "rewrite_lesson_content",
    instruction: params.instruction,
    immutablePolicy: [
      "keep_schema_metadata_citations_and_provenance_exact",
      "keep_activity_identity_order_phase_duration_and_source_refs_exact",
      "do_not_add_subject_facts_formulas_visuals_or_numbers_not_present_in_current_plan",
      "return_json_only_matching_the_supplied_schema",
    ],
    currentLesson: params.current,
  };
}

export function lessonRewriteSchemaFor(content: LessonPlanV1 | LessonPlanV2): Record<string, unknown> {
  return content.schemaVersion === "lesson-plan-v2" ? LESSON_PLAN_V2_SCHEMA : LESSON_PLAN_V1_SCHEMA;
}

export type LessonRewriteMaterialization =
  | { ok: true; value: LessonPlanV1 | LessonPlanV2 }
  | { ok: false; code: "invalid_ai_output" | "invalid_sgk_citation"; errors: string[] };

export function materializeLessonRewrite(params: {
  current: LessonPlanV1 | LessonPlanV2;
  candidate: unknown;
  sourceSnapshot: unknown;
}): LessonRewriteMaterialization {
  const current = parseByVersion(params.current, params.current.schemaVersion);
  const candidate = parseByVersion(params.candidate, params.current.schemaVersion);
  if (!current || !candidate) return invalidOutput("candidate_schema_invalid");
  if (candidate.schemaVersion !== current.schemaVersion) return invalidOutput("candidate_schema_invalid");
  if (!sameJson(candidate.metadata, current.metadata)) return invalidOutput("metadata_changed");
  if (!sameJson(candidate.citations, current.citations)) return invalidOutput("citations_changed");
  if (!sameJson(activityInvariantProjection(candidate), activityInvariantProjection(current))) return invalidOutput("activity_structure_changed");
  if (current.schemaVersion === "lesson-plan-v1" && candidate.schemaVersion === "lesson-plan-v1"
    && !sameJson(v1ObjectiveInvariantProjection(candidate), v1ObjectiveInvariantProjection(current))) {
    return invalidOutput("objective_provenance_changed");
  }

  if (current.schemaVersion === "lesson-plan-v2" && candidate.schemaVersion === "lesson-plan-v2") {
    const groundingError = validateNewGroundedClaims(current, candidate, params.sourceSnapshot);
    if (groundingError) return { ok: false, code: "invalid_sgk_citation", errors: [groundingError] };
  }
  return { ok: true, value: candidate };
}

function parseByVersion(value: unknown, schemaVersion: LessonPlanV1["schemaVersion"] | LessonPlanV2["schemaVersion"]): LessonPlanV1 | LessonPlanV2 | null {
  const parsed = schemaVersion === "lesson-plan-v2" ? parseLessonPlanV2(value) : parseLessonPlanV1(value);
  return parsed.ok ? parsed.value : null;
}

function invalidOutput(error: string): LessonRewriteMaterialization {
  return { ok: false, code: "invalid_ai_output", errors: [error] };
}

function activityInvariantProjection(plan: LessonPlanV1 | LessonPlanV2): unknown {
  if (plan.schemaVersion === "lesson-plan-v2") {
    return plan.activities.map(({ id, phase, durationMinutes, sourceRefs }) => ({ id, phase, durationMinutes, sourceRefs }));
  }
  return plan.activities.map(({ id, durationMinutes, objectiveIds, sourceRefs, locked }) => ({ id, durationMinutes, objectiveIds, sourceRefs, locked }));
}

function v1ObjectiveInvariantProjection(plan: LessonPlanV1): unknown {
  return plan.objectives.map(({ id, category, sourceRefs }) => ({ id, category, sourceRefs }));
}

function validateNewGroundedClaims(current: LessonPlanV2, candidate: LessonPlanV2, sourceSnapshot: unknown): string | null {
  const grounding = parseFrozenGrounding(sourceSnapshot);
  if (grounding === null) return null;
  if (!grounding.ok) return "grounded_snapshot_invalid";

  for (let index = 0; index < candidate.activities.length; index += 1) {
    const currentActivity = current.activities[index]!;
    const candidateActivity = candidate.activities[index]!;
    const currentClaimParts = new Set(activityClaimParts(currentActivity));
    const evidenceKinds: GroundingEvidenceKind[] = [];
    for (const ref of candidateActivity.sourceRefs) {
      const kind = grounding.evidenceKindsByRef.get(ref);
      if (!kind) return "grounded_snapshot_invalid";
      evidenceKinds.push(kind);
    }
    const newClaimParts = activityClaimParts(candidateActivity).filter((part) => !currentClaimParts.has(part));
    // "New" has to mean a new CLAIM, not a new sentence. The three rules below
    // run on parts the current activity does not contain verbatim, so simply
    // rephrasing a sentence made every fact inside it look freshly invented:
    // "Chia lớp thành 4 nhóm, mỗi nhóm đếm tiếp 5 số." reworded to "...4 nhóm
    // nhỏ; ...5 số." was rejected as introducing the numbers 4 and 5 it already
    // had. Rewording is the whole point of "Chỉnh sửa bằng AI", so the guard
    // fired on the feature's main use. Compare what is ASSERTED instead, and
    // skip the rules when the rewrite asserts nothing the activity lacked.
    if (introducedClaimAtoms(currentActivity, candidateActivity).size === 0) continue;
    const newClaims = analyzeGroundedClaimEvidence(newClaimParts, evidenceKinds);
    if (newClaims.hasFormulaClaim && !newClaims.hasFormulaEvidence) return "grounded_formula_evidence_required";
    if (newClaims.hasVisualClaim && !newClaims.hasVisualEvidence) return "grounded_visual_evidence_required";
    if (newClaims.hasNumericClaim && evidenceKinds.length === 0) return "grounded_numeric_evidence_required";
  }
  return null;
}

/**
 * What an activity actually asserts, as comparable atoms: every number literal,
 * every math-delimited fragment (whitespace-insensitive), and a marker for the
 * formula/visual claim classes so that merely starting to talk about a "công
 * thức" or a "hình" still counts as new.
 *
 * Atoms — not sentences — are what the rewrite policy cares about. `$x = 2$`
 * becoming `$y = 9$` introduces `math:$y=9$` and `number:9`, so a changed
 * formula is still caught; the same formula inside a reworded sentence
 * introduces nothing.
 *
 * Deliberate limit: a formula carrying no digits and no math delimiters
 * ("công thức tính chu vi" → "công thức tính diện tích") reduces to the bare
 * `formula` marker on both sides and passes. Catching that would need to
 * understand the mathematics, and the alternative — rejecting every reworded
 * sentence that mentions a formula — is what made the feature unusable.
 */
function claimAtoms(activity: LessonActivityV2): Set<string> {
  const parts = activityClaimParts(activity);
  const claims = analyzeGroundedClaimEvidence(parts, []);
  const atoms = new Set<string>();
  if (claims.hasFormulaClaim) atoms.add("formula");
  if (claims.hasVisualClaim) atoms.add("visual");
  const text = parts.join(" ").normalize("NFC").toLocaleLowerCase("vi-VN");
  for (const match of text.matchAll(/\d+(?:[.,]\d+)?%?/gu)) atoms.add(`number:${match[0]}`);
  for (const match of text.matchAll(/\$[^$\r\n]+\$/gu)) atoms.add(`math:${match[0].replace(/\s+/gu, "")}`);
  return atoms;
}

/** Atoms the candidate asserts that the current activity did not. */
function introducedClaimAtoms(current: LessonActivityV2, candidate: LessonActivityV2): Set<string> {
  const currentAtoms = claimAtoms(current);
  return new Set([...claimAtoms(candidate)].filter((atom) => !currentAtoms.has(atom)));
}

function activityClaimParts(activity: LessonActivityV2): string[] {
  return [...activity.content, ...activity.product, ...Object.values(activity.organization).flat()];
}

function parseFrozenGrounding(sourceSnapshot: unknown): { ok: true; evidenceKindsByRef: Map<string, GroundingEvidenceKind> } | { ok: false } | null {
  if (!isRecord(sourceSnapshot) || sourceSnapshot.grounding === undefined) return null;
  if (!isRecord(sourceSnapshot.grounding) || sourceSnapshot.grounding.schemaVersion !== "grounding-pack-v1" || !Array.isArray(sourceSnapshot.grounding.evidence)) return { ok: false };
  const evidenceKindsByRef = new Map<string, GroundingEvidenceKind>();
  for (const evidence of sourceSnapshot.grounding.evidence) {
    if (!isRecord(evidence) || typeof evidence.ref !== "string" || !isGroundingEvidenceKind(evidence.kind) || evidenceKindsByRef.has(evidence.ref)) return { ok: false };
    evidenceKindsByRef.set(evidence.ref, evidence.kind);
  }
  return evidenceKindsByRef.size > 0 ? { ok: true, evidenceKindsByRef } : { ok: false };
}

function isGroundingEvidenceKind(value: unknown): value is GroundingEvidenceKind {
  return value === "text" || value === "formula" || value === "image" || value === "table" || value === "diagram" || value === "callout";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameJson(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }
