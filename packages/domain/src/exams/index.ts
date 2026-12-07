/**
 * Đề kiểm tra theo ma trận.
 *
 * `ParseResult` cố tình KHÔNG re-export từ đây: `worksheets/contracts.ts` đã
 * export một kiểu cùng tên, và hai `export *` cùng tên sẽ làm TypeScript báo
 * TS2308 rồi loại luôn tên đó khỏi `@soanday/domain`. Nơi nào cần thì import
 * thẳng từ `./exams/question.js`.
 */

export {
  cognitiveLevelsFor,
  legalBasisFor,
  requiresBlueprint,
  durationPolicyFor,
  type EducationLevelCode,
  type PrimaryCognitiveLevel,
  type SecondaryCognitiveLevel,
  type CognitiveLevel,
  type AssessmentType,
  type DurationPolicy,
} from "./assessment-policy.js";

export {
  parseExamQuestion,
  comparableText,
  examQuestionSchema,
  examQuestionProvenanceSchema,
  type ExamQuestionV1,
  type ExamQuestionFormat,
  type ExamQuestionProvenance,
} from "./question.js";

export {
  parseExamBlueprint,
  blueprintSummary,
  examBlueprintSchema,
  type ExamBlueprintV1,
  type ExamBlueprintCell,
  type ExamBlueprintTopic,
  type BlueprintSummary,
} from "./blueprint.js";

export {
  suggestBlueprint,
  type SuggestBlueprintInput,
} from "./suggest-blueprint.js";

export {
  authoringSpecForTopic,
  defaultAuthoringSpec,
  normalizeAuthoredExtraction,
  rescaleGradingSteps,
  type AuthoringCell,
} from "./authoring.js";

export {
  assembleFromBank,
  shuffleDeterministically,
  type AssembleOptions,
  type AssembleResult,
  type CellSelection,
  type CellShortage,
} from "./assemble.js";

export {
  buildVariants,
  type BuildVariantsOptions,
  type ExamVariant,
} from "./variants.js";

export {
  toBankQuestions,
  type BankIntakeContext,
  type BankIntakeResult,
  type BankQuestionCandidate,
  type RejectedExtraction,
} from "./from-extraction.js";

export {
  buildExam,
  answerTextFor,
  CHOICE_LABELS,
  type BuildExamInput,
  type ExamV1,
  type ExamVariantOutput,
  type ExamSection,
  type ExamItem,
  type AnswerKeyEntry,
  type SpecificationRow,
} from "./exam.js";
