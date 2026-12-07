import values from "./resource-limits.json";

export const TEXTBOOK_RESOURCE_LIMITS = Object.freeze(values);
export type TextbookResourceLimits = typeof TEXTBOOK_RESOURCE_LIMITS;

export class TextbookResourceLimitError extends Error {
  constructor(readonly resource: keyof TextbookResourceLimits) {
    super(`textbook_resource_limit_exceeded:${resource}`);
    this.name = "TextbookResourceLimitError";
  }
}
