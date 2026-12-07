// Offline generator for the Sổ chủ nhiệm illustration set (never used at runtime).
//
// Usage:
//   HOMEROOM_IMAGE_API_KEY=... node scripts/homeroom-illustrations/generate.mjs [--only a,b] [--force]
//
// Requires `magick` (ImageMagick 7) and `cwebp` on PATH. The API key is only
// read from the environment and is never written to disk.
//
// Two post-processing recipes, and the difference matters:
//
//   * hero — the cream background is flood-filled to transparent from the four
//     corners, so the painting sits on any accent tint. Safe here because every
//     white shirt is enclosed by darker outlines and never touches the border.
//   * kids + spots — the cream background is KEPT and the image is cropped to a
//     square. Flood-fill destroys these: a portrait's white shirt runs to the
//     bottom edge and a notebook's white page leaks through its own outline, so
//     the fill eats the subject and leaves a floating neckerchief behind.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUT = join(ROOT, "apps/web/public/homeroom");
const TMP = join(ROOT, ".homeroom-art-tmp");

const API_URL = process.env.HOMEROOM_IMAGE_API_URL ?? "http://localhost:20128/v1/images/generations";
const MODEL = process.env.HOMEROOM_IMAGE_MODEL ?? "cx/gpt-image-2.5";
const KEY = process.env.HOMEROOM_IMAGE_API_KEY;
if (!KEY) {
  console.error("HOMEROOM_IMAGE_API_KEY is required");
  process.exit(1);
}

/** The model refuses `background: "transparent"`, so everything is painted on this. */
const BG = "#FFF6E8";

const SCENE_STYLE =
  "Soft watercolour and coloured-pencil storybook illustration, warm and friendly, " +
  "gentle washes with visible paper grain, delicate hand-drawn outlines, muted cheerful palette, " +
  "flat lighting, no harsh shadows, generous empty margin all around the subject, " +
  `completely plain flat solid warm cream background colour ${BG} with no gradient, no floor line, ` +
  "no shadow on the background, no text, no letters, no numbers, no logo, no watermark, no frame, no border.";

const KID_STYLE =
  "Cute chibi cartoon character portrait, head and shoulders only, centred, facing forward, " +
  "big friendly sparkling eyes, soft rosy cheeks, gentle smile, clean rounded outline, " +
  "soft cel shading with watercolour texture, cheerful storybook style. " +
  "Vietnamese schoolchild about eleven years old wearing a crisp white school shirt with a red neckerchief. " +
  SCENE_STYLE;

/**
 * Odd numbers are girls, even numbers are boys — `lib/homeroom/avatars.ts`
 * depends on that split to keep a girl's avatar a girl. Never renumber.
 */
const KIDS = [
  ["kid-01", "A girl with two neat braids and a small red hair ribbon."],
  ["kid-02", "A boy with short tidy black hair and a wide happy grin."],
  ["kid-03", "A girl with a high ponytail and a yellow hairclip."],
  ["kid-04", "A boy with round glasses and slightly messy hair, looking clever and cheerful."],
  ["kid-05", "A girl with a short bob haircut and straight fringe."],
  ["kid-06", "A boy wearing a blue baseball cap turned slightly to the side."],
  ["kid-07", "A girl with wavy shoulder-length hair and a white flower clip."],
  ["kid-08", "A boy with curly fluffy hair and freckles across his nose."],
  ["kid-09", "A girl with round glasses and twin low pigtails, holding a tiny book."],
  ["kid-10", "A boy with a neat side parting, calm and polite expression."],
  ["kid-11", "A girl with twin high buns and a wide joyful laugh."],
  ["kid-12", "A boy with slightly long fringe covering one eyebrow, shy gentle smile."],
];

const SPOTS = [
  ["spot-attendance", "A single cheerful object study: an open Vietnamese class attendance register notebook lying flat, with a row of small hand-drawn tick marks, a pencil resting on top, and one small paper star beside it. Nothing else."],
  ["spot-competition", "A single cheerful object study: a small golden trophy cup with a ribbon, three paper stars floating around it, and a tiny pennant flag. Nothing else."],
  ["spot-care", "A single gentle scene: a Vietnamese teacher's hand offering a small paper heart to a young student's hand, seen close up, with two tiny leaves nearby. Warm and caring. Nothing else."],
  ["spot-seating", "A single object study seen from above: a neat classroom seating plan drawn on paper with small wooden desks and chairs arranged in rows, and a tiny teacher's desk at the front. Nothing else."],
  ["spot-parents", "A single object study: a paper envelope with a small handwritten letter peeking out, a smartphone lying beside it, and a tiny paper heart. Nothing else."],
  ["spot-grades", "A single object study: an open gradebook with a neat column of handwritten marks, a fountain pen resting on it, and a small wooden ruler. Nothing else."],
  ["spot-conduct", "A single object study: a small shield-shaped merit badge with a ribbon, a sprig of leaves, and two tiny paper stars. Nothing else."],
  ["spot-meeting", "A single gentle scene: four cute chibi Vietnamese schoolchildren sitting in a small circle on the floor talking happily, seen from slightly above, tiny speech bubbles with no text. Nothing else."],
  ["spot-game", "A single object study: a pair of wooden dice, three colourful board-game tokens and a small spinning top arranged together. Nothing else."],
  ["spot-report", "A single object study: a neat stack of paper reports tied with a ribbon, a printed certificate with a gold seal on top, and a tiny bar chart drawn on the front sheet. Nothing else."],
  ["spot-settings", "A single object study: a small brass key, a tiny wooden name tag and a little cog wheel arranged together. Nothing else."],
  ["spot-alert", "A single object study: a small hand-drawn bell with a tiny red ribbon and two soft motion marks beside it. Nothing else."],
  ["spot-students", "A single gentle scene: five cute chibi Vietnamese schoolchildren standing in a row shoulder to shoulder, smiling and waving, full body, small. Nothing else."],
  ["spot-logbook", "A single object study: a thick school logbook standing slightly open with a ribbon bookmark, a wooden stamp and an ink pad beside it. Nothing else."],
  ["spot-fund", "A single object study: a small cloth money pouch with a drawstring, three coins and a folded receipt beside it. Nothing else."],
  ["spot-ranking", "A single object study: a rosette award ribbon, a small laurel wreath and a folded certificate arranged together. Nothing else."],
];

