import type { TaskAlias } from "./aliases.js";
import { createFakeGateway } from "./adapters/fake.js";
import { createOpenAICompatibleGateway } from "./adapters/openai-compatible.js";

/**
 * Provider-agnostic interface for structured AI generation. Every call is
 * scoped to a `TaskAlias` (which model/role to use) and asks for output
 * conforming to `schema`.
 *
 * SECURITY: implementations that talk to a real provider (OpenAI, etc.) may
 * only be constructed server-side / in the worker — never imported into a
 * client component.
 */
export interface AIGateway {
  generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T>;
}

/**
 * Builds the `AIGateway` implementation selected by `AI_PROVIDER`. Defaults
 * to the deterministic, network-free `fake` adapter (used in CI and local
 * dev by default). Set `AI_PROVIDER=openai-compatible` to talk to a real
 * OpenAI-compatible endpoint (e.g. the 9router gateway) — see
 * `apps/worker/README.md` for the manual live-smoke-test steps.
 */
export function createGateway(): AIGateway {
  const provider = process.env.AI_PROVIDER ?? "fake";
  switch (provider) {
    case "fake":
      return createFakeGateway();
    case "openai-compatible":
      return createOpenAICompatibleGateway();
    default:
      throw new Error(
        `Unsupported AI_PROVIDER "${provider}". Supported: "fake", "openai-compatible".`
      );
  }
}
