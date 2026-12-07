import { afterEach, describe, expect, it, vi } from "vitest";
import { createInternalSupabaseFetch } from "../src/supabase.js";

const PUBLIC = "https://supabase.1giaovien.example";
const INTERNAL = "http://supabase-kong-x:8000";

afterEach(() => vi.unstubAllGlobals());

function capture() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    calls.push(input instanceof Request ? input.url : String(input));
    return new Response("{}");
  }));
  return calls;
}

describe("createInternalSupabaseFetch", () => {
  it("không đặt biến thì không đổi gì", () => {
    expect(createInternalSupabaseFetch(PUBLIC, undefined)).toBeUndefined();
    expect(createInternalSupabaseFetch(PUBLIC, "  ")).toBeUndefined();
  });

  it("REST và Storage đi thẳng Kong nội bộ, Auth vẫn đi tên miền public", async () => {
    const calls = capture();
    const internalFetch = createInternalSupabaseFetch(PUBLIC, INTERNAL)!;
    await internalFetch(`${PUBLIC}/rest/v1/ai_slide_decks?select=id`);
    await internalFetch(`${PUBLIC}/storage/v1/object/ai-slide-images/a/b.png`, { method: "POST", body: "x" });
    await internalFetch(new Request(`${PUBLIC}/storage/v1/object/derivatives/x.html`));
    await internalFetch(`${PUBLIC}/auth/v1/admin/users/u1`);
    await internalFetch("https://router.example.test/v1/images/generations");
    expect(calls).toEqual([
      `${INTERNAL}/rest/v1/ai_slide_decks?select=id`,
      `${INTERNAL}/storage/v1/object/ai-slide-images/a/b.png`,
      `${INTERNAL}/storage/v1/object/derivatives/x.html`,
      `${PUBLIC}/auth/v1/admin/users/u1`,
      "https://router.example.test/v1/images/generations",
    ]);
  });

  it("từ chối giá trị không phải một origin HTTP(S) sạch", () => {
    expect(() => createInternalSupabaseFetch(PUBLIC, "http://u:p@kong:8000")).toThrow();
    expect(() => createInternalSupabaseFetch(PUBLIC, "http://kong:8000/rest")).toThrow();
    expect(() => createInternalSupabaseFetch(PUBLIC, "ftp://kong")).toThrow();
  });
});
