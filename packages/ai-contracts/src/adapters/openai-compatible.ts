import OpenAI from "openai";
import type { AIGateway } from "../gateway.js";
import type { TaskAlias } from "../aliases.js";
import {
  GROUNDED_SGK_WRITER_GUIDE,
  resolveWriterGuide,
  KHBD_5512_WRITER_GUIDE,
} from "../authoring-guide.js";
import { SLIDE_PIPELINE_GUIDE_BY_TASK } from "../slide-pipeline-guides.js";

type ChatMessageContent = string | Array<
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
>;

/** An immutable source image supplied to a structured vision validation call. */
export interface SourceImageInput {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  /** Base64 bytes only; callers must never pass a remote URL. */
  base64: string;
}

/**
 * Thrown when the model's response content is not valid JSON (or is missing
 * entirely). The gateway treats this as a recoverable endpoint failure and
 * tries the next configured provider; if every endpoint returns invalid
 * output, the generation orchestrator uses its bounded writer repair path.
 */
export class InvalidModelOutputError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "InvalidModelOutputError";
  }
}

/** One streamed `chat.completions` chunk (the slice this adapter reads). */
export interface ChatCompletionChunkLike {
  choices: Array<{
    delta?: { content?: string | null };
    /** Provider finish reason, usually present on the terminal content chunk. */
    finish_reason?: string | null;
  }>;
  // Present only on the terminal chunk when `stream_options.include_usage` is
  // honored by the gateway; null/absent otherwise.
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
}

/**
 * The minimal slice of the `openai` SDK client this adapter depends on.
 * Narrowed so tests can inject a fake client (no network, no real SDK
 * instantiation) without implementing the full `OpenAI` class surface.
 *
 * We call in STREAMING mode on purpose: the model can take 70-130s to write a
 * full lesson plan, and the 9router gateway is fronted by Cloudflare, whose
 * ~100s origin-response timeout returns a `524` for a single non-streamed
 * response — surfacing (via `normalizeErrorCode`) as a generic
 * "Đã có lỗi xảy ra" at the "Viết giáo án" step. Streaming keeps bytes flowing
 * from the first token (~1-2s), so the connection never idles into the 524; we
 * accumulate the deltas and parse the joined content as one JSON object.
 */
export interface OpenAILike {
  chat: {
    completions: {
      create(params: {
        model: string;
        messages: Array<{ role: "system" | "user"; content: ChatMessageContent }>;
        response_format: { type: "json_object" };
        temperature: number;
        max_tokens: number;
        stream: true;
        stream_options: { include_usage: true };
      }): Promise<AsyncIterable<ChatCompletionChunkLike>>;
    };
  };
}

export interface OpenAICompatibleOptions {
  /** Injected single client for tests. Shorthand for `clients: [client]`. */
  client?: OpenAILike;
  /**
   * Injected ordered client list for tests (defines the failover order).
   * Takes precedence over `client`. In production the list is built from
   * `AI_BASE_URL`(+`AI_API_KEY`) followed by `AI_BASE_URL_2..`/`AI_API_KEY_2..`.
   */
  clients?: OpenAILike[];
  /** Optional per-client model overrides for deterministic failover tests. */
  clientModels?: Array<string | undefined>;
}

/** One OpenAI-compatible endpoint the gateway may call, in failover order. */
export interface AIEndpoint {
  baseURL: string;
  apiKey: string;
  /** Stable non-sensitive identity for usage telemetry. */
  providerLabel: AIProviderLabel;
  /** Optional endpoint-specific model (used by the official DeepSeek endpoint). */
  model?: string;
}

export type AIProviderLabel = "9router" | "deepseek" | `fallback-${number}`;

/** Per-call usage/timing captured for `ai_usage_events`-style logging by callers. */
export interface GenerationUsage {
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  finishReason: string | null;
  /** Actual endpoint that completed the call; never a URL or credential. */
  providerLabel: AIProviderLabel;
  /** Model value actually sent to that endpoint. */
  resolvedModel: string;
}

/** Env var name that holds the model for each `TaskAlias`. */
const MODEL_ENV_VAR: Record<TaskAlias, string> = {
  fast_json: "AI_MODEL_FAST_JSON",
  planner: "AI_MODEL_PLANNER",
  writer: "AI_MODEL_WRITER",
  validator: "AI_MODEL_VALIDATOR",
  slide_designer: "AI_MODEL_SLIDE_DESIGNER",
};

