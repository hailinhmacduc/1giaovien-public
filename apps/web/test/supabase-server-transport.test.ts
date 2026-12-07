import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServiceSupabase } from "../lib/supabase/service.js";
import { createServerSupabase } from "../lib/supabase/server.js";
import { createServerSupabaseFetch } from "../lib/supabase/server-fetch.js";

const cookies = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => cookies }));

const publicUrl = "https://public-project.supabase.test";
const internalUrl = "http://kong:8000";
let requests: Request[];
beforeEach(() => {
  requests = [];
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", publicUrl);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
  vi.stubEnv("SUPABASE_INTERNAL_URL", internalUrl);
  cookies.get.mockReset();
  cookies.set.mockReset();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(input, init));
    return new Response(JSON.stringify([]), { status: 200 });
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("server Supabase REST transport", () => {
  it.each([
    ["string", (): string => "replacement", "text/plain;charset=UTF-8", "replacement"],
    ["URLSearchParams", (): URLSearchParams => new URLSearchParams({ message: "replacement value" }), "application/x-www-form-urlencoded;charset=UTF-8", "message=replacement+value"],
  ] as const)("retains generated Content-Type for a replacement %s with caller headers", async (_kind, body, contentType, expectedBody) => {
    const original = new Request(`${publicUrl}/rest/v1/rpc/mutate`, { method: "POST", body: "original" });
    await createServerSupabaseFetch(publicUrl)!(original, {
      body: body(), headers: { authorization: "Bearer replacement" },
    });
    expect(requests[0]?.headers.get("content-type")).toBe(contentType);
    expect(requests[0]?.headers.get("authorization")).toBe("Bearer replacement");
    expect(await requests[0]?.text()).toBe(expectedBody);
  });

  it("retains the generated multipart boundary matching a replacement FormData body", async () => {
    const original = new Request(`${publicUrl}/rest/v1/rpc/mutate`, { method: "POST", body: "original" });
    const body = new FormData();
    body.set("message", "replacement value");
    await createServerSupabaseFetch(publicUrl)!(original, { body, headers: { authorization: "Bearer replacement" } });
    const contentType = requests[0]?.headers.get("content-type");
    expect(contentType).toMatch(/^multipart\/form-data; boundary=.+$/);
    const boundary = contentType!.split("boundary=")[1]!;
    const encoded = await requests[0]!.clone().text();
    expect(encoded.startsWith(`--${boundary}\r\n`)).toBe(true);
    expect(encoded).toContain(`\r\n--${boundary}--`);
    expect((await requests[0]!.formData()).get("message")).toBe("replacement value");
  });

  it.each(["consumed", "locked"])("applies replacement body before rewriting a %s Request", async (state) => {
    const original = new Request(`${publicUrl}/rest/v1/rpc/mutate`, { method: "POST", body: "original" });
    const reader = state === "locked" ? original.body!.getReader() : null;
    if (state === "consumed") await original.text();
    const controller = new AbortController();
    const init: RequestInit & { next: { revalidate: number } } = {
      body: "replacement", headers: { authorization: "Bearer replacement" },
      cache: "no-store", signal: controller.signal, next: { revalidate: 0 },
    };
    try {
      // Native Request/init semantics permit replacing an unusable original body.
      expect(await new Request(original, init).text()).toBe("replacement");
      await createServerSupabaseFetch(publicUrl)!(original, init);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe(`${internalUrl}/rest/v1/rpc/mutate`);
      expect(requests[0]?.method).toBe("POST");
      expect(await requests[0]?.text()).toBe("replacement");
      expect(requests[0]?.headers.get("authorization")).toBe("Bearer replacement");
      expect(requests[0]?.cache).toBe("no-store");
      controller.abort();
      expect(requests[0]?.signal.aborted).toBe(true);
      expect(vi.mocked(fetch).mock.calls[0]?.[1]).toMatchObject({ next: { revalidate: 0 } });
    } finally {
      reader?.releaseLock();
    }
  });

  it.each(["consumed", "locked"])("rejects a %s Request without a replacement body before sending", async (state) => {
    const original = new Request(`${publicUrl}/rest/v1/rpc/mutate`, { method: "POST", body: "original" });
    const reader = state === "locked" ? original.body!.getReader() : null;
    if (state === "consumed") await original.text();
    try {
      expect(() => new Request(original)).toThrow(TypeError);
      await expect(async () => createServerSupabaseFetch(publicUrl)!(original)).rejects.toThrow(TypeError);
      expect(requests).toHaveLength(0);
    } finally {
      reader?.releaseLock();
    }
  });

  it.each([
    "https://foreign.test/rest/v1/teacher_profiles",
    "https://public-project.supabase.test/rest/v10/teacher_profiles",
    "https://public-project.supabase.test/auth/v1/user",
    "https://public-project.supabase.test/storage/v1/object/sign/materials/file.pdf",
  ])("never rewrites other origins or non-REST services: %s", async (url) => {
    await createServerSupabaseFetch(publicUrl)!(url);
    expect(requests[0]?.url).toBe(url);
  });

  it("preserves a Request body and init overrides when rewriting its origin", async () => {
    const controller = new AbortController();
    const request = new Request(`${publicUrl}/rest/v1/rpc/mutate?x=1`, {
      method: "POST", body: '{"value":7}', headers: { "x-old": "old" }, signal: controller.signal,
    });
    await createServerSupabaseFetch(publicUrl)!(request, { headers: { authorization: "Bearer override" }, cache: "no-store" });
    expect(requests[0]?.url).toBe(`${internalUrl}/rest/v1/rpc/mutate?x=1`);
    expect(requests[0]?.method).toBe("POST");
    expect(await requests[0]?.text()).toBe('{"value":7}');
    expect(requests[0]?.headers.get("authorization")).toBe("Bearer override");
    expect(requests[0]?.headers.has("x-old")).toBe(false);
    expect(requests[0]?.cache).toBe("no-store");
    controller.abort();
    expect(requests[0]?.signal.aborted).toBe(true);
  });

  it("keeps signed Storage URLs public even with internal REST enabled", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return new Response(JSON.stringify({ signedURL: "/object/sign/materials/file.pdf?token=opaque" }), { status: 200 });
    }));
    const result = await createServiceSupabase().storage.from("materials").createSignedUrl("file.pdf", 60);
    expect(requests[0]?.url).toBe(`${publicUrl}/storage/v1/object/sign/materials/file.pdf`);
    expect(result.data?.signedUrl).toBe(`${publicUrl}/storage/v1/object/sign/materials/file.pdf?token=opaque`);
  });

  it.each(["ftp://kong:8000", "http://user:password@kong:8000", "http://kong:8000/rest/v1", "http://kong:8000?x=1"])("rejects an override that is not a plain HTTP origin", (override) => {
    expect(() => createServerSupabaseFetch(publicUrl, override)).toThrow("HTTP(S) origin");
  });
  it.each(["service", "session"])("uses internal REST for %s without changing the public SDK identity", async (kind) => {
    const db = kind === "service" ? createServiceSupabase() : await createServerSupabase();
    await db.from("teacher_profiles").select("full_name").eq("user_id", "teacher-a");
    expect(requests[0]?.url).toBe("http://kong:8000/rest/v1/teacher_profiles?select=full_name&user_id=eq.teacher-a");
    expect(db.storage.from("materials").getPublicUrl("file.pdf").data.publicUrl).toBe(`${publicUrl}/storage/v1/object/public/materials/file.pdf`);
    const { data } = await db.auth.signInWithOAuth({ provider: "google", options: { skipBrowserRedirect: true } });
    expect(data.url).toContain(`${publicUrl}/auth/v1/authorize`);
    if (kind === "session") expect(cookies.get.mock.calls.map(([name]) => name)).toContain("sb-public-project-auth-token");
  });

  it("preserves public requests when the optional override is absent", async () => {
    vi.stubEnv("SUPABASE_INTERNAL_URL", "");
    await createServiceSupabase().from("teacher_profiles").select("full_name");
    expect(requests[0]?.url).toBe(`${publicUrl}/rest/v1/teacher_profiles?select=full_name`);
  });

  it("preserves RPC method, body, headers and caller cancellation", async () => {
    const controller = new AbortController();
    await createServiceSupabase().rpc("some_mutation", { p_value: 7 }).abortSignal(controller.signal);
    expect(requests[0]?.url).toBe(`${internalUrl}/rest/v1/rpc/some_mutation`);
    expect(requests[0]?.method).toBe("POST");
    expect(await requests[0]?.text()).toBe('{"p_value":7}');
    expect(requests[0]?.headers.get("authorization")).toBe("Bearer test-service");
    controller.abort();
    expect(requests[0]?.signal.aborted).toBe(true);
  });

  it("never retries a failed mutation against the public origin", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("network unavailable"));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createServiceSupabase().rpc("some_mutation", { p_value: 7 });
    expect(result.error).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(internalUrl);
  });
});
