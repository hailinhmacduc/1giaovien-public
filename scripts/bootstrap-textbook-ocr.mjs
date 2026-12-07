import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VIE_TRAINEDDATA = Object.freeze({
  url: "https://github.com/tesseract-ocr/tessdata_fast/raw/main/vie.traineddata",
  bytes: 531_275,
  sha256: "79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1",
});

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultTarget = resolve(repositoryRoot, "apps/worker/.ocr-models/tessdata-fast/vie.traineddata");

export async function verifyTextbookOcrModel(path) {
  return verifyArtifact(path, VIE_TRAINEDDATA);
}

export async function installVerifiedArtifact({ target, artifact, fetchImpl = fetch }) {
  try {
    await verifyArtifact(target, artifact);
    return { reused: true, target };
  } catch {
    // The existing file is never replaced until downloaded bytes have passed verification.
  }

  const response = await fetchImpl(artifact.url);
  if (!response.ok) throw new Error(`model download failed: ${response.status}`);
  const temporary = `${target}.${randomUUID()}.tmp`;
  await mkdir(dirname(target), { recursive: true });
  try {
    await streamVerifiedArtifact(response, temporary, artifact);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
  return { reused: false, target };
}

async function streamVerifiedArtifact(response, temporary, artifact) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("model download failed: response body missing");
  const output = await open(temporary, "wx", 0o600);
  const hash = createHash("sha256");
  let byteLength = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error("model download failed: invalid response chunk");
      byteLength += value.byteLength;
      if (byteLength > artifact.bytes) throw new Error("model download exceeds pinned size");
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) {
        const { bytesWritten } = await output.write(value, offset, value.byteLength - offset);
        if (bytesWritten === 0) throw new Error("model download failed: unable to write model");
        offset += bytesWritten;
      }
    }
    if (byteLength !== artifact.bytes) throw new Error(`model verification failed: expected ${artifact.bytes} bytes`);
    if (hash.digest("hex") !== artifact.sha256) throw new Error("model verification failed: SHA-256 mismatch");
  } finally {
    reader.releaseLock();
    await output.close();
  }
}

export async function bootstrapTextbookOcr({ target = defaultTarget, fetchImpl = fetch } = {}) {
  return installVerifiedArtifact({ target, artifact: VIE_TRAINEDDATA, fetchImpl });
}

async function verifyArtifact(path, artifact) {
  let details;
  try {
    details = await stat(path);
  } catch {
    throw new Error("model verification failed: file missing");
  }
  if (details.size !== artifact.bytes) {
    throw new Error(`model verification failed: expected ${artifact.bytes} bytes`);
  }
  const sha256 = createHash("sha256").update(await readFile(path)).digest("hex");
  if (sha256 !== artifact.sha256) {
    throw new Error("model verification failed: SHA-256 mismatch");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  bootstrapTextbookOcr().then(
    ({ reused, target }) => console.info(`textbook OCR model ${reused ? "reused" : "installed"}: ${target}`),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