/** Low temperature: structured JSON generation should be near-deterministic. */
const TEMPERATURE = 0.2;

/**
 * Generous cap so a full LessonPlanV1 isn't truncated mid-JSON. A detailed plan
 * (many outcomes + "more worked examples") streams ~12k completion tokens; at
 * the old 8000 cap the model hit `finish_reason:"length"` and the JSON was cut
 * off mid-string, so `JSON.parse` threw and the whole run failed with a generic
 * error. 16000 gives real headroom above the observed size.
 */
const MAX_TOKENS = 16000;

/**
 * Per-alias overrides. `slide_designer` writes a whole deck of HTML/CSS in
 * one answer (a 12-slide deck measured ~7.4k completion tokens on Gemini,
 * ~4.7k of them reasoning), so it gets double the cap, and a warmer
 * temperature because layout variety is the point of that call.
 */
const ALIAS_PARAMS: Partial<Record<TaskAlias, { temperature: number; maxTokens: number }>> = {
  slide_designer: { temperature: 0.6, maxTokens: 32000 },
};

/**
 * Some OpenAI-compatible gateways (and the models behind them) wrap JSON in
 * ```json fences or add a sentence of prose despite json_object mode. Extract
 * the JSON object defensively before parsing.
 */
export function extractJsonObject(raw: string): string {
  let s = raw.trim();
  const fenced = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) s = fenced[1].trim();
  if (s.charAt(0) !== "{") {
    const first = s.indexOf("{");
    const last = s.lastIndexOf("}");
    if (first !== -1 && last !== -1 && last > first) {
      s = s.slice(first, last + 1);
    }
  }
  return s;
}

/** JSON's only legal escape characters after a backslash. */
const VALID_JSON_ESCAPES = new Set(['"', "\\", "/", "b", "f", "n", "r", "t", "u"]);

/**
 * Escape stray backslashes the model emitted inside string values. Vietnamese
 * math lessons routinely contain LaTeX-ish notation (`\sqrt`, `\frac`, `\(`),
 * where a lone backslash is NOT a valid JSON escape, so `JSON.parse` throws
 * "Bad escaped character" and the whole generation fails intermittently.
 *
 * We scan once and double only the *invalid* backslashes: a backslash followed
 * by a legal escape char (including a valid `\\` pair) is left untouched, so
 * already-correct escapes are never corrupted; every other backslash becomes
 * `\\` (a literal backslash in the parsed string). Structural JSON never
 * contains backslashes, so scanning the whole payload is safe in practice.
 */
export function repairJsonEscapes(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = input[i + 1];
    if (next !== undefined && VALID_JSON_ESCAPES.has(next)) {
      out += ch + next; // valid escape (incl. a real `\\` pair): keep both
      i++;
    } else {
      out += "\\\\"; // lone/invalid backslash: escape it
    }
  }
  return out;
}

function resolveModel(alias: TaskAlias, override?: string): string {
  if (override) return override;
  const envVar = MODEL_ENV_VAR[alias];
  const model = process.env[envVar];
  if (!model) {
    throw new Error(
      `Missing required env var "${envVar}" for AI_PROVIDER=openai-compatible (alias "${alias}").`
    );
  }
  return model;
}

/** Canonical provider endpoints. Keep these exact to prevent key/provider mixups. */
export const PRIMARY_AI_BASE_URL = "https://router.example.test/v1";
export const OFFICIAL_DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";

export const AI_ROUTING_ORDER_ENV = "AI_ROUTING_ORDER";
const DEFAULT_ROUTING_ORDER = "9router-primary" as const;

/** Highest optional fallback index scanned after the two managed providers. */
const MAX_FALLBACK = 6;

/**
 * The ordered list of OpenAI-compatible endpoints to try:
 * `AI_BASE_URL`/`AI_API_KEY` is the 9router endpoint and
 * `AI_BASE_URL_2`/`AI_API_KEY_2` is the official DeepSeek endpoint. The
 * `AI_ROUTING_ORDER` flag selects which managed endpoint is attempted first;
 * production uses `9router-primary`, while `deepseek-primary` remains an
 * explicit incident override. Any optional endpoints 3–6 are attempted after
 * both managed providers and must have their own numbered key. A call fails
 * over to the next endpoint on provider/transport or invalid structured-output
 * failures; the orchestrator still owns the bounded writer repair path.
 */
