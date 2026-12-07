import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const access = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn(async (_path: string, _bytes: Uint8Array, _opts: unknown) => ({ error: null })));
const counter = vi.hoisted(() => ({ value: 0 }));
vi.mock("../lib/preschool/api.js", async (original) => ({
  ...(await original<typeof import("../lib/preschool/api.js")>()),
  preschoolAccess: access,
}));
vi.mock("../lib/supabase/service.js", () => ({
  createServiceSupabase: () => ({ storage: { from: () => ({ upload }) } }),
}));
vi.mock("@soanday/domain", async (original) => ({
  ...(await original<typeof import("@soanday/domain")>()),
  createRedisConnection: () => ({
    incr: vi.fn(async () => ++counter.value),
    expire: vi.fn(async () => 1),
  }),
}));

import { GET as SEARCH } from "../app/api/preschool/photos/search/route.js";
import { POST as SELECT } from "../app/api/preschool/photos/route.js";
import { POST as CREATE_PLAN } from "../app/api/preschool/plans/route.js";
import { templatePlan } from "../lib/preschool/plans.js";

const userId = "0d154c8b-07aa-462b-a899-bffc4119c96d";
const apiPhoto = (id: number) => ({
  id,
  alt: "Kids",
  url: `https://www.pexels.com/photo/${id}/`,
  photographer: "Lan",
  photographer_url: "https://www.pexels.com/@lan",
  src: { tiny: `https://images.pexels.com/photos/${id}/tiny.jpeg`, medium: `https://images.pexels.com/photos/${id}/medium.jpeg` },
});
const search = (q: string) => SEARCH(new Request(`http://localhost/api/preschool/photos/search?q=${encodeURIComponent(q)}`));
const select = (body: unknown) => SELECT(new Request("http://localhost/api/preschool/photos", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  access.mockReset();
  upload.mockClear();
  counter.value = 0;
  access.mockResolvedValue({ db: {}, user: { id: userId } });
  vi.stubEnv("PEXELS_API_KEY", "pexels-test-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("preschool photo routes", () => {
  it("keeps denied access denied", async () => {
    access.mockResolvedValue({ response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) });
    expect((await search("cat")).status).toBe(401);
    expect((await select({ photoId: 1 })).status).toBe(401);
  });

  it("reports the feature as disabled without a Pexels key", async () => {
    vi.stubEnv("PEXELS_API_KEY", "");
    expect((await search("cat")).status).toBe(503);
    expect(await (await select({ photoId: 1 })).json()).toEqual({ error: "photos_disabled" });
  });

  it("returns thumbnails only and enforces the daily limit", async () => {
    const fetcher = vi.fn(async () => Response.json({ photos: [apiPhoto(7)] }));
    vi.stubGlobal("fetch", fetcher);
    const response = await search("mèo con");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ photos: [{ id: 7, alt: "Kids", photographer: "Lan", thumbUrl: "https://images.pexels.com/photos/7/tiny.jpeg" }], remaining: 59 });
    counter.value = 60;
    const limited = await search("mèo");
    expect(limited.status).toBe(429);
    expect(fetcher).toHaveBeenCalledOnce();
    expect((await search("")).status).toBe(400);
  });

  it("stores the chosen photo by id and never trusts a client URL", async () => {
    const fetcher = vi.fn(async (url: string) => url.startsWith("https://api.pexels.com/v1/photos/42")
      ? Response.json(apiPhoto(42))
      : new Response(new Uint8Array([0xff, 0xd8]), { headers: { "content-type": "image/jpeg" } }));
    vi.stubGlobal("fetch", fetcher);
    expect((await select({ photoId: 42, url: "https://evil.example/x.jpg" })).status).toBe(400);
    const response = await select({ photoId: 42 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      photo: {
        kind: "pexels",
        path: `${userId}/pexels-42.jpg`,
        alt: "Kids",
        photographer: "Lan",
        photographerUrl: "https://www.pexels.com/@lan",
        pexelsUrl: "https://www.pexels.com/photo/42/",
      },
    });
    expect(upload).toHaveBeenCalledWith(`${userId}/pexels-42.jpg`, expect.any(Uint8Array), { contentType: "image/jpeg", upsert: true });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://api.pexels.com/v1/photos/42", "https://images.pexels.com/photos/42/medium.jpeg"]);
  });

  it("returns 502 when Pexels no longer has the photo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    expect((await select({ photoId: 9 })).status).toBe(502);
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses to save a plan that points at another teacher's photo", async () => {
    const plan = templatePlan("rabbit", "4-5");
    plan.content.cover = {
      kind: "pexels",
      path: "99999999-9999-4999-8999-999999999999/pexels-1.jpg",
      alt: "",
      photographer: "Lan",
      photographerUrl: "https://www.pexels.com/@lan",
      pexelsUrl: "https://www.pexels.com/photo/1/",
    };
    const response = await CREATE_PLAN(new Request("http://localhost/api/preschool/plans", {
      method: "POST",
      body: JSON.stringify({ id: "11e10251-71cb-4b16-a505-1eb23e9ec021", plan }),
    }));
    expect(response.status).toBe(400);
  });
});
