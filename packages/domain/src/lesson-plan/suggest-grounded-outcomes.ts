import {
  OUTCOME_SUGGESTIONS_JSON_SCHEMA,
  parseOutcomeSuggestions,
  type AIGateway,
  type OutcomeSuggestions,
} from "@soanday/ai-contracts";
import {
  analyzeGroundedClaimEvidence,
  GroundingContractError,
  parseGroundingPackV1,
  parseTextbookScopeV1,
  textbookLessonTitlesMatch,
  toModelGroundingCatalog,
  validateGroundedRefs,
  type GroundingPackV1,
  type TextbookScopeV1,
} from "../textbooks/grounding.js";

export type GroundingPackRetriever = (
  db: unknown,
  args: {
    scope: TextbookScopeV1;
    query: string;
    requiredTerms?: string[];
    allowSystemGrounding?: boolean;
  },
) => Promise<GroundingPackV1>;

export type OutcomeSuggestionServiceErrorCode =
  | "missing_input"
  | "needs_sgk_source"
  | "lesson_title_mismatch"
  | "invalid_ai_output";

export class OutcomeSuggestionServiceError extends Error {
  constructor(readonly code: OutcomeSuggestionServiceErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "OutcomeSuggestionServiceError";
  }
}

export interface SuggestGroundedOutcomesArgs {
  db: unknown;
  gateway: AIGateway;
  retrieveGroundingPack: GroundingPackRetriever;
  scope?: unknown;
  title: string;
  topic: string;
  allowSystemGrounding?: boolean;
}

/** Shared, source-bound implementation used by the web route and AI worker. */
export async function suggestGroundedOutcomes(
  args: SuggestGroundedOutcomesArgs,
): Promise<{ items: OutcomeSuggestions["outcomes"] }> {
  const title = args.title.trim();
  const topic = args.topic.trim();
  if (!title && !topic) throw new OutcomeSuggestionServiceError("missing_input");

  let pack: GroundingPackV1;
  try {
    const scope = parseTextbookScopeV1(args.scope);
    pack = parseGroundingPackV1(await args.retrieveGroundingPack(args.db, {
      scope,
      query: [title, topic].filter(Boolean).join(" "),
      allowSystemGrounding: args.allowSystemGrounding === true,
    }));
    assertExactScope(scope, pack);
  } catch (error) {
    if (error instanceof GroundingContractError || hasGroundingUnavailableCode(error)) {
      throw new OutcomeSuggestionServiceError("needs_sgk_source", { cause: error });
    }
    throw error;
  }

  if (title && !textbookLessonTitlesMatch(title, pack.lessonTitle)) {
    throw new OutcomeSuggestionServiceError("lesson_title_mismatch");
  }

  const evidenceKinds = [...new Set(pack.evidence.map((item) => item.kind))].sort();
  const hasFormulaEvidence = evidenceKinds.includes("formula");
  const hasVisualEvidence = evidenceKinds.some((kind) => ["image", "table", "diagram", "callout"].includes(kind));
  const evidenceInstruction = [
    `Evidence kinds hiện có: ${evidenceKinds.join(", ")}.`,
    !hasFormulaEvidence
      ? "Nguồn không có evidence công thức; không yêu cầu viết, nhớ hoặc biến đổi công thức trong mục tiêu."
      : "",
    !hasVisualEvidence
      ? "Nguồn không có evidence hình ảnh; không dùng các từ hoặc yêu cầu về hình ảnh, hình, bảng, sơ đồ, biểu đồ hoặc đồ thị; không yêu cầu quan sát hay đọc hình/bảng."
      : "",
  ].filter(Boolean).join(" ");

  const raw = await args.gateway.generateStructured<unknown>(
    "planner",
    {
      task: "suggest_outcomes",
      title: pack.lessonTitle,
      topic,
      grade: pack.scope.gradeId,
      subjectId: pack.scope.subjectId,
      textbookEvidence: toModelGroundingCatalog(pack),
      groundingInstruction:
        "Chỉ đề xuất yêu cầu cần đạt được hỗ trợ trực tiếp bởi textbookEvidence của SGK đã chọn. " +
        "Mỗi mục phải có sourceRefs Tn/Vn lấy từ catalog; không được tự tạo ref hoặc suy diễn ngoài evidence. " +
        evidenceInstruction,
    },
    OUTCOME_SUGGESTIONS_JSON_SCHEMA,
  );
  const parsed = parseOutcomeSuggestions(raw);
  if (!parsed.ok) throw new OutcomeSuggestionServiceError("invalid_ai_output");

  const safeOutcomes: OutcomeSuggestions["outcomes"] = [];
  let firstInvalidError: unknown;
  for (const outcome of parsed.value.outcomes) {
    try {
      const evidence = validateGroundedRefs(outcome.sourceRefs, pack);
      assertOutcomeClaimsHaveEvidence(outcome.text_vi, evidence);
      safeOutcomes.push(outcome);
    } catch (error) {
      firstInvalidError ??= error;
    }
  }
  if (safeOutcomes.length === 0) {
    throw new OutcomeSuggestionServiceError("invalid_ai_output", { cause: firstInvalidError });
  }
  return { items: safeOutcomes };
}

function assertExactScope(expected: TextbookScopeV1, pack: GroundingPackV1): void {
  if (
    pack.scope.gradeId !== expected.gradeId
    || pack.scope.subjectId !== expected.subjectId
    || pack.scope.editionId !== expected.editionId
    || pack.scope.textbookLessonId !== expected.textbookLessonId
  ) throw new GroundingContractError("invalid_grounding_pack");
}

function assertOutcomeClaimsHaveEvidence(
  text: string,
  evidence: ReturnType<typeof validateGroundedRefs>,
): void {
  const analysis = analyzeGroundedClaimEvidence([text], evidence.map((item) => item.kind));
  if (analysis.hasFormulaClaim && !analysis.hasFormulaEvidence) throw new Error("grounded_formula_evidence_required");
  if (analysis.hasVisualClaim && !analysis.hasVisualEvidence) throw new Error("grounded_visual_evidence_required");
}

function hasGroundingUnavailableCode(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "scope_mismatch"
    || code === "edition_not_published"
    || code === "lesson_not_published"
    || code === "lesson_range_missing"
    || code === "no_published_chunks"
    || code === "evidence_not_covered";
}