export function resolveEndpoints(env: NodeJS.ProcessEnv = process.env): AIEndpoint[] {
  const routingOrder = env[AI_ROUTING_ORDER_ENV] ?? DEFAULT_ROUTING_ORDER;
  if (routingOrder !== "9router-primary" && routingOrder !== "deepseek-primary") {
    throw new Error(
      `AI_ROUTING_ORDER must be "deepseek-primary" or "9router-primary"; received ${routingOrder}.`
    );
  }

  const routerKey = env.AI_API_KEY ?? "";
  const routerURL = env.AI_BASE_URL ?? PRIMARY_AI_BASE_URL;
  assertRoutingEndpoint(routerURL, PRIMARY_AI_BASE_URL, "AI_BASE_URL (9router)");
  const routerEndpoint: AIEndpoint = {
    baseURL: routerURL,
    apiKey: routerKey,
    providerLabel: "9router",
  };

  const deepSeekURL = env.AI_BASE_URL_2;
  const deepSeekKey = env.AI_API_KEY_2;
  if (deepSeekURL && !deepSeekKey) {
    throw new Error('Missing required env var "AI_API_KEY_2" for the official DeepSeek endpoint.');
  }
  if (routingOrder === "deepseek-primary" && !deepSeekKey) {
    throw new Error('Missing required env var "AI_API_KEY_2" for the DeepSeek primary endpoint.');
  }

  const endpoints: AIEndpoint[] = [routerEndpoint];
  if (deepSeekKey) {
    const resolvedDeepSeekURL = deepSeekURL ?? OFFICIAL_DEEPSEEK_BASE_URL;
    assertRoutingEndpoint(resolvedDeepSeekURL, OFFICIAL_DEEPSEEK_BASE_URL, "AI_BASE_URL_2 (official DeepSeek)");
    const deepSeekEndpoint: AIEndpoint = {
      baseURL: resolvedDeepSeekURL,
      apiKey: deepSeekKey,
      model: env.AI_MODEL_DEEPSEEK ?? "deepseek-v4-flash",
      providerLabel: "deepseek",
    };
    if (routingOrder === "deepseek-primary") {
      endpoints.unshift(deepSeekEndpoint);
    } else {
      endpoints.push(deepSeekEndpoint);
    }
  }

  const fallbackKey = deepSeekKey;
  for (let i = 3; i <= MAX_FALLBACK; i++) {
    const baseURL = env[`AI_BASE_URL_${i}`];
    if (!baseURL) continue;
    if (!fallbackKey) {
      throw new Error('AI_API_KEY_2 is required before configuring additional AI fallbacks.');
    }
    const apiKey = env[`AI_API_KEY_${i}`];
    if (!apiKey) {
      throw new Error(`Missing required env var "AI_API_KEY_${i}" for AI fallback endpoint ${i}.`);
    }
    endpoints.push({ baseURL, apiKey, providerLabel: `fallback-${i - 2}` });
  }
  return endpoints;
}

function assertRoutingEndpoint(baseURL: string, expected: string, label: string): void {
  let actual: string;
  try {
    const url = new URL(baseURL);
    actual = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    throw new Error(`${label} must be ${expected}; received an invalid URL.`);
  }
  const normalizedExpected = expected.replace(/\/+$/, "");
  if (actual !== normalizedExpected) {
    throw new Error(`${label} must be ${expected}; received ${baseURL}.`);
  }
}

/** Short, log-safe description of a provider error (no secrets, no body dump). */
function describeError(err: unknown): string {
  const status = (err as { status?: unknown })?.status;
  const name = err instanceof Error ? err.name : "Error";
  const msg = err instanceof Error ? err.message : String(err);
  return `${name}${typeof status === "number" ? ` ${status}` : ""}: ${msg}`.slice(0, 200);
}

