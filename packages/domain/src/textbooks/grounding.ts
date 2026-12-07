import { z } from "zod";
import type { GroundingEvidenceKind } from "@soanday/ai-contracts";
export {
  normalizeTextbookLessonTitle,
  textbookLessonTitlesMatch,
} from "./lesson-title.js";

const groundingRefSchema = z.string().regex(/^[TV][1-9]\d*$/u);

export const textbookScopeV1Schema = z.object({
  gradeId: z.number().int().min(1).max(12),
  subjectId: z.string().uuid(),
  editionId: z.string().uuid(),
  textbookLessonId: z.string().uuid(),
}).strict();

const groundingEvidenceKindSchema = z.enum([
  "text",
  "formula",
  "image",
  "table",
  "diagram",
  "callout",
]);

const groundingEvidenceSchema = z.object({
  ref: groundingRefSchema,
  kind: groundingEvidenceKindSchema,
  sourceId: z.string().uuid(),
  chunkId: z.string().uuid().nullable(),
  assetId: z.string().uuid().nullable(),
  editionId: z.string().uuid(),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/u),
  headingPath: z.array(z.string().min(1)),
  text: z.string(),
  label: z.string().min(1).nullable(),
  caption: z.string().min(1).nullable(),
}).strict().superRefine((evidence, context) => {
  if (evidence.pageEnd < evidence.pageStart) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_page_range_invalid" });
  }

  const isTextLike = evidence.kind === "text" || evidence.kind === "formula";
  if (isTextLike && !evidence.ref.startsWith("T")) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_text_ref_invalid" });
  }
  if (!isTextLike && !evidence.ref.startsWith("V")) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_visual_ref_invalid" });
  }

  if (evidence.kind === "text" && (evidence.chunkId === null || evidence.assetId !== null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_text_identity_invalid" });
  }
  if (evidence.kind === "formula" && (evidence.chunkId === null) === (evidence.assetId === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_formula_identity_invalid" });
  }
  if (!isTextLike && (evidence.chunkId !== null || evidence.assetId === null)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_visual_identity_invalid" });
  }
});

export const groundingPackV1Schema = z.object({
  schemaVersion: z.literal("grounding-pack-v1"),
  scope: textbookScopeV1Schema,
  textbookLabel: z.string().min(1),
  lessonTitle: z.string().min(1),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  evidence: z.array(groundingEvidenceSchema).min(1),
}).strict().superRefine((pack, context) => {
  if (pack.pageEnd < pack.pageStart) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "grounding_pack_range_invalid" });
  }

  const refs = new Set<string>();
  let nextTextRef = 1;
  let nextVisualRef = 1;
  let sawVisual = false;
  for (const [index, evidence] of pack.evidence.entries()) {
    if (evidence.editionId !== pack.scope.editionId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidence", index, "editionId"],
        message: "grounding_edition_scope_mismatch",
      });
    }
    if (evidence.pageStart < pack.pageStart || evidence.pageEnd > pack.pageEnd) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidence", index],
        message: "grounding_evidence_outside_lesson_range",
      });
    }
    if (refs.has(evidence.ref)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["evidence", index, "ref"],
        message: "grounding_ref_duplicate",
      });
    }
    refs.add(evidence.ref);

    if (evidence.ref.startsWith("T")) {
      if (sawVisual || evidence.ref !== `T${nextTextRef}`) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["evidence", index, "ref"],
          message: "grounding_ref_order_invalid",
        });
      }
      nextTextRef += 1;
    } else {
      sawVisual = true;
      if (evidence.ref !== `V${nextVisualRef}`) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["evidence", index, "ref"],
          message: "grounding_ref_order_invalid",
        });
      }
      nextVisualRef += 1;
    }
  }
});

