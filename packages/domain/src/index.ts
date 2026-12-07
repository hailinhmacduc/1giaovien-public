export { APP_NAME } from "./app-meta.js";
export * from "./quality/types.js";
export { runDeterministicQuality, runDeterministicQualityV2 } from "./quality/rules.js";
export { filterTeachableEvidence, isNonTeachingEvidenceText } from "./textbooks/evidence-quality.js";
export {
  containsInternalJargon,
  humanizeTeacherLine,
  humanizeTeacherLines,
  sanitizeLessonPlanV2ForTeacher,
} from "./quality/teacher-text.js";
export { parseCreateLessonInput, educationLevelForGrade, parseSampleFormInputConfig } from "./lesson-plan/create-input.js";
export type { SampleFormInputConfig } from "./lesson-plan/create-input.js";
export type { AnyLessonPlan } from "./lesson-plan/normalize.js";
export type {
  CreateLessonInput,
  EducationLevelCode,
  ParseCreateLessonInputResult,
} from "./lesson-plan/create-input.js";
export { normalizeLessonPlan } from "./lesson-plan/normalize.js";
export {
  TEMPLATE_EDUCATION_LEVELS,
  TEMPLATE_SOURCE_TYPES,
  TEMPLATE_STATUSES,
  TEMPLATE_VISIBILITIES,
  TEMPLATE_TABS,
  TEMPLATE_SORTS,
  LessonTemplateQueryError,
  isAllowedTemplateTransition,
  normalizeLessonTemplateQuery,
} from "./lesson-templates/contracts.js";
export type {
  LessonTemplateEducationLevel,
  LessonTemplateSource,
  LessonTemplateStatus,
  LessonTemplateVisibility,
  LessonTemplateTab,
  LessonTemplateSort,
  LessonTemplateQuery,
  LessonTemplateQueryInput,
  LessonTemplateContributor,
  LessonTemplateListItem,
  LessonTemplatePreview,
  LessonTemplateProvenance,
  LessonTemplateUseResult,
} from "./lesson-templates/contracts.js";
export {
  lessonOutcomeSelectionSchema,
  parseLessonOutcomeSelections,
} from "./lesson-plan/outcome-selection.js";
export type {
  LessonOutcomeSelection,
  OutcomeSource,
} from "./lesson-plan/outcome-selection.js";
export {
  suggestGroundedOutcomes,
  OutcomeSuggestionServiceError,
} from "./lesson-plan/suggest-grounded-outcomes.js";
export type {
  GroundingPackRetriever,
  OutcomeSuggestionServiceErrorCode,
  SuggestGroundedOutcomesArgs,
} from "./lesson-plan/suggest-grounded-outcomes.js";
export { QUEUE, createRedisConnection } from "./queue.js";
export {
  AI_SLIDE_DECK_MAX_SLIDES,
  AI_SLIDE_DECK_SCHEMA_VERSION,
  aiSlideDeckDocumentV1Schema,
  parseAiSlideDeckDocumentV1,
} from "./ai-slide-deck.js";
export type { AiSlideCanvasJobPayload, AiSlideDeckDocumentV1, AiSlideDeckImage, AiSlideDeckSlide } from "./ai-slide-deck.js";
export { buildPreschoolDailyDigest } from "./preschool/zalo-digest.js";
export type { PreschoolDailyDigestInput, PreschoolDigestItem } from "./preschool/zalo-digest.js";
export {
  PRESCHOOL_PHOTO_BUCKET,
  downloadPexelsJpeg,
  getPexelsPhoto,
  pexelsPhotoPath,
  searchPexelsPhotos,
  toPexelsPhotoRef,
} from "./preschool/pexels.js";
export type { PexelsPhoto, PexelsPhotoRefShape } from "./preschool/pexels.js";
export type { PreschoolGenerateJobPayload, QueueName } from "./queue.js";
export {
  LESSON_REWRITE_MAX_PAYLOAD_BYTES,
  LessonRewriteJobContractError,
  parseLessonRewriteJob,
} from "./lesson-rewrite.js";
export type { LessonRewriteJobV1 } from "./lesson-rewrite.js";
export {
  INTERACTIVE_AI_MAX_PAYLOAD_BYTES,
  InteractiveAiJobContractError,
  isInteractiveAiSerializedValueWithinLimit,
  parseAuthoringInteractiveAiJob,
  parseFastInteractiveAiJob,
} from "./interactive-ai.js";
export type {
  AuthoringInteractiveAiJob,
  FastInteractiveAiJob,
  HomeroomAiTask,
  InteractiveAiJob,
  WorksheetPlanJob,
  WorksheetRewriteJob,
  LessonFormAnalyzeJob,
  LessonFormAssistJob,
} from "./interactive-ai.js";
export { normalizeTextbookManifest, parseTextbookImportBatch, parseTextbookManifest } from "./textbooks/manifest.js";
export { TEXTBOOK_RESOURCE_LIMITS, TextbookResourceLimitError } from "./textbooks/resource-limits.js";
export type { TextbookResourceLimits } from "./textbooks/resource-limits.js";
export {
  parseChunkTextbookJob,
  parseIngestTextbookJob,
  parsePrepareTextbookAiJob,
  parseTextbookLessonScopeReviewSubmission,
  TEXTBOOK_AI_PREPARATION_VERSION,
  TEXTBOOK_AI_PREPARATION_COMPATIBLE_VERSIONS,
  TextbookJobContractError,
  TextbookLessonScopeReviewContractError,
} from "./textbooks/contracts.js";
export {
  deterministicTextbookChunkId,
  hashTextbookSource,
  hashTextbookStructure,
  stableStringify,
} from "./textbooks/integrity.js";
export type {
  CanonicalTextbookSource,
  CanonicalTextbookUnit,
} from "./textbooks/integrity.js";
export type {
  CertifyTextbookLessonJob,
  ChunkTextbookJob,
  IngestTextbookJob,
  PrepareTextbookAiJob,
  ReserveTextbookImportInput,
  TextbookLessonScopeReviewSubmission,
  TextbookImportBatchRowV1,
  TextbookImportManifestV1,
  TextbookJobContractErrorCode,
  TextbookRightsStatus,
} from "./textbooks/contracts.js";
export {
  isTrustedSystemTextChunk,
  parseCertifyTextbookLessonJob,
  SYSTEM_CERTIFICATION_VERSION,
  SYSTEM_EVIDENCE_CAPABILITIES,
} from "./textbooks/system-certification.js";
export type {
  SystemEvidenceCapability,
  SystemSourceKind,
} from "./textbooks/system-certification.js";
export {
  SYSTEM_GROUNDING_MODE_ENV,
  SYSTEM_GROUNDING_CANARY_ORG_IDS_ENV,
  resolveSystemGroundingRuntimePolicy,
} from "./textbooks/system-grounding-runtime-policy.js";
export {
  analyzeGroundedClaimEvidence,
  GROUNDED_FORMULA_EVIDENCE_KINDS,
  GROUNDED_VISUAL_EVIDENCE_KINDS,
  GroundingContractError,
  hydrateGroundedCitations,
  parseGroundingPackV1,
  parseTextbookScopeV1,
  normalizeTextbookLessonTitle,
  textbookLessonTitlesMatch,
  toModelGroundingCatalog,
  validateGroundedRefs,
} from "./textbooks/grounding.js";
export type {
  GroundedClaimEvidenceAnalysis,
  GroundedCitationRef,
  GroundingContractErrorCode,
  GroundingEvidence,
  GroundingEvidenceKind,
  GroundingPackV1,
  HydratedGroundedCitation,
  ModelGroundingCatalog,
  TextbookScopeV1,
} from "./textbooks/grounding.js";
export {
  TextbookAssetReviewContractError,
  parseTextbookPageAssetReviewSubmission,
  textbookAssetReviewDraftSchema,
  textbookAssetTypeSchema,
  textbookPageAssetReviewSubmissionSchema,
} from "./textbooks/asset-review.js";
export type {
  TextbookAssetReviewDraft,
  TextbookAssetType,
  TextbookPageAssetReviewSubmission,
} from "./textbooks/asset-review.js";
export { toDocumentModel, toDocumentModelV2, toDocumentModelCustom, toDocumentModelForVersion } from "./export/document-model.js";
export type {
  DocumentModel,
  DocHeader,
  DocSection,
  DocBlock,
  DocParagraph,
  DocTable,
  DocTableRow,
  DocSubheading,
  DocList,
  DocGrid,
} from "./export/document-model.js";
export {
  derivativeKindSchema,
  quizDerivativeConfigSchema,
  worksheetDerivativeConfigSchema,
  derivativeDifficultyDistributionSchema,
  quizV1Schema,
  worksheetV1Schema,
  parseQuizV1,
  parseQuizAnswerKey,
  parseWorksheetV1,
  parseWorksheetAnswerKey,
  parseDerivativeConfig,
  MAX_DERIVATIVE_SOURCE_DOCUMENTS,
} from "./derivatives/contracts.js";
export { adaptLessonPlanV2ToV1 } from "./derivatives/lesson-plan-v2-adapter.js";
export { deriveQuiz } from "./derivatives/derive-quiz.js";
export { deriveWorksheet } from "./derivatives/derive-worksheet.js";
export type { DerivativeSourceContext } from "./derivatives/source-context.js";
export {
  derivativeAttemptStoragePath,
  derivativeStorageExtension,
  isSafeDerivativeStoragePath,
} from "./derivatives/storage-path.js";
export type { DerivativeStorageKind } from "./derivatives/storage-path.js";
export type {
  DerivativeKind,
  DerivativeConfig,
  QuizDerivativeConfig,
  WorksheetDerivativeConfig,
  DerivativeDifficultyDistribution,
  QuizV1,
  QuizAnswerKey,
  WorksheetV1,
  WorksheetAnswerKey,
} from "./derivatives/contracts.js";