function buildMessages(
  alias: TaskAlias,
  input: unknown,
  schema: object
): Array<{ role: "system" | "user"; content: string }> {
  let system =
    "You are an AI generation engine. Respond ONLY with a single JSON object " +
    "matching the requested schema — no prose, no markdown fences, no " +
    "explanation. If the schema is empty, respond with the JSON object that " +
    "best represents the requested output.\n\n" +
    `Schema (JSON Schema, informational): ${JSON.stringify(schema)}`;
  // The `writer` alias generates the full lesson plan — prepend the Vietnamese
  // Công văn 5512 (KHBD) authoring guide so it produces the required
  // objective groups and 4-step "Tổ chức thực hiện" activity structure.
  // planner/validator/fast_json keep the generic prompt above.
  if (alias === "writer") {
    // The guide is chosen by the lesson's education level. It used to be the
    // single hard-coded THPT guide for every level, so a lớp 1 plan was written
    // under an explicit "không phải THCS/Tiểu học" instruction; primary also
    // follows Công văn 2345, not 5512.
    system = resolveWriterGuide(writerEducationLevel(input)) + "\n\n" + system;
    if (isGroundedWriterInput(input)) {
      // The general KHBD guide is shared with freeform mode and intentionally
      // allows reasonable inference when no source is supplied. Grounded
      // lessons must receive a later, higher-priority contract that forbids
      // that inference and makes the server-issued capability lists final.
      system += "\n\n" + GROUNDED_SGK_WRITER_GUIDE;
    }
  }
  // AI Slide Canvas tasks (`slide_designer` alias) carry a `task` marker in
  // their input. Look up and prepend that task's guide so the model gets the
  // right extra instructions without special-case `if` branches.
  const taskName = typeof input === "object" && input !== null ? (input as { task?: unknown }).task : undefined;
  const guide = typeof taskName === "string" ? SLIDE_PIPELINE_GUIDE_BY_TASK[taskName] : undefined;
  if (guide) system = guide + "\n\n" + system;
  const user = `Input:\n${JSON.stringify(input, null, 2)}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function isGroundedWriterInput(input: unknown): boolean {
  if (typeof input !== "object" || input === null) return false;
  return "textbookEvidence" in input && "groundingRefPolicy" in input;
}

/**
 * Reads `lesson.educationLevel` off the writer context pack. Both the grounded
 * pack (built inline in `generate-lesson.ts`) and the freeform pack
 * (`buildFreeformContextPack`) carry it under `lesson`. Anything unexpected
 * returns `undefined`, which `resolveWriterGuide` maps to the neutral guide
 * rather than to the THPT one.
 */
function writerEducationLevel(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const lesson = (input as { lesson?: unknown }).lesson;
  if (typeof lesson !== "object" || lesson === null) return undefined;
  const level = (lesson as { educationLevel?: unknown }).educationLevel;
  return typeof level === "string" ? level : undefined;
}

/**
 * `AIGateway` plus the most recently captured usage/latency, so callers that
 * need to log `ai_usage_events` can read it right after awaiting a call.
 * `generateStructured`'s return type is fixed by `AIGateway` (just the parsed
 * value), so this is the mechanism for surfacing usage without changing that
 * signature. Only meaningful for the single in-flight/most-recent call —
 * callers must read it before making the next call on the same gateway.
 */
export interface OpenAICompatibleGateway extends AIGateway {
  lastUsage: GenerationUsage | null;
  /**
   * Structured vision call for source-bound validation. Images are sent inline
   * so the provider sees exactly the bytes whose hash is stored in our DB.
   */
  generateVisionStructured<T>(
    alias: TaskAlias,
    input: unknown,
    schema: object,
    images: SourceImageInput[],
  ): Promise<T>;
}

/**
 * Live `AIGateway` implementation that talks to an OpenAI-compatible
 * `/chat/completions` endpoint (official DeepSeek or the configured 9router
 * fallback). Never constructed by default — only when
 * `AI_PROVIDER=openai-compatible`.
 */
export function createOpenAICompatibleGateway(
  opts: OpenAICompatibleOptions = {}
): OpenAICompatibleGateway {
  type EndpointClient = {
    client: OpenAILike;
    model?: string;
    providerLabel: AIProviderLabel;
  };
  // The ordered failover list of clients: an injected list/single client for
  // tests, otherwise one real `OpenAI` client per configured endpoint.
  const configuredClients: EndpointClient[] = opts.clients
    ? opts.clients.map((client, index) => ({
        client,
        model: opts.clientModels?.[index],
        providerLabel: injectedProviderLabel(index),
      }))
    : opts.client
      ? [{ client: opts.client, model: opts.clientModels?.[0], providerLabel: "9router" }]
      : resolveEndpoints().map((ep) => ({
          model: ep.model,
          providerLabel: ep.providerLabel,
          client: new OpenAI({
            baseURL: ep.baseURL,
            apiKey: ep.apiKey,
            // Streaming avoids Cloudflare's ~100s single-response 524, but a
            // stream that stalls mid-generation must still fail eventually
            // rather than hang the worker. maxRetries=1 keeps a single
            // transient hiccup recoverable without a multi-minute retry storm.
            timeout: 300_000,
            maxRetries: 1,
          }) as unknown as OpenAILike,
        }));

  const gateway: OpenAICompatibleGateway = {
    lastUsage: null,
    async generateStructured<T>(alias: TaskAlias, input: unknown, schema: object): Promise<T> {
      gateway.lastUsage = null;
      const messages = buildMessages(alias, input, schema);
      if (configuredClients.length === 0) {
        throw new Error(
          "No AI endpoint configured for AI_PROVIDER=openai-compatible: set AI_BASE_URL (and optionally AI_BASE_URL_2.. for failover)."
        );
      }

      let lastErr: unknown;
      for (let i = 0; i < configuredClients.length; i++) {
        const model = resolveModel(alias, configuredClients[i]!.model);
        const start = performance.now();
        try {
          const { content, usage, finishReason } = await streamOnce(configuredClients[i]!.client, model, messages, ALIAS_PARAMS[alias]);
          if (content.length === 0) {
            throw new InvalidModelOutputError(
              `openai-compatible provider returned no content for alias "${alias}" (model "${model}").`
            );
          }
          try {
            const result = JSON.parse(repairJsonEscapes(extractJsonObject(content))) as T;
            gateway.lastUsage = {
              latencyMs: performance.now() - start,
              promptTokens: usage?.prompt_tokens ?? null,
              completionTokens: usage?.completion_tokens ?? null,
              totalTokens: usage?.total_tokens ?? null,
              finishReason,
              providerLabel: configuredClients[i]!.providerLabel,
              resolvedModel: model,
            };
            return result;
          } catch (err) {
            throw new InvalidModelOutputError(
              `openai-compatible provider returned invalid JSON for alias "${alias}" (model "${model}", finish_reason="${finishReason ?? "unknown"}").`,
              err
            );
          }
        } catch (err) {
          lastErr = err;
          // A malformed/truncated response is recoverable at the provider
          // boundary. Try the next configured model once before handing the
          // error to the orchestrator's repair/fallback path. This is
          // especially important when 9router is primary and its combo member
          // hits an output cap while the direct DeepSeek fallback is healthy.
          if (err instanceof InvalidModelOutputError) {
            if (i === configuredClients.length - 1) throw err;
            console.warn(
              `[ai] endpoint #${i + 1}/${configuredClients.length} returned invalid output for alias "${alias}" ` +
                `(${describeError(err)}); failing over to endpoint #${i + 2}.`
            );
            continue;
          }
          // Infra error (connection/timeout/5xx): fail over to the next endpoint.
          const isLast = i === configuredClients.length - 1;
          if (isLast) throw err;
          console.warn(
            `[ai] endpoint #${i + 1}/${configuredClients.length} failed for alias "${alias}" ` +
              `(${describeError(err)}); failing over to endpoint #${i + 2}.`
          );
        }
      }
      // Unreachable: the loop always returns or throws. Satisfies the type checker.
      throw lastErr ?? new Error("AI generation failed with no endpoints attempted.");
    },
    async generateVisionStructured<T>(
      alias: TaskAlias,
      input: unknown,
      schema: object,
      images: SourceImageInput[],
    ): Promise<T> {
      gateway.lastUsage = null;
      if (images.length === 0) throw new Error("vision_source_image_required");
      const messages = buildVisionMessages(alias, input, schema, images);
      if (configuredClients.length === 0) {
        throw new Error(
          "No AI endpoint configured for AI_PROVIDER=openai-compatible: set AI_BASE_URL (and optionally AI_BASE_URL_2.. for failover)."
        );
      }

      let lastErr: unknown;
      for (let i = 0; i < configuredClients.length; i++) {
        const model = resolveModel(alias, configuredClients[i]!.model);
        const start = performance.now();
        try {
          const { content, usage, finishReason } = await streamOnce(configuredClients[i]!.client, model, messages, ALIAS_PARAMS[alias]);
          if (content.length === 0) {
            throw new InvalidModelOutputError(
              `openai-compatible provider returned no content for vision alias "${alias}" (model "${model}").`
            );
          }
          try {
            const result = JSON.parse(repairJsonEscapes(extractJsonObject(content))) as T;
            gateway.lastUsage = {
              latencyMs: performance.now() - start,
              promptTokens: usage?.prompt_tokens ?? null,
              completionTokens: usage?.completion_tokens ?? null,
              totalTokens: usage?.total_tokens ?? null,
              finishReason,
              providerLabel: configuredClients[i]!.providerLabel,
              resolvedModel: model,
            };
            return result;
          } catch (err) {
            throw new InvalidModelOutputError(
              `openai-compatible provider returned invalid JSON for vision alias "${alias}" (model "${model}", finish_reason="${finishReason ?? "unknown"}").`,
              err,
            );
          }
        } catch (err) {
          lastErr = err;
          if (err instanceof InvalidModelOutputError) {
            if (i === configuredClients.length - 1) throw err;
            console.warn(
              `[ai] endpoint #${i + 1}/${configuredClients.length} returned invalid vision output for alias "${alias}" ` +
                `(${describeError(err)}); failing over to endpoint #${i + 2}.`
            );
            continue;
          }
          if (i === configuredClients.length - 1) throw err;
          console.warn(
            `[ai] endpoint #${i + 1}/${configuredClients.length} failed for vision alias "${alias}" ` +
              `(${describeError(err)}); failing over to endpoint #${i + 2}.`
          );
        }
      }
      throw lastErr ?? new Error("AI vision validation failed with no endpoints attempted.");
    },
  };

  return gateway;
}