export type TextbookScopeV1 = z.infer<typeof textbookScopeV1Schema>;
export type { GroundedClaimEvidenceAnalysis, GroundingEvidenceKind } from "@soanday/ai-contracts";
export {
  analyzeGroundedClaimEvidence,
  GROUNDED_FORMULA_EVIDENCE_KINDS,
  GROUNDED_VISUAL_EVIDENCE_KINDS,
} from "@soanday/ai-contracts";

export type GroundingEvidence = z.infer<typeof groundingEvidenceSchema>;
export type GroundingPackV1 = z.infer<typeof groundingPackV1Schema>;

export type GroundedCitationRef = { ref: string };

export interface HydratedGroundedCitation {
  ref: string;
  sourceId: string;
  chunkId: string | null;
  pageStart: number;
  pageEnd: number;
}

export interface ModelGroundingCatalog {
  textbookLabel: string;
  lessonTitle: string;
  pageStart: number;
  pageEnd: number;
  evidence: Array<{
    ref: string;
    kind: GroundingEvidenceKind;
    pageStart: number;
    pageEnd: number;
    headingPath: string[];
    text: string;
    label: string | null;
    caption: string | null;
  }>;
}

export type GroundingContractErrorCode =
  | "invalid_textbook_scope"
  | "invalid_grounding_pack"
  | "invalid_grounding_ref"
  | "unknown_grounding_ref"
  | "duplicate_grounding_ref";

export class GroundingContractError extends Error {
  constructor(readonly code: GroundingContractErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "GroundingContractError";
  }
}

export function parseTextbookScopeV1(input: unknown): TextbookScopeV1 {
  const parsed = textbookScopeV1Schema.safeParse(input);
  if (!parsed.success) {
    throw new GroundingContractError("invalid_textbook_scope", { cause: parsed.error });
  }
  return parsed.data;
}

export function parseGroundingPackV1(input: unknown): GroundingPackV1 {
  const parsed = groundingPackV1Schema.safeParse(input);
  if (!parsed.success) {
    throw new GroundingContractError("invalid_grounding_pack", { cause: parsed.error });
  }
  return parsed.data;
}

export function validateGroundedRefs(
  refs: readonly string[],
  packInput: unknown,
): GroundingEvidence[] {
  const pack = parseGroundingPackV1(packInput);
  const evidenceByRef = new Map(pack.evidence.map((evidence) => [evidence.ref, evidence]));
  const used = new Set<string>();

  return refs.map((ref) => {
    if (!groundingRefSchema.safeParse(ref).success) {
      throw new GroundingContractError("invalid_grounding_ref");
    }
    if (used.has(ref)) {
      throw new GroundingContractError("duplicate_grounding_ref");
    }
    const evidence = evidenceByRef.get(ref);
    if (!evidence) {
      throw new GroundingContractError("unknown_grounding_ref");
    }
    used.add(ref);
    return evidence;
  });
}

export function hydrateGroundedCitations(
  citations: readonly (GroundedCitationRef | string)[],
  pack: unknown,
): HydratedGroundedCitation[] {
  const evidence = validateGroundedRefs(
    citations.map((citation) => typeof citation === "string" ? citation : citation.ref),
    pack,
  );
  return evidence.map((item) => ({
    ref: item.ref,
    sourceId: item.sourceId,
    chunkId: item.chunkId,
    pageStart: item.pageStart,
    pageEnd: item.pageEnd,
  }));
}

export function toModelGroundingCatalog(packInput: unknown): ModelGroundingCatalog {
  const pack = parseGroundingPackV1(packInput);
  return {
    textbookLabel: pack.textbookLabel,
    lessonTitle: pack.lessonTitle,
    pageStart: pack.pageStart,
    pageEnd: pack.pageEnd,
    evidence: pack.evidence.map((item) => ({
      ref: item.ref,
      kind: item.kind,
      pageStart: item.pageStart,
      pageEnd: item.pageEnd,
      headingPath: item.headingPath,
      text: item.text,
      label: item.label,
      caption: item.caption,
    })),
  };
}