// Sổ chủ nhiệm (homeroom) pure business logic.
export * from "./homeroom/index.js";

// Phiếu học tập structured-document vertical slice. Legacy WorksheetV1 stays
// exported from the derivative contracts above for backwards compatibility.
export * from "./worksheets/index.js";

// Thời khoá biểu — pure recurrence + override rules.
export * from "./timetable/index.js";

// Việc cần làm của giáo viên — nhóm theo hạn, xếp hạng dashboard, gắn buổi dạy.
export * from "./todos/index.js";

// Đề kiểm tra theo ma trận — khung mức độ theo thông tư, ngân hàng câu hỏi,
// ma trận đề, bốc câu tất định và sinh mã đề.
export * from "./exams/index.js";

// Công thức toán trong giáo án .docx: OMML của Word → LaTeX lúc đọc lên, và
// LaTeX → cây công thức lúc xuất ra để dựng lại công thức Word thật.
export * from "./lesson-math/omml-to-latex.js";
export * from "./lesson-math/latex-to-math.js";
export * from "./lesson-math/latex-to-omml.js";
export { normalizeMathDelimiters, collectMathSegments, hasUnbalancedMath } from "./lesson-math/normalize.js";
export * from "./lesson-media/image-token.js";

// Chấm chất lượng giáo án theo bộ tiêu chuẩn do từng trường tự cài.
export * from "./lesson-quality/index.js";
