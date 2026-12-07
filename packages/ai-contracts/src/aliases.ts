/**
 * Named AI call roles used throughout generation. Each alias maps to a
 * configured model (`AI_MODEL_FAST_JSON` / `AI_MODEL_PLANNER` /
 * `AI_MODEL_WRITER` / `AI_MODEL_VALIDATOR` / `AI_MODEL_SLIDE_DESIGNER`)
 * independent of the underlying provider. `slide_designer` writes whole
 * slide decks as HTML (AI Slide Canvas) and needs a stronger model.
 */
export type TaskAlias = "fast_json" | "planner" | "writer" | "validator" | "slide_designer";
