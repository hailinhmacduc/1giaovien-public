import { AI_SLIDE_DESIGN_GUIDE, AI_SLIDE_REDESIGN_GUIDE, AI_SLIDE_TASKS } from "./ai-slide-deck.js";

/**
 * System guide prepended per `task` marker, keyed by the same string the
 * gateway input carries in its `task` field. This is the ONE mechanism
 * `buildMessages` (openai-compatible adapter) uses to decide which extra
 * system instructions to prepend. Only AI Slide Canvas uses it today; the
 * old template slide pipeline's tasks were removed on 2026-09-25.
 */
export const SLIDE_PIPELINE_GUIDE_BY_TASK: Record<string, string> = {
  [AI_SLIDE_TASKS.design]: AI_SLIDE_DESIGN_GUIDE,
  [AI_SLIDE_TASKS.redesign]: AI_SLIDE_REDESIGN_GUIDE,
};