function injectedProviderLabel(index: number): AIProviderLabel {
  if (index === 0) return "9router";
  if (index === 1) return "deepseek";
  return `fallback-${index - 1}`;
}

/**
 * One streaming attempt against a single client: opens the stream, joins the
 * content deltas into the full payload, and keeps the terminal usage chunk.
 */
async function streamOnce(
  client: OpenAILike,
  model: string,
  messages: Array<{ role: "system" | "user"; content: ChatMessageContent }>,
  params: { temperature: number; maxTokens: number } = { temperature: TEMPERATURE, maxTokens: MAX_TOKENS },
): Promise<{
  content: string;
  usage: ChatCompletionChunkLike["usage"];
  finishReason: string | null;
}> {
  // STREAMING (see OpenAILike doc): a full lesson plan takes long enough that a
  // single non-streamed response trips Cloudflare's ~100s 524 in front of
  // 9router. Streaming keeps bytes flowing so the connection never idles out.
  const stream = await client.chat.completions.create({
    model,
    messages,
    response_format: { type: "json_object" },
    temperature: params.temperature,
    max_tokens: params.maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  });

  let content = "";
  let usage: ChatCompletionChunkLike["usage"] = null;
  let finishReason: string | null = null;
  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content;
    if (typeof delta === "string") content += delta;
    const reason = chunk.choices?.[0]?.finish_reason;
    if (typeof reason === "string") finishReason = reason;
    // The usage-bearing terminal chunk carries no choices; keep the last seen.
    if (chunk.usage) usage = chunk.usage;
  }
  return { content, usage, finishReason };
}

function buildVisionMessages(
  alias: TaskAlias,
  input: unknown,
  schema: object,
  images: SourceImageInput[],
): Array<{ role: "system" | "user"; content: ChatMessageContent }> {
  const system =
    "You are a source-verification engine for licensed Vietnamese textbooks. " +
    "Read only the supplied image bytes. Do not infer missing symbols, numbers, labels, or diagrams. " +
    "Return one JSON object matching the requested schema. If any visual detail is ambiguous, mark it unresolved.\n\n" +
    `Schema (JSON Schema, informational): ${JSON.stringify(schema)}`;
  const text = `Input:\n${JSON.stringify(input, null, 2)}`;
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: [
        { type: "text", text },
        ...images.map((image) => ({
          type: "image_url" as const,
          image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
        })),
      ],
    },
  ];
}
