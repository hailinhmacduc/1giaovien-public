import { z } from "zod";

export const textbookAssetTypeSchema = z.enum(["image", "table", "diagram", "formula", "callout"]);

const optionalAssetTextSchema = z.string().trim().max(8_000).nullable();
const assetBBoxSchema = z.object({
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
}).strict();

export const textbookAssetReviewDraftSchema = z.object({
  assetType: textbookAssetTypeSchema,
  bbox: assetBBoxSchema,
  label: optionalAssetTextSchema,
  captionText: optionalAssetTextSchema,
  extractedText: optionalAssetTextSchema,
}).strict().superRefine((asset, context) => {
  if (asset.assetType === "formula" && !asset.extractedText) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["extractedText"],
      message: "textbook_asset_formula_transcription_required",
    });
  }
  if (asset.assetType !== "formula" && !asset.label && !asset.captionText && !asset.extractedText) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["label"],
      message: "textbook_asset_description_required",
    });
  }
});

export const textbookPageAssetReviewSubmissionSchema = z.object({
  pageId: z.string().uuid(),
  expectedPageContentHash: z.string().regex(/^[a-f0-9]{64}$/u),
  assets: z.array(textbookAssetReviewDraftSchema).max(40),
}).strict();

export type TextbookAssetType = z.infer<typeof textbookAssetTypeSchema>;
export type TextbookAssetReviewDraft = z.infer<typeof textbookAssetReviewDraftSchema>;
export type TextbookPageAssetReviewSubmission = z.infer<typeof textbookPageAssetReviewSubmissionSchema>;

export class TextbookAssetReviewContractError extends Error {
  constructor(readonly code: string, options?: ErrorOptions) {
    super(code, options);
    this.name = "TextbookAssetReviewContractError";
  }
}

export function parseTextbookPageAssetReviewSubmission(input: unknown): TextbookPageAssetReviewSubmission {
  const parsed = textbookPageAssetReviewSubmissionSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const code = parsed.error.issues.find((issue) => (
    issue.message === "textbook_asset_formula_transcription_required"
    || issue.message === "textbook_asset_description_required"
  ))?.message ?? "textbook_asset_review_invalid";
  throw new TextbookAssetReviewContractError(code, { cause: parsed.error });
}
