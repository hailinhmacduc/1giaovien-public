import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  createOpenAICompatibleGateway,
  InvalidModelOutputError,
  repairJsonEscapes,
  resolveEndpoints,
  type OpenAILike,
} from "../src/adapters/openai-compatible.js";

/** A fake client whose `create` rejects — simulates an unreachable endpoint. */
function failingClient(error: unknown) {
  const calls: unknown[] = [];
  const client: OpenAILike = {
    chat: {
      completions: {
        create(params) {
          calls.push(params);
          return Promise.reject(error);
        },
      },
    },
  };
  return { client, calls };
}

/**
 * Builds a fake streaming `OpenAILike` client that yields `content` back as two
 * deltas (to exercise accumulation) plus a terminal usage-only chunk, never
 * touching the network.
 */
function fakeClient(content: string, usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number }) {
  const calls: unknown[] = [];
  const client: OpenAILike = {
    chat: {
      completions: {
        create(params) {
          calls.push(params);
          const mid = Math.floor(content.length / 2);
          async function* stream() {
            yield { choices: [{ delta: { content: content.slice(0, mid) } }] };
            yield { choices: [{ delta: { content: content.slice(mid) } }] };
            if (usage) yield { choices: [], usage };
          }
          return Promise.resolve(stream());
        },
      },
    },
  };
  return { client, calls };
}

/** Returns valid JSON once, then rejects every later request. */
function succeedsOnceThenFailsClient(content: string, error: unknown) {
  let attempt = 0;
  const client: OpenAILike = {
    chat: {
      completions: {
        create() {
          attempt += 1;
          if (attempt > 1) return Promise.reject(error);
          return Promise.resolve((async function* () {
            yield { choices: [{ delta: { content } }] };
          })());
        },
      },
    },
  };
  return client;
}

const ORIGINAL_ENV = { ...process.env };

