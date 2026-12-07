// Offline generator for preschool plan illustrations (never used at runtime).
// Usage: PRESCHOOL_IMAGE_API_KEY=... node scripts/preschool-illustrations/generate.mjs [--only a,b] [--out dir] [--force]
// Requires `cwebp` on PATH. The API key is only read from the environment.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const API_URL = process.env.PRESCHOOL_IMAGE_API_URL ?? "http://localhost:20128/v1/images/generations";
const MODEL = process.env.PRESCHOOL_IMAGE_MODEL ?? "cx/gpt-image-2.5";
const STYLE = "Cute cartoon illustration for Vietnamese preschool children, soft rounded shapes, warm pastel colors, clean dark outline, single centered subject, plain solid warm cream background (#FFF6E8), no text, no letters, no logo, no watermark.";

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const only = flag("--only")?.split(",").map((value) => value.trim()).filter(Boolean);
const outDir = flag("--out") ?? join(ROOT, "apps/web/public/preschool/illustrations");
const force = args.includes("--force");
const apiKey = process.env.PRESCHOOL_IMAGE_API_KEY;
if (!apiKey) {
  console.error("PRESCHOOL_IMAGE_API_KEY is required");
  process.exit(1);
}

function loadRegistry() {
  const source = readFileSync(join(ROOT, "packages/ai-contracts/src/preschool-illustrations.ts"), "utf8");
  return [...source.matchAll(/\{ key: "([a-z0-9-]+)", label: "([^"]+)", category: "([a-z]+)", prompt: "([^"]+)" \}/gu)]
    .map(([, key, label, category, prompt]) => ({ key, label, category, prompt }));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestImage(prompt) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    let text = "";
    try {
      const response = await fetch(API_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, accept: "text/event-stream" },
        body: JSON.stringify({ model: MODEL, prompt, n: 1, size: "1024x1024", quality: "auto", background: "opaque", image_detail: "high", output_format: "png" }),
        signal: AbortSignal.timeout(300_000),
      });
      text = await response.text();
    } catch (error) {
      console.warn(`attempt ${attempt} transport error: ${error instanceof Error ? error.message : String(error)}`);
      await sleep(5_000 * attempt);
      continue;
    }
    const cooldown = text.match(/reset after (\d+)s/u);
    if (cooldown) {
      await sleep((Number(cooldown[1]) + 2) * 1000);
      continue;
    }
    const dataLines = text.split("\n").filter((line) => line.startsWith("data: "));
    const last = dataLines.length ? dataLines[dataLines.length - 1].slice(6) : text;
    let payload = null;
    try { payload = JSON.parse(last); } catch { payload = null; }
    const b64 = payload?.data?.[0]?.b64_json;
    if (b64) return Buffer.from(b64, "base64");
    console.warn(`attempt ${attempt} failed: ${text.slice(0, 200)}`);
    await sleep(5_000 * attempt);
  }
  throw new Error("image generation failed after retries");
}

mkdirSync(outDir, { recursive: true });
const registry = loadRegistry().filter((item) => !only || only.includes(item.key));
if (!registry.length) {
  console.error("no matching illustration keys");
  process.exit(1);
}
let failures = 0;
for (const item of registry) {
  const target = join(outDir, `${item.key}.webp`);
  if (existsSync(target) && !force) {
    console.log(`skip ${item.key}`);
    continue;
  }
  const started = Date.now();
  try {
    const png = await requestImage(`${item.prompt}. ${STYLE}`);
    const tmp = join(tmpdir(), `preschool-${item.key}-${process.pid}.png`);
    writeFileSync(tmp, png);
    execFileSync("cwebp", ["-quiet", "-q", "82", "-resize", "512", "512", tmp, "-o", target]);
    rmSync(tmp);
    console.log(`ok ${item.key} (${Math.round((Date.now() - started) / 1000)}s)`);
  } catch (error) {
    failures += 1;
    console.error(`fail ${item.key}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
process.exit(failures ? 1 : 0);