const JOBS = [
  {
    key: "hero-classroom",
    size: "1536x1024",
    recipe: "hero",
    prompt:
      "A Vietnamese secondary school classroom scene. A young Vietnamese female homeroom teacher in a soft blouse " +
      "stands smiling beside a green chalkboard, holding a class register notebook. Three Vietnamese students around " +
      "twelve years old in neat white school shirts with red neckerchiefs sit at a wooden desk with books, one raising " +
      "a hand happily. A potted plant and a bright window with sunlight at the right. Cheerful, calm, welcoming. " +
      SCENE_STYLE,
  },
  ...KIDS.map(([key, who]) => ({ key, size: "1024x1024", recipe: "kid", prompt: `${who} ${KID_STYLE}` })),
  ...SPOTS.map(([key, prompt]) => ({ key, size: "1024x1024", recipe: "spot", prompt: `${prompt} ${SCENE_STYLE}` })),
];

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const only = flagValue("--only")?.split(",").map((v) => v.trim()).filter(Boolean);
const force = args.includes("--force");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestImage(prompt, size) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    let text = "";
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${KEY}`,
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          model: MODEL, prompt, n: 1, size,
          quality: "auto", background: "opaque",
          image_detail: "high", output_format: "png",
        }),
        signal: AbortSignal.timeout(300_000),
      });
      text = await response.text();
    } catch (error) {
      console.warn(`  attempt ${attempt} transport: ${error instanceof Error ? error.message : String(error)}`);
      await sleep(4000 * attempt);
      continue;
    }
    // A bad-parameter 400 carries "reset after Ns" too; retrying it just burns
    // five minutes on the same rejection, so bail out before the cooldown check.
    if (/\[400\]/u.test(text)) throw new Error(text.slice(0, 300));
    const cooldown = text.match(/reset after (\d+)s/u);
    if (cooldown) { await sleep((Number(cooldown[1]) + 2) * 1000); continue; }

    const dataLines = text.split("\n").filter((line) => line.startsWith("data: "));
    const last = dataLines.length ? dataLines[dataLines.length - 1].slice(6) : text;
    let payload = null;
    try { payload = JSON.parse(last); } catch { payload = null; }
    const b64 = payload?.data?.[0]?.b64_json;
    if (b64) return Buffer.from(b64, "base64");
    console.warn(`  attempt ${attempt} failed: ${text.slice(0, 200)}`);
    await sleep(4000 * attempt);
  }
  throw new Error("image generation failed after retries");
}

function toWebp(recipe, size, png, webp) {
  if (recipe === "hero") {
    const [w, h] = size.split("x").map(Number);
    const cut = `${png}.cut.png`;
    execFileSync("magick", [
      png, "-alpha", "set", "-fuzz", "9%", "-fill", "none",
      "-draw", "alpha 0,0 floodfill",
      "-draw", `alpha ${w - 1},0 floodfill`,
      "-draw", `alpha 0,${h - 1} floodfill`,
      "-draw", `alpha ${w - 1},${h - 1} floodfill`,
      "-trim", "+repage", cut,
    ]);
    execFileSync("cwebp", ["-quiet", "-q", "90", "-alpha_q", "100", cut, "-o", webp]);
    rmSync(cut, { force: true });
    return;
  }
  // Kids are framed a little above centre so the face, not the collar, fills
  // the round avatar; spots are a plain centre square.
  const crop = recipe === "kid"
    ? ["-gravity", "center", "-crop", "940x940+0-30", "+repage", "-resize", "320x320"]
    : ["-gravity", "center", "-resize", "400x400^", "-extent", "400x400"];
  execFileSync("magick", [png, ...crop, "-quality", "90", webp]);
}

mkdirSync(OUT, { recursive: true });
mkdirSync(TMP, { recursive: true });

for (const job of JOBS) {
  if (only && !only.includes(job.key)) continue;
  const webp = join(OUT, `${job.key}.webp`);
  if (existsSync(webp) && !force) { console.log(`skip ${job.key}`); continue; }
  console.log(`→ ${job.key} (${job.size})`);
  const png = join(TMP, `${job.key}.png`);
  writeFileSync(png, await requestImage(job.prompt, job.size));
  toWebp(job.recipe, job.size, png, webp);
  rmSync(png, { force: true });
  console.log(`  saved ${webp}`);
}
rmSync(TMP, { recursive: true, force: true });
console.log("done");
