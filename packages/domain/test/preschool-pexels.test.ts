import { describe, expect, it, vi } from "vitest";
import {
  downloadPexelsJpeg,
  getPexelsPhoto,
  pexelsPhotoPath,
  searchPexelsPhotos,
  toPexelsPhotoRef,
} from "../src/index.js";

const userId = "0d154c8b-07aa-462b-a899-bffc4119c96d";
const apiPhoto = {
  id: 1234567,
  alt: "Kids stacking blocks",
  url: "https://www.pexels.com/photo/kids-1234567/",
  photographer: "An Nguyen",
  photographer_url: "https://www.pexels.com/@an",
  src: { tiny: "https://images.pexels.com/photos/1234567/tiny.jpeg", medium: "https://images.pexels.com/photos/1234567/medium.jpeg" },
};

describe("preschool Pexels client", () => {
  it("searches with the API key and maps photos", async () => {
    const fetcher = vi.fn(async () => Response.json({ photos: [apiPhoto] }));
    const photos = await searchPexelsPhotos("children blocks", "key-1", { perPage: 18, fetch: fetcher });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("query=children%20blocks");
    expect(url).toContain("per_page=18");
    expect(new Headers(init.headers).get("Authorization")).toBe("key-1");
    expect(photos).toEqual([{
      id: 1234567,
      alt: "Kids stacking blocks",
      photographer: "An Nguyen",
      photographerUrl: "https://www.pexels.com/@an",
      pexelsUrl: "https://www.pexels.com/photo/kids-1234567/",
      thumbUrl: "https://images.pexels.com/photos/1234567/tiny.jpeg",
      mediumUrl: "https://images.pexels.com/photos/1234567/medium.jpeg",
    }]);
  });

  it("returns empty results instead of throwing", async () => {
    expect(await searchPexelsPhotos("x", "k", { fetch: vi.fn(async () => new Response("", { status: 429 })) })).toEqual([]);
    expect(await searchPexelsPhotos("x", "k", { fetch: vi.fn(async () => { throw new Error("offline"); }) })).toEqual([]);
    expect(await getPexelsPhoto(1, "k", { fetch: vi.fn(async () => new Response("", { status: 404 })) })).toBeNull();
    expect((await getPexelsPhoto(1234567, "k", { fetch: vi.fn(async () => Response.json(apiPhoto)) }))?.id).toBe(1234567);
  });

  it("downloads only small JPEGs from the Pexels image host", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const ok = vi.fn(async () => new Response(jpeg, { headers: { "content-type": "image/jpeg" } }));
    expect(await downloadPexelsJpeg("https://images.pexels.com/photos/1/medium.jpeg", { fetch: ok })).toEqual(jpeg);
    expect(await downloadPexelsJpeg("https://evil.example/photo.jpeg", { fetch: ok })).toBeNull();
    expect(await downloadPexelsJpeg("http://images.pexels.com/photos/1/medium.jpeg", { fetch: ok })).toBeNull();
    const png = vi.fn(async () => new Response(jpeg, { headers: { "content-type": "image/png" } }));
    expect(await downloadPexelsJpeg("https://images.pexels.com/photos/1/medium.jpeg", { fetch: png })).toBeNull();
    const huge = vi.fn(async () => new Response(new Uint8Array(2_000_001), { headers: { "content-type": "image/jpeg" } }));
    expect(await downloadPexelsJpeg("https://images.pexels.com/photos/1/medium.jpeg", { fetch: huge })).toBeNull();
  });

  it("builds owner-scoped storage paths and plan refs", async () => {
    expect(pexelsPhotoPath(userId, 1234567)).toBe(`${userId}/pexels-1234567.jpg`);
    const [photo] = await searchPexelsPhotos("x", "k", { fetch: vi.fn(async () => Response.json({ photos: [apiPhoto] })) });
    expect(toPexelsPhotoRef(userId, photo!)).toEqual({
      kind: "pexels",
      path: `${userId}/pexels-1234567.jpg`,
      alt: "Kids stacking blocks",
      photographer: "An Nguyen",
      photographerUrl: "https://www.pexels.com/@an",
      pexelsUrl: "https://www.pexels.com/photo/kids-1234567/",
    });
  });
});