describe("openai-compatible gateway", () => {
  beforeEach(() => {
    process.env.AI_MODEL_FAST_JSON = "fast-json-model";
    process.env.AI_MODEL_PLANNER = "planner-model";
    process.env.AI_MODEL_WRITER = "writer-model";
    process.env.AI_MODEL_VALIDATOR = "validator-model";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns the PARSED object for generateStructured('writer', ...)", async () => {
    const parsedPayload = { metadata: { title: "Phép cộng", grade: 3 }, activities: [] };
    const { client } = fakeClient(JSON.stringify(parsedPayload));
    const gw = createOpenAICompatibleGateway({ client });

    const result = await gw.generateStructured("writer", { title: "Phép cộng" }, {});

    expect(result).toEqual(parsedPayload);
  });

  it("parses model output containing stray LaTeX-style backslashes (e.g. \\sqrt) instead of throwing", async () => {
    // Real 9router writer output for a math lesson embeds `\sqrt`, `\frac`, `\(`
    // etc. — lone backslashes that are NOT valid JSON escapes. Before the escape
    // repair this threw InvalidModelOutputError and failed the whole run.
    const raw = '{"title":"Đường thẳng","note":"Độ dài |u| = \\sqrt{18} = 3\\sqrt{2}, khoảng \\( d \\)"}';
    const { client } = fakeClient(raw);
    const gw = createOpenAICompatibleGateway({ client });

    const result = await gw.generateStructured<{ title: string; note: string }>("writer", {}, {});

    expect(result.title).toBe("Đường thẳng");
    expect(result.note).toContain("\\sqrt{18}");
  });

  it("requests a max_tokens high enough that a full lesson plan is not truncated mid-JSON", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("writer", { title: "x" }, {});

    expect((calls[0] as { max_tokens: number }).max_tokens).toBeGreaterThanOrEqual(16000);
  });

  it("passes the model configured via AI_MODEL_WRITER to chat.completions.create", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("writer", { title: "x" }, {});

    expect(calls).toHaveLength(1);
    expect((calls[0] as { model: string }).model).toBe(process.env.AI_MODEL_WRITER);
    expect(process.env.AI_MODEL_WRITER).toBe("writer-model");
  });

  it("sends a system + user message and requests json_object response_format", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("planner", { topic: "Phép cộng" }, { type: "object" });

    const call = calls[0] as {
      messages: Array<{ role: string; content: string }>;
      response_format: { type: string };
      stream: boolean;
      stream_options: { include_usage: boolean };
    };
    expect(call.messages).toHaveLength(2);
    expect(call.messages[0]!.role).toBe("system");
    expect(call.messages[0]!.content).toMatch(/JSON/i);
    expect(call.messages[1]!.role).toBe("user");
    expect(call.messages[1]!.content).toContain("Phép cộng");
    expect(call.response_format).toEqual({ type: "json_object" });
    // Streaming is required to avoid Cloudflare's ~100s 524 on long writes.
    expect(call.stream).toBe(true);
    expect(call.stream_options).toEqual({ include_usage: true });
  });

  it("prepends the AI Slide Canvas design guide only when the input carries its task marker", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ slides: [] }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("planner", { task: "design_ai_slide_deck", title: "Bài 21" }, { type: "object" });
    const withGuide = calls[0] as { messages: Array<{ role: string; content: string }> };
    expect(withGuide.messages[0]!.content).toContain("1280");

    await gw.generateStructured("planner", { topic: "Phép cộng" }, { type: "object" });
    const withoutGuide = calls[1] as { messages: Array<{ role: string; content: string }> };
    expect(withoutGuide.messages[0]!.content).not.toContain("1280");
  });

  it("sends source-bound page images as data URLs for a vision validation call", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ formulas: [] }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateVisionStructured(
      "validator",
      { task: "verify_sgk_formula", pdfPageNumber: 15 },
      { type: "object" },
      [{ mimeType: "image/png", base64: "cG5nLWJ5dGVz" }],
    );

    const call = calls[0] as {
      messages: Array<{ role: string; content: string | Array<{ type: string; image_url?: { url: string } }> }>;
    };
    const user = call.messages[1]!;
    expect(Array.isArray(user.content)).toBe(true);
    expect(user.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "image_url", image_url: { url: "data:image/png;base64,cG5nLWJ5dGVz" } }),
    ]));
  });

  it("prepends the 5512 authoring guide to the writer system prompt", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });
    await gw.generateStructured("writer", { title: "x" }, {});
    const sys = (calls[0] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(sys).toMatch(/5512/);
    expect(sys).toMatch(/Tổ chức thực hiện/);
  });

  it("overrides the generic inference advice for grounded writer inputs", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("writer", {
      textbookEvidence: { evidence: [{ ref: "T1", kind: "text" }] },
      groundingRefPolicy: { formulaRefs: [], visualRefs: [] },
      groundingInstruction: "Chỉ dùng evidence SGK.",
    }, {});

    const sys = (calls[0] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(sys).toContain("groundingRefPolicy.formulaRefs");
    expect(sys).toContain("không gán cho SGK nội dung không có trong evidence");
    // An empty capability list means "don't CREDIT it to the SGK", not "don't
    // teach it" — the old wording banned formulas outright and produced maths
    // lessons written entirely in words.
    expect(sys).toContain("Tuyệt đối KHÔNG viết số bằng chữ");
  });

  it("picks the writer guide from the lesson's education level", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("writer", { lesson: { educationLevel: "primary" } }, {});
    const primarySys = (calls[0] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(primarySys).toContain("Tiểu học");
    expect(primarySys).toContain("2345");
    expect(primarySys).not.toContain("Trung học phổ thông (THPT)");

    await gw.generateStructured("writer", { lesson: { educationLevel: "lower_secondary" } }, {});
    const secondarySys = (calls[1] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(secondarySys).toContain("Trung học cơ sở (THCS)");
    expect(secondarySys).toContain("5512");
  });

  it("falls back to the neutral guide when the level is unknown", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });
    await gw.generateStructured("writer", { lesson: {} }, {});
    const sys = (calls[0] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(sys).not.toContain("Trung học phổ thông (THPT)");
    expect(sys).not.toContain("Tiểu học theo Chương trình");
    expect(sys).toMatch(/5512/);
  });

  it("does NOT add the writer guide to planner calls", async () => {
    const { client, calls } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });
    await gw.generateStructured("planner", { topic: "x" }, {});
    const sys = (calls[0] as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(sys).not.toMatch(/Tổ chức thực hiện/);
  });

  it("throws InvalidModelOutputError when the response content is invalid JSON (repair-trigger contract)", async () => {
    const { client } = fakeClient("not valid json {{{");
    const gw = createOpenAICompatibleGateway({ client });

    await expect(gw.generateStructured("writer", {}, {})).rejects.toThrow(InvalidModelOutputError);
  });

  it("throws InvalidModelOutputError when the stream yields no content", async () => {
    const client: OpenAILike = {
      chat: {
        completions: {
          create: () =>
            Promise.resolve(
              (async function* () {
                yield { choices: [{ delta: {} }] };
              })()
            ),
        },
      },
    };
    const gw = createOpenAICompatibleGateway({ client });

    await expect(gw.generateStructured("writer", {}, {})).rejects.toThrow(InvalidModelOutputError);
  });

  it("throws a clear error when the required model env var is missing", async () => {
    delete process.env.AI_MODEL_VALIDATOR;
    const { client } = fakeClient(JSON.stringify({}));
    const gw = createOpenAICompatibleGateway({ client });

    await expect(gw.generateStructured("validator", {}, {})).rejects.toThrow(
      /AI_MODEL_VALIDATOR/
    );
  });

  it("captures latency and token usage on lastUsage after a call", async () => {
    const { client } = fakeClient(JSON.stringify({ ok: true }), {
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
    });
    const gw = createOpenAICompatibleGateway({ client });

    await gw.generateStructured("writer", {}, {});

    expect(gw.lastUsage).not.toBeNull();
    expect(gw.lastUsage!.promptTokens).toBe(100);
    expect(gw.lastUsage!.completionTokens).toBe(50);
    expect(gw.lastUsage!.totalTokens).toBe(150);
    expect(gw.lastUsage!.latencyMs).toBeGreaterThanOrEqual(0);
    expect(gw.lastUsage!.providerLabel).toBe("9router");
    expect(gw.lastUsage!.resolvedModel).toBe("writer-model");
    expect(gw.lastUsage).not.toHaveProperty("baseURL");
    expect(gw.lastUsage).not.toHaveProperty("apiKey");
  });

  it("clears text usage when every endpoint fails after an earlier success", async () => {
    const transportError = Object.assign(new Error("provider unavailable"), { status: 503 });
    const primary = succeedsOnceThenFailsClient(JSON.stringify({ ok: true }), transportError);
    const fallback = failingClient(transportError);
    const gw = createOpenAICompatibleGateway({ clients: [primary, fallback.client] });

    await expect(gw.generateStructured("writer", {}, {})).resolves.toEqual({ ok: true });
    expect(gw.lastUsage?.providerLabel).toBe("9router");

    await expect(gw.generateStructured("writer", {}, {})).rejects.toThrow("provider unavailable");
    expect(gw.lastUsage).toBeNull();
  });

  it("clears vision usage when every endpoint fails after an earlier success", async () => {
    const transportError = Object.assign(new Error("vision provider unavailable"), { status: 503 });
    const primary = succeedsOnceThenFailsClient(JSON.stringify({ formulas: [] }), transportError);
    const fallback = failingClient(transportError);
    const gw = createOpenAICompatibleGateway({ clients: [primary, fallback.client] });
    const images = [{ mimeType: "image/png" as const, base64: "cG5nLWJ5dGVz" }];

    await expect(gw.generateVisionStructured("validator", {}, {}, images)).resolves.toEqual({ formulas: [] });
    expect(gw.lastUsage?.providerLabel).toBe("9router");

    await expect(gw.generateVisionStructured("validator", {}, {}, images)).rejects.toThrow("vision provider unavailable");
    expect(gw.lastUsage).toBeNull();
  });

  it("leaves text usage empty when malformed output is followed by a terminal transport failure", async () => {
    const malformed = fakeClient("not valid json {{{", {
      prompt_tokens: 25,
      completion_tokens: 10,
      total_tokens: 35,
    });
    const terminal = failingClient(Object.assign(new Error("fallback unavailable"), { status: 503 }));
    const gw = createOpenAICompatibleGateway({ clients: [malformed.client, terminal.client] });

    await expect(gw.generateStructured("writer", {}, {})).rejects.toThrow("fallback unavailable");

    expect(gw.lastUsage).toBeNull();
  });

  it("leaves vision usage empty when malformed output is followed by a terminal transport failure", async () => {
    const malformed = fakeClient("not valid json {{{", {
      prompt_tokens: 25,
      completion_tokens: 10,
      total_tokens: 35,
    });
    const terminal = failingClient(Object.assign(new Error("vision fallback unavailable"), { status: 503 }));
    const gw = createOpenAICompatibleGateway({ clients: [malformed.client, terminal.client] });

    await expect(gw.generateVisionStructured(
      "validator",
      {},
      {},
      [{ mimeType: "image/png", base64: "cG5nLWJ5dGVz" }],
    )).rejects.toThrow("vision fallback unavailable");

    expect(gw.lastUsage).toBeNull();
  });

  it("never touches the network (no real OpenAI client constructed when a client is injected)", async () => {
    // If this constructed a real `OpenAI` client and hit the network, this
    // test would hang/fail in CI (no AI_BASE_URL/AI_API_KEY configured).
    const { client } = fakeClient(JSON.stringify({ ok: true }));
    const gw = createOpenAICompatibleGateway({ client });
    await expect(gw.generateStructured("fast_json", {}, {})).resolves.toEqual({ ok: true });
  });

  describe("multi-endpoint failover", () => {
    it("fails over to the next endpoint on an infra error and returns its result", async () => {
      const err524 = Object.assign(new Error("524 status code (no body)"), { status: 524 });
      const primary = failingClient(err524);
      const fallback = fakeClient(JSON.stringify({ ok: "from-fallback" }));
      const gw = createOpenAICompatibleGateway({ clients: [primary.client, fallback.client] });

      const result = await gw.generateStructured("writer", { title: "x" }, {});

      expect(result).toEqual({ ok: "from-fallback" });
      expect(primary.calls).toHaveLength(1); // primary was attempted…
      expect(fallback.calls).toHaveLength(1); // …then the fallback served it.
    });

    it("fails over when the primary returns malformed JSON", async () => {
      const primary = fakeClient("not valid json {{{");
      const fallback = fakeClient(JSON.stringify({ ok: true }));
      const gw = createOpenAICompatibleGateway({ clients: [primary.client, fallback.client] });

      await expect(gw.generateStructured("writer", {}, {})).resolves.toEqual({ ok: true });
      expect(primary.calls).toHaveLength(1);
      expect(fallback.calls).toHaveLength(1);
    });

    it("rethrows the last infra error when every endpoint fails", async () => {
      const a = failingClient(Object.assign(new Error("Connection error."), { status: 502 }));
      const b = failingClient(Object.assign(new Error("504 gateway timeout"), { status: 504 }));
      const gw = createOpenAICompatibleGateway({ clients: [a.client, b.client] });

      await expect(gw.generateStructured("planner", {}, {})).rejects.toThrow(/504/);
      expect(a.calls).toHaveLength(1);
      expect(b.calls).toHaveLength(1);
    });

    it("uses the fallback endpoint's model instead of sending the primary alias to DeepSeek", async () => {
      const primary = failingClient(Object.assign(new Error("9router unavailable"), { status: 503 }));
      const fallback = fakeClient(JSON.stringify({ ok: "deepseek" }));
      const gw = createOpenAICompatibleGateway({
        clients: [primary.client, fallback.client],
        clientModels: [undefined, "deepseek-v4-flash"],
      });

      await gw.generateStructured("writer", { title: "x" }, {});

      expect((fallback.calls[0] as { model: string }).model).toBe("deepseek-v4-flash");
      expect((primary.calls[0] as { model: string }).model).toBe("writer-model");
      expect(gw.lastUsage).toMatchObject({
        providerLabel: "deepseek",
        resolvedModel: "deepseek-v4-flash",
      });
      expect(gw.lastUsage).not.toHaveProperty("baseURL");
      expect(gw.lastUsage).not.toHaveProperty("apiKey");
    });

    it("throws a clear error when no endpoint is configured", async () => {
      const gw = createOpenAICompatibleGateway({ clients: [] });
      await expect(gw.generateStructured("writer", {}, {})).rejects.toThrow(/No AI endpoint configured/);
    });
  });

  describe("repairJsonEscapes", () => {
    it("doubles a lone invalid backslash so the value parses to a literal backslash", () => {
      const repaired = repairJsonEscapes('{"x":"\\sqrt"}');
      expect(JSON.parse(repaired)).toEqual({ x: "\\sqrt" });
    });

    it("leaves already-valid escapes (\\n, \\\", \\\\) untouched — no double-escaping", () => {
      const valid = '{"a":"line1\\nline2","b":"quote\\"end","c":"path\\\\end"}';
      // Repairing valid JSON must be a no-op semantically (still parses the same).
      expect(JSON.parse(repairJsonEscapes(valid))).toEqual(JSON.parse(valid));
    });

    it("preserves unicode escapes", () => {
      expect(JSON.parse(repairJsonEscapes('{"x":"\\u00e9"}'))).toEqual({ x: "é" });
    });
  });

  describe("resolveEndpoints", () => {
    it("returns official DeepSeek first and 9router second when deepseek-primary is enabled", () => {
      const endpoints = resolveEndpoints({
        AI_ROUTING_ORDER: "deepseek-primary",
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_API_KEY_2: "deepseek-key",
        AI_BASE_URL_2: "https://api.deepseek.com/v1",
        AI_BASE_URL_3: "https://third.example/v1",
        AI_API_KEY_3: "third-key",
      } as unknown as NodeJS.ProcessEnv);

      expect(endpoints).toEqual([
        { baseURL: "https://api.deepseek.com/v1", apiKey: "deepseek-key", model: "deepseek-v4-flash", providerLabel: "deepseek" },
        { baseURL: "https://router.example.test/v1", apiKey: "9router-key", providerLabel: "9router" },
        { baseURL: "https://third.example/v1", apiKey: "third-key", providerLabel: "fallback-1" },
      ]);
    });

    it("returns 9router first and official DeepSeek second with separate keys", () => {
      const endpoints = resolveEndpoints({
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_API_KEY_2: "deepseek-key",
        AI_BASE_URL_2: "https://api.deepseek.com/v1",
        AI_BASE_URL_3: "https://third.example/v1",
        AI_API_KEY_3: "third-key",
      } as unknown as NodeJS.ProcessEnv);

      expect(endpoints).toEqual([
        { baseURL: "https://router.example.test/v1", apiKey: "9router-key", providerLabel: "9router" },
        { baseURL: "https://api.deepseek.com/v1", apiKey: "deepseek-key", model: "deepseek-v4-flash", providerLabel: "deepseek" },
        { baseURL: "https://third.example/v1", apiKey: "third-key", providerLabel: "fallback-1" },
      ]);
    });

    it("uses the official DeepSeek endpoint when only its separate key is configured", () => {
      expect(resolveEndpoints({
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_API_KEY_2: "deepseek-key",
      } as unknown as NodeJS.ProcessEnv)).toEqual([
        { baseURL: "https://router.example.test/v1", apiKey: "9router-key", providerLabel: "9router" },
        { baseURL: "https://api.deepseek.com/v1", apiKey: "deepseek-key", model: "deepseek-v4-flash", providerLabel: "deepseek" },
      ]);
    });

    it("requires the separate DeepSeek key when deepseek-primary is enabled", () => {
      expect(() => resolveEndpoints({
        AI_ROUTING_ORDER: "deepseek-primary",
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/AI_API_KEY_2/);
    });

    it("does not reuse the 9router key when a DeepSeek fallback URL is configured", () => {
      expect(() => resolveEndpoints({
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_BASE_URL_2: "https://api.deepseek.com/v1",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/AI_API_KEY_2/);
    });

    it("rejects a primary endpoint that is not the configured 9router gateway", () => {
      expect(() => resolveEndpoints({
        AI_BASE_URL: "https://api.openai.com/v1",
        AI_API_KEY: "primary-key",
        AI_API_KEY_2: "deepseek-key",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/9router/);
    });

    it("rejects a fallback endpoint that is not the official DeepSeek API", () => {
      expect(() => resolveEndpoints({
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_BASE_URL_2: "https://router.example.test/v1",
        AI_API_KEY_2: "fallback-key",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/DeepSeek/);
    });

    it("rejects a non-DeepSeek primary when deepseek-primary is enabled", () => {
      expect(() => resolveEndpoints({
        AI_ROUTING_ORDER: "deepseek-primary",
        AI_BASE_URL: "https://api.openai.com/v1",
        AI_API_KEY: "primary-key",
        AI_API_KEY_2: "deepseek-key",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/9router/);
    });

    it("rejects an invalid routing order", () => {
      expect(() => resolveEndpoints({
        AI_ROUTING_ORDER: "openai-primary",
        AI_BASE_URL: "https://router.example.test/v1",
        AI_API_KEY: "9router-key",
        AI_API_KEY_2: "deepseek-key",
      } as unknown as NodeJS.ProcessEnv)).toThrow(/AI_ROUTING_ORDER/);
    });
  });
});
