import { PRIMARY_AI_BASE_URL } from "./adapters/openai-compatible.js";

/**
 * Illustration generation for AI Slide Canvas. Separate from `AIGateway`
 * because image endpoints are not chat completions: one non-streamed POST to
 * `/images/generations` on the same 9router endpoint (`AI_BASE_URL` +
 * `AI_API_KEY`), model from `AI_MODEL_ILLUSTRATION`.
 *
 * Measured against 9router on 2026-09-24: `quality:"low"` answers in
 * ~15–25 s; higher quality runs past Cloudflare's ~100 s limit and comes
 * back as 524, so quality is fixed at "low" and the request is aborted at
 * 95 s. `/images/edits` returned 500, so redraws always regenerate.
 *
 * SECURITY: server/worker only — never import into a client component.
 */
export type IllustrationAspect = "square" | "portrait" | "landscape";
export type IllustrationMimeType = "image/png" | "image/jpeg" | "image/webp";

export interface GeneratedIllustration {
  bytes: Uint8Array;
  mimeType: IllustrationMimeType;
}

export interface ImageGateway {
  generateImage(prompt: string, opts: { aspect: IllustrationAspect }): Promise<GeneratedIllustration>;
}

export class IllustrationError extends Error {
  constructor(message = "illustration_failed", options?: ErrorOptions) {
    super(message, options);
    this.name = "IllustrationError";
  }
}

const SIZE_BY_ASPECT: Record<IllustrationAspect, string> = {
  square: "1024x1024",
  portrait: "1024x1536",
  landscape: "1536x1024",
};

const REQUEST_TIMEOUT_MS = 95_000;

/** 1×1 transparent PNG — deterministic output for `AI_PROVIDER=fake`. */
const FAKE_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

export function detectImageMimeType(bytes: Uint8Array): IllustrationMimeType | null {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/**
 * Returns the configured image gateway, or `null` when the live provider has
 * no illustration model configured — callers then build the deck without
 * pictures instead of failing it.
 */
export function createImageGateway(
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: typeof fetch } = {},
): ImageGateway | null {
  const provider = env.AI_PROVIDER ?? "fake";
  if (provider === "fake") {
    return {
      async generateImage() {
        return { bytes: new Uint8Array(Buffer.from(FAKE_PNG_BASE64, "base64")), mimeType: "image/png" };
      },
    };
  }
  const model = env.AI_MODEL_ILLUSTRATION;
  const apiKey = env.AI_API_KEY;
  if (!model || !apiKey) return null;
  const baseURL = (env.AI_BASE_URL ?? PRIMARY_AI_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async generateImage(prompt, opts) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetchImpl(`${baseURL}/images/generations`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, prompt, size: SIZE_BY_ASPECT[opts.aspect], quality: "low", n: 1 }),
          signal: controller.signal,
        });
      } catch (error) {
        throw new IllustrationError("illustration_failed", { cause: error });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) throw new IllustrationError(`illustration_failed: HTTP ${response.status}`);
      const body = (await response.json().catch(() => null)) as { data?: Array<{ b64_json?: unknown }> } | null;
      const b64 = body?.data?.[0]?.b64_json;
      if (typeof b64 !== "string" || b64.length === 0) throw new IllustrationError("illustration_failed: empty response");
      const bytes = new Uint8Array(Buffer.from(b64, "base64"));
      const mimeType = detectImageMimeType(bytes);
      if (!mimeType) throw new IllustrationError("illustration_failed: unknown image format");
      return { bytes, mimeType };
    },
  };
}
