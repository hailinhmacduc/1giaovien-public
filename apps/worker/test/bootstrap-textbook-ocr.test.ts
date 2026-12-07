import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore The bootstrap is plain ESM so Node can run it during Railway builds.
import { VIE_TRAINEDDATA, installVerifiedArtifact, verifyTextbookOcrModel } from "../../../scripts/bootstrap-textbook-ocr.mjs";

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "bootstrap-textbook-ocr-test-"));
}

describe("textbook OCR model bootstrap", () => {
  it("writes a verified model from a streaming response without requiring arrayBuffer", async () => {
    const root = await makeRoot();
    const target = join(root, "vie.traineddata");
    const valid = Buffer.from("streamed verified fixture");
    const artifact = { url: "https://example.test/vie.traineddata", bytes: valid.byteLength, sha256: sha256(valid) };
    const response = {
      ok: true,
      status: 200,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(valid.subarray(0, 8));
          controller.enqueue(valid.subarray(8));
          controller.close();
        },
      }),
    };

    await installVerifiedArtifact({ target, artifact, fetchImpl: async () => response });
    await expect(readFile(target)).resolves.toEqual(valid);
    await rm(root, { recursive: true, force: true });
  });

  it("rejects an oversized stream before committing an artifact", async () => {
    const root = await makeRoot();
    const target = join(root, "vie.traineddata");
    const valid = Buffer.from("small model");
    const artifact = { url: "https://example.test/vie.traineddata", bytes: valid.byteLength, sha256: sha256(valid) };
    const response = {
      ok: true,
      status: 200,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Buffer.concat([valid, Buffer.from("extra")]));
          controller.close();
        },
      }),
    };

    await expect(installVerifiedArtifact({ target, artifact, fetchImpl: async () => response })).rejects.toThrow("model download exceeds pinned size");
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    await rm(root, { recursive: true, force: true });
  });

  it("atomically installs a verified artifact and reuses it without replacing its bytes", async () => {
    const root = await makeRoot();
    const target = join(root, "vie.traineddata");
    const valid = Buffer.from("verified fixture");
    const artifact = { url: "https://example.test/vie.traineddata", bytes: valid.byteLength, sha256: sha256(valid) };

    await installVerifiedArtifact({ target, artifact, fetchImpl: async () => new Response(valid) });
    await installVerifiedArtifact({ target, artifact, fetchImpl: async () => new Response(Buffer.from("invalid download")) });

    await expect(readFile(target)).resolves.toEqual(valid);
    await rm(root, { recursive: true, force: true });
  });

  it("rejects mismatched downloaded bytes without creating an artifact", async () => {
    const root = await makeRoot();
    const target = join(root, "vie.traineddata");
    const valid = Buffer.from("expected model");
    const artifact = { url: "https://example.test/vie.traineddata", bytes: valid.byteLength, sha256: sha256(valid) };

    await expect(installVerifiedArtifact({ target, artifact, fetchImpl: async () => new Response(Buffer.from("wrong")) }))
      .rejects.toThrow("model verification failed");
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    await rm(root, { recursive: true, force: true });
  });

  it("rejects an on-disk Vietnamese model with the pinned SHA mismatch", async () => {
    const root = await makeRoot();
    const target = join(root, "vie.traineddata");
    await writeFile(target, Buffer.alloc(VIE_TRAINEDDATA.bytes));

    await expect(verifyTextbookOcrModel(target)).rejects.toThrow("model verification failed");
    expect(VIE_TRAINEDDATA).toMatchObject({
      url: "https://github.com/tesseract-ocr/tessdata_fast/raw/main/vie.traineddata",
      bytes: 531275,
      sha256: "79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1",
    });
    await rm(root, { recursive: true, force: true });
  });
});
