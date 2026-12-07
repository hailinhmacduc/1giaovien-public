export * from "./lesson-plan-v1.js";
export * from "./lesson-plan-v2.js";
export * from "./lesson-form.js";
export * from "./lesson-rewrite.js";
export * from "./grounded-lesson-draft.js";
export * from "./aliases.js";
export * from "./planner-outline.js";
export * from "./outcome-suggestions.js";
export * from "./slide-lesson-brief.js";
// AI Slide Canvas: model tự thiết kế HTML từng slide + model ảnh vẽ tranh minh hoạ.
export * from "./ai-slide-deck.js";
export * from "./image-gateway.js";
// Bóc đề kiểm tra tải lên thành câu hỏi có cấu trúc cho ngân hàng câu hỏi.
export * from "./exam-extraction.js";
export * from "./gateway.js";
export * from "./homeroom.js";
export * from "./worksheets.js";
export * from "./preschool.js";
export * from "./preschool-illustrations.js";
export {
  TEMPLATE_METADATA_JSON_SCHEMA,
  templateMetadataSuggestionSchema,
} from "./lesson-template-library.js";
export type {
  TemplateMetadataSuggestion,
} from "./lesson-template-library.js";
export {
  GROUNDED_SGK_WRITER_GUIDE,
  KHBD_5512_WRITER_GUIDE,
  KHBD_WRITER_GUIDE_GENERIC,
  KHBD_WRITER_GUIDE_LOWER_SECONDARY,
  KHBD_WRITER_GUIDE_PRIMARY,
  KHBD_WRITER_GUIDE_UPPER_SECONDARY,
  resolveWriterGuide,
} from "./authoring-guide.js";
export { SLIDE_PIPELINE_GUIDE_BY_TASK } from "./slide-pipeline-guides.js";
export { createFakeGateway } from "./adapters/fake.js";
export {
  createOpenAICompatibleGateway,
  InvalidModelOutputError,
  type OpenAILike,
  type OpenAICompatibleGateway,
  type OpenAICompatibleOptions,
  type GenerationUsage,
} from "./adapters/openai-compatible.js";
