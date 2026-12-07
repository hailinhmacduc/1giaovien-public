import "server-only";

import {
  enqueueTextbookAiPreparationRuns,
  getTextbookAiPreparationReadiness,
} from "@soanday/db";

import { withTextbookTransaction } from "./postgres.js";

export class TextbookAiPreparationError extends Error {
  constructor(readonly code: "invalid_request") {
    super(code);
  }
}

export async function enqueueAllTextbookAiPreparation(editionIds?: unknown) {
  const parsed = parseEditionIds(editionIds);
  return withTextbookTransaction((client) => enqueueTextbookAiPreparationRuns(client, { editionIds: parsed }));
}

export async function getAllTextbookAiPreparationReadiness(editionIds?: unknown) {
  const parsed = parseEditionIds(editionIds);
  return withTextbookTransaction((client) => getTextbookAiPreparationReadiness(client, { editionIds: parsed }));
}

function parseEditionIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 250
    || value.some((item) => typeof item !== "string" || !isUuid(item))) {
    throw new TextbookAiPreparationError("invalid_request");
  }
  return [...new Set(value)];
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}
