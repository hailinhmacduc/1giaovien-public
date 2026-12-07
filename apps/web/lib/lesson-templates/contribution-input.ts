import { z } from "zod";
import { educationLevelForGrade } from "@soanday/domain";
import { templateMetadataSuggestionSchema } from "@soanday/ai-contracts";

/** Community source files share the existing private materials bucket cap. */
export const CONTRIBUTION_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const CONTRIBUTION_UPLOAD_MIME_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export const CONTRIBUTION_STORAGE_BUCKET = "materials";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Metadata is teacher-editable, but remains bounded and taxonomy-shaped. */
export const contributionMetadataSchema = templateMetadataSuggestionSchema
  .extend({ subjectId: z.string().trim().refine((value) => UUID_PATTERN.test(value), "subjectId phải là UUID hợp lệ") })
  .strict()
  .transform((value) => ({
    ...value,
    title: value.title.trim().normalize("NFC"),
    topic: value.topic.trim().normalize("NFC"),
    summary: value.summary?.trim().normalize("NFC"),
    lessonType: value.lessonType?.trim().normalize("NFC"),
    tags: value.tags?.map((tag) => tag.trim().normalize("NFC")),
    learningOutcomes: value.learningOutcomes?.map((outcome) => outcome.trim().normalize("NFC")),
  }));

/** The three declarations in the package workflow are all affirmative. */
export const contributionDeclarationsSchema = z.object({
  rightsConfirmed: z.literal(true),
  privacyConfirmed: z.literal(true),
  termsAccepted: z.literal(true),
}).strict();

const contributionInputSchema = z.object({
  sourceType: z.enum(["LESSON_PLAN", "UPLOAD"]),
  lessonPlanId: z.string().trim().refine((value) => UUID_PATTERN.test(value), "lessonPlanId phải là UUID hợp lệ").optional(),
  metadata: contributionMetadataSchema,
  declarations: contributionDeclarationsSchema,
}).strict();

export type ContributionMetadata = z.infer<typeof contributionMetadataSchema>;
export type ContributionDeclarations = z.infer<typeof contributionDeclarationsSchema>;
export type ContributionSourceType = "LESSON_PLAN" | "UPLOAD";
export type ContributionInput = {
  sourceType: ContributionSourceType;
  lessonPlanId?: string;
  metadata: ContributionMetadata;
  declarations: ContributionDeclarations;
};

export type ContributionInputResult =
  | { ok: true; value: ContributionInput }
  | { ok: false; errors: string[] };

export type ContributionFileMeta = {
  filename: string;
  mimeType: (typeof CONTRIBUTION_UPLOAD_MIME_TYPES)[keyof typeof CONTRIBUTION_UPLOAD_MIME_TYPES];
  sizeBytes: number;
  extension: "pdf" | "docx";
};

export type ContributionFileResult =
  | { ok: true; value: ContributionFileMeta }
  | { ok: false; error: "missing_file" | "unsupported_type" | "empty_file" | "file_too_large" | "invalid_filename" };

/** Parse the JSON wizard payload and enforce the source-specific invariants. */
export function parseContributionInput(input: unknown): ContributionInputResult {
  const parsed = contributionInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  }

  const value = parsed.data;
  if (value.sourceType === "LESSON_PLAN" && !value.lessonPlanId) {
    return { ok: false, errors: ["lessonPlanId: bắt buộc với nguồn giáo án trong 1giaovien"] };
  }
  if (value.sourceType === "UPLOAD" && value.lessonPlanId) {
    return { ok: false, errors: ["lessonPlanId: không áp dụng với nguồn upload"] };
  }
  if (educationLevelForGrade(value.metadata.grade).toUpperCase() !== value.metadata.educationLevel) {
    return { ok: false, errors: [`metadata.educationLevel: không khớp lớp ${value.metadata.grade}`] };
  }
  return { ok: true, value };
}

export function parseContributionMetadata(input: unknown):
  | { ok: true; value: ContributionMetadata }
  | { ok: false; errors: string[] } {
  const parsed = contributionMetadataSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  const expected = educationLevelForGrade(parsed.data.grade).toUpperCase();
  if (expected !== parsed.data.educationLevel) return { ok: false, errors: [`educationLevel: không khớp lớp ${parsed.data.grade}`] };
  return { ok: true, value: parsed.data };
}

/** Parse a browser File (or a file-like object from a route/unit test). */
export function parseContributionFile(input: { name?: unknown; type?: unknown; size?: unknown } | null | undefined): ContributionFileResult {
  if (!input || typeof input.name !== "string" || typeof input.type !== "string" || typeof input.size !== "number") {
    return { ok: false, error: "missing_file" };
  }
  const filename = input.name.trim().normalize("NFC");
  if (!isSafeContributionFilename(filename)) return { ok: false, error: "invalid_filename" };
  const extension = extensionForMime(input.type);
  if (!extension || !filename.toLocaleLowerCase("en-US").endsWith(`.${extension}`)) {
    return { ok: false, error: "unsupported_type" };
  }
  if (!Number.isInteger(input.size) || input.size <= 0) return { ok: false, error: "empty_file" };
  if (input.size > CONTRIBUTION_UPLOAD_MAX_BYTES) return { ok: false, error: "file_too_large" };
  return {
    ok: true,
    value: {
      filename,
      mimeType: input.type as ContributionFileMeta["mimeType"],
      sizeBytes: input.size,
      extension,
    },
  };
}

export function parseContributionDeclarations(input: unknown):
  | { ok: true; value: ContributionDeclarations }
  | { ok: false; errors: string[] } {
  const parsed = contributionDeclarationsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  return { ok: true, value: parsed.data };
}

export function isSafeContributionFilename(filename: string): boolean {
  return filename.length > 0
    && filename.length <= 255
    && filename !== "."
    && filename !== ".."
    && !/[\\/\u0000-\u001f\u007f]/u.test(filename);
}

function extensionForMime(mimeType: string): "pdf" | "docx" | null {
  if (mimeType === CONTRIBUTION_UPLOAD_MIME_TYPES.pdf) return "pdf";
  if (mimeType === CONTRIBUTION_UPLOAD_MIME_TYPES.docx) return "docx";
  return null;
}

/** Keep a storage key deterministic and ASCII-only; the display filename stays NFC in metadata. */
export function contributionStoragePath(organizationId: string, revisionId: string, extension: "pdf" | "docx"): string {
  return `${organizationId}/lesson-template-contributions/${revisionId}/source.${extension}`;
}
