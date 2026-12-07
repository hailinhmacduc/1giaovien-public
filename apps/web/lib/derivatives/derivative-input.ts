import { createHash } from "node:crypto";
import { z } from "zod";
import {
  quizDerivativeConfigSchema,
  worksheetDerivativeConfigSchema,
  type DerivativeConfig,
} from "@soanday/domain";

const versionIdSchema = z.string().min(1);
/** Slides are made by AI Slide Canvas (/api/ai-slides), so `kind: "slide"` is rejected here. */
export const derivativeRequestSchema = z.discriminatedUnion("kind", [
  z.object({ versionId: versionIdSchema, kind: z.literal("quiz"), config: quizDerivativeConfigSchema.default({}) }).strict(),
  z.object({ versionId: versionIdSchema, kind: z.literal("worksheet"), config: worksheetDerivativeConfigSchema.default({}) }).strict(),
]);

export type DerivativeRequest = z.infer<typeof derivativeRequestSchema>;

export function parseDerivativeRequest(input: unknown): { ok: true; value: DerivativeRequest } | { ok: false; errors: string[] } {
  const result = derivativeRequestSchema.safeParse(input);
  if (!result.success) return { ok: false, errors: result.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  return { ok: true, value: result.data };
}

export function hashDerivativeConfig(config: DerivativeConfig): string {
  return createHash("sha256").update(stableStringify(config)).digest("hex");
}

export type DerivativeSourceRow = { id: string; organization_id: string; status: string };
export type DerivativeSourceClassification =
  | { ok: true }
  | { ok: false; status: 400 | 403; error: "source_not_found" | "source_not_ready" | "source_forbidden" };

export function classifyDerivativeSources(
  requestedIds: string[],
  rows: DerivativeSourceRow[],
  organizationId: string,
): DerivativeSourceClassification {
  if (requestedIds.length === 0) return { ok: true };
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (requestedIds.some((id) => !byId.has(id))) return { ok: false, status: 400, error: "source_not_found" };
  if (requestedIds.some((id) => byId.get(id)?.organization_id !== organizationId)) return { ok: false, status: 403, error: "source_forbidden" };
  if (requestedIds.some((id) => byId.get(id)?.status !== "ready")) return { ok: false, status: 400, error: "source_not_ready" };
  return { ok: true };
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
