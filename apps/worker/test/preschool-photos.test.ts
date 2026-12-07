import { describe, expect, it, vi } from "vitest";
import { preschoolDraftSchema } from "@soanday/ai-contracts";
import { attachPexelsPhotos } from "../src/preschool/photos.js";

const userId = "22222222-2222-4222-8222-222222222222";
function step(title: string, illustration: string | null, photoQuery: string | null) {
  return { title, minutes: 5, teacher: ["Cô gợi mở."], children: ["Trẻ thử."], observationCue: "", illustration, photoQuery };
}
function draft() {
  return preschoolDraftSchema.parse({
    title: "Nước", ageGroup: "4-5", kind: "theme", scheduledDate: null, scheduledTime: null,
    content: {
      schemaVersion: "preschool-plan-v3", theme: "Nước", domain: "cognitive", durationMinutes: 25,
      summary: "", cover: null, coverPhotoQuery: "water splash kids",
      objectives: { knowledge: ["Biết nước."], skills: [], attitude: [] }, expectedOutcomes: [],
      materials: { teacher: [], children: [] },
      steps: [step("A", "water-play", null), step("B", null, "ice cubes"), step("C", null, "rain puddle"), step("D", null, "river boat"), step("E", null, "watering plants"), step("F", null, "fish tank")],
      details: { childContext: "", organization: "", safetyAndInclusion: "", familyConnection: "", evaluationAndAdjustment: "" },
    },
  });
}
function pexelsFetch() {
  let next = 100;
  return vi.fn(async (url: string) => {
    if (url.startsWith("https://api.pexels.com/v1/search")) {
      const id = next++;
      return Response.json({ photos: [{ id, alt: "photo", url: `https://www.pexels.com/photo/${id}/`, photographer: "Lan", photographer_url: "https://www.pexels.com/@lan", src: { tiny: `https://images.pexels.com/photos/${id}/t.jpeg`, medium: `https://images.pexels.com/photos/${id}/m.jpeg` } }] });
    }
    return new Response(new Uint8Array([0xff, 0xd8]), { headers: { "content-type": "image/jpeg" } });
  });
}
const v3 = (value: ReturnType<typeof draft>) => value.content as Extract<typeof value.content, { schemaVersion: "preschool-plan-v3" }>;

describe("preschool worker photo fallback", () => {
  it("does nothing without a Pexels key", async () => {
    const fetcher = pexelsFetch();
    const original = draft();
    expect(await attachPexelsPhotos(original, { userId, apiKey: undefined, upload: vi.fn(), fetch: fetcher as unknown as typeof fetch })).toEqual(original);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fills at most five empty visuals, cover first, and keeps library illustrations", async () => {
    const upload = vi.fn(async (_path: string, _bytes: Uint8Array) => true);
    const result = v3(await attachPexelsPhotos(draft(), { userId, apiKey: "k", upload, fetch: pexelsFetch() as unknown as typeof fetch }));
    expect(result.cover).toMatchObject({ kind: "pexels", photographer: "Lan" });
    expect(result.steps[0]!.illustration).toBe("water-play");
    expect(result.steps.slice(1, 5).every((s) => typeof s.illustration === "object" && s.illustration !== null)).toBe(true);
    expect(result.steps[5]!.illustration).toBeNull();
    expect(upload).toHaveBeenCalledTimes(5);
    expect(upload.mock.calls[0]![0]).toMatch(new RegExp(`^${userId}/pexels-\\d+\\.jpg$`));
    expect(preschoolDraftSchema.safeParse({ ...draft(), content: result }).success).toBe(true);
  });

  it("keeps a slot empty when its search, download or upload fails", async () => {
    const fetcher = vi.fn(async (url: string) => url.includes("ice") ? new Response("", { status: 500 }) : pexelsFetch()(url));
    const upload = vi.fn(async (path: string, _bytes: Uint8Array) => !path.endsWith("-101.jpg"));
    const result = v3(await attachPexelsPhotos(draft(), { userId, apiKey: "k", upload, fetch: fetcher as unknown as typeof fetch }));
    const filled = [result.cover, ...result.steps.map((s) => s.illustration)].filter((v) => typeof v === "object" && v !== null);
    expect(filled.length).toBeLessThan(5);
    expect(result.steps.find((s) => s.title === "B")!.illustration).toBeNull();
  });
});
