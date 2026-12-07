import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/store-demo/[itemId]/[versionId]/[...assetPath]/route.js";

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const VERSION_ID = "22222222-2222-4222-8222-222222222222";

function request(
  requestUrl = `http://127.0.0.1:3100/store-demo/${ITEM_ID}/${VERSION_ID}/index.html`,
  assetPath = ["index.html"],
  host = new URL(requestUrl).host,
) {
  return GET(new Request(requestUrl, { headers: { host } }), { params: Promise.resolve({ itemId: ITEM_ID, versionId: VERSION_ID, assetPath }) });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("local Store demo MIME adapter", () => {
  it("serves only a successful pinned-loopback response with manual redirects and a sandbox CSP", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn().mockResolvedValue(new Response("<!doctype html><p>fixture</p>", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await request();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
    expect(fetchMock).toHaveBeenCalledWith(
      `http://127.0.0.1:54321/storage/v1/object/public/store-demo-bundles/${ITEM_ID}/${VERSION_ID}/index.html`,
      { cache: "force-cache", redirect: "manual" },
    );
  });

  it.each([
    "http://store.example.test:3100",
    "http://localhost:3100",
    "http://127.0.0.1:3000",
  ])("rejects a request that is not the exact local app origin: %s", async (origin) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await request(`${origin}/store-demo/${ITEM_ID}/${VERSION_ID}/index.html`)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an ambiguous credential-bearing Host header", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await request(undefined, undefined, "user:secret@127.0.0.1:3100")).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["127.0.0.1:3100?next=evil.test", "127.0.0.1:3100#@evil.test"])('rejects a Host header containing URL delimiters: %s', async (host) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await request(undefined, undefined, host)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "http://localhost:54321",
    "http://127.0.0.1.example.test:54321",
    "http://user:secret@127.0.0.1:54321",
    "http://127.0.0.1:8000",
  ])("rejects an unpinned or ambiguous upstream origin: %s", async (upstream) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", upstream);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await request()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects redirect and non-success upstream responses", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://evil.test/index.html" } }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    expect((await request()).status).toBe(502);
    expect((await request()).status).toBe(502);
  });

  it("rejects an unsafe asset path before fetching", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect((await request(undefined, ["..", "index.html"])).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
