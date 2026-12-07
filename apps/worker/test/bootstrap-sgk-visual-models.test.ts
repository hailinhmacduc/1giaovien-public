import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { appendFile, mkdtemp, open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
// @ts-ignore The bootstrap is plain ESM so operators can run it directly with Node.
import * as bootstrapModule from "../../../scripts/bootstrap-sgk-visual-models.mjs";

const {
  SGK_VISUAL_ARTIFACTS,
  bootstrapSgkVisualModels,
  commitVerifiedVisualResponse,
  hashOpenVisualArtifact,
  selectSgkVisualArtifacts,
  verifyVisualArtifact,
} = bootstrapModule;

const execFileAsync = promisify(execFile);

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "bootstrap-sgk-visual-models-test-"));
}

function makeManualTimers() {
  let nextHandle = 1;
  const scheduled = new Map<number, { callback: () => void; delay: number }>();
  const waiters: Array<{ count: number; resolve: () => void }> = [];
  const notify = () => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (waiter && scheduled.size >= waiter.count) {
        waiters.splice(index, 1)[0]?.resolve();
      }
    }
  };
  return {
    api: {
      setTimeout(callback: () => void, delay: number) {
        const handle = nextHandle;
        nextHandle += 1;
        scheduled.set(handle, { callback, delay });
        notify();
        return handle;
      },
      clearTimeout(handle: number) {
        scheduled.delete(handle);
      },
    },
    async waitForCount(count: number) {
      if (scheduled.size >= count) return;
      await new Promise<void>((resolvePromise) => waiters.push({ count, resolve: resolvePromise }));
    },
    fireDelay(delay: number) {
      const match = [...scheduled].find(([, timer]) => timer.delay === delay);
      if (!match) throw new Error(`no timer registered for ${delay}ms`);
      scheduled.delete(match[0]);
      match[1].callback();
    },
  };
}

describe("SGK visual model bootstrap", () => {
  it("selects only the pinned layout model by default and all pinned formula artifacts when opted in", () => {
    expect(selectSgkVisualArtifacts()).toEqual([SGK_VISUAL_ARTIFACTS.layout]);
    expect(selectSgkVisualArtifacts({ withFormula: true })).toEqual([
      SGK_VISUAL_ARTIFACTS.layout,
      SGK_VISUAL_ARTIFACTS.formulaModel,
      SGK_VISUAL_ARTIFACTS.formulaTokenizer,
    ]);
    expect(SGK_VISUAL_ARTIFACTS).toEqual({
      layout: {
        filename: "pp-doclayout-s.onnx",
        url: "https://www.modelscope.cn/api/v1/models/greatv/oar-ocr/repo?Revision=master&FilePath=pp-doclayout-s.onnx",
        bytes: 4_914_918,
        sha256: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb",
      },
      formulaModel: {
        filename: "pp-formulanet-s.onnx",
        url: "https://www.modelscope.cn/api/v1/models/greatv/oar-ocr/repo?Revision=master&FilePath=pp-formulanet-s.onnx",
        bytes: 231_878_904,
        sha256: "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc",
      },
      formulaTokenizer: {
        filename: "pp-formulanet-tokenizer.json",
        url: "https://www.modelscope.cn/api/v1/models/greatv/oar-ocr/repo?Revision=master&FilePath=pp-formulanet-tokenizer.json",
        bytes: 2_140_014,
        sha256: "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2",
      },
    });
  });

  it("streams and atomically installs a verified artifact", async () => {
    const root = await makeRoot();
    const target = join(root, "layout.onnx");
    const valid = Buffer.from("verified layout fixture");
    const verification = {
      bytes: valid.byteLength,
      sha256: sha256(valid),
    };

    await commitVerifiedVisualResponse({
      target,
      verification,
      response: new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(valid.subarray(0, 5));
          controller.enqueue(valid.subarray(5));
          controller.close();
        },
      })),
    });

    await expect(readFile(target)).resolves.toEqual(valid);
    expect((await readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });

  it("reuses an already verified artifact without consulting the network", async () => {
    const root = await makeRoot();
    const target = join(root, SGK_VISUAL_ARTIFACTS.layout.filename);
    const valid = Buffer.from("already verified");
    const verification = {
      bytes: valid.byteLength,
      sha256: sha256(valid),
    };
    await writeFile(target, valid);

    const fetchImpl = vi.fn(async () => {
      throw new Error("network must not be called");
    });
    const verifyArtifactImpl = vi.fn(
      async (path: string) => verifyVisualArtifact(path, verification),
    );

    const installed = await bootstrapSgkVisualModels({
      targetDir: root,
      fetchImpl,
      verifyArtifactImpl,
    });

    expect(installed).toEqual([{ reused: true, target }]);
    expect(verifyArtifactImpl).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(readFile(target)).resolves.toEqual(valid);
    await rm(root, { recursive: true, force: true });
  });

  it("rejects wrong byte length and SHA without committing downloaded bytes", async () => {
    const root = await makeRoot();
    const target = join(root, "layout.onnx");
    const valid = Buffer.from("expected bytes");
    const verification = {
      bytes: valid.byteLength,
      sha256: sha256(valid),
    };

    let oversizedCancelled = false;
    await expect(commitVerifiedVisualResponse({
      target,
      verification,
      response: new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Buffer.concat([valid, Buffer.from("extra")]));
        },
        cancel() {
          oversizedCancelled = true;
        },
      })),
    })).rejects.toThrow("model download exceeds pinned size");
    expect(oversizedCancelled).toBe(true);
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });

    await expect(commitVerifiedVisualResponse({
      target,
      verification,
      response: new Response(Buffer.alloc(valid.byteLength, 1)),
    })).rejects.toThrow("SHA-256 mismatch");
    await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
    await rm(root, { recursive: true, force: true });
  });

  it("downloads FormulaNet only with the explicit option", async () => {
    const selectedWithoutFormula = selectSgkVisualArtifacts().map((artifact: { filename: string }) => artifact.filename);
    const selectedWithFormula = selectSgkVisualArtifacts({ withFormula: true }).map(
      (artifact: { filename: string }) => artifact.filename,
    );

    expect(selectedWithoutFormula).toEqual(["pp-doclayout-s.onnx"]);
    expect(selectedWithFormula).toEqual([
      "pp-doclayout-s.onnx",
      "pp-formulanet-s.onnx",
      "pp-formulanet-tokenizer.json",
    ]);
  });

  it("rejects unlisted URL and artifact arguments before any bootstrap", async () => {
    const script = resolve(process.cwd(), "scripts/bootstrap-sgk-visual-models.mjs");
    await expect(execFileAsync(process.execPath, [script, "--url", "https://example.test/unlisted.onnx"], {
      timeout: 5_000,
    })).rejects.toMatchObject({
      stderr: expect.stringContaining("unknown argument: --url"),
    });
  });

  it("rejects a relative target directory", async () => {
    await expect(bootstrapSgkVisualModels({ targetDir: "relative/models" })).rejects.toThrow(
      "target directory must be absolute",
    );
  });

  it("aborts a request that exceeds the whole-fetch deadline", async () => {
    const root = await makeRoot();
    const timers = makeManualTimers();
    let fetchSignal: AbortSignal | undefined;
    try {
      const pending = bootstrapSgkVisualModels({
        targetDir: root,
        requestTimeoutMs: 50,
        timerApi: timers.api,
        fetchImpl: (_input: RequestInfo | URL, init?: RequestInit) => {
          fetchSignal = init?.signal ?? undefined;
          return new Promise<Response>(() => {});
        },
      });
      const assertion = expect(pending).rejects.toThrow("model download deadline exceeded");

      await timers.waitForCount(1);
      timers.fireDelay(50);
      await assertion;

      expect(fetchSignal?.aborted).toBe(true);
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("cancels an inactive response stream and removes temporary bytes", async () => {
    const root = await makeRoot();
    const timers = makeManualTimers();
    let cancelled = false;
    try {
      const pending = bootstrapSgkVisualModels({
        targetDir: root,
        requestTimeoutMs: 5_000,
        inactivityTimeoutMs: 40,
        timerApi: timers.api,
        fetchImpl: async () => new Response(new ReadableStream<Uint8Array>({
          start() {},
          cancel() {
            cancelled = true;
          },
        })),
      });
      const assertion = expect(pending).rejects.toThrow("model download inactive");

      await timers.waitForCount(2);
      timers.fireDelay(40);
      await assertion;

      expect(cancelled).toBe(true);
      expect((await readdir(root)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("propagates caller cancellation into the pinned fetch", async () => {
    const root = await makeRoot();
    const controller = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    let markFetchStarted: (() => void) | undefined;
    const fetchStarted = new Promise<void>((resolvePromise) => {
      markFetchStarted = resolvePromise;
    });
    const pending = bootstrapSgkVisualModels({
      targetDir: root,
      signal: controller.signal,
      fetchImpl: (_input: RequestInfo | URL, init?: RequestInit) => {
        fetchSignal = init?.signal ?? undefined;
        markFetchStarted?.();
        return new Promise<Response>(() => {});
      },
    });

    await fetchStarted;
    controller.abort();

    await expect(pending).rejects.toThrow("model download aborted");
    expect(fetchSignal?.aborted).toBe(true);
    await rm(root, { recursive: true, force: true });
  });

  it("does not construct a fetch promise when the caller signal is already aborted", async () => {
    const root = await makeRoot();
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn(async () => {
      throw new Error("pre-aborted fetch must never be constructed");
    });

    await expect(bootstrapSgkVisualModels({
      targetDir: root,
      signal: controller.signal,
      fetchImpl,
    })).rejects.toThrow("model download aborted");
    await Promise.resolve();

    expect(fetchImpl).not.toHaveBeenCalled();
    await rm(root, { recursive: true, force: true });
  });

  it("rejects growth after the verification stat through an expected-bytes-plus-one read", async () => {
    const root = await makeRoot();
    const target = join(root, "growing.onnx");
    const valid = Buffer.from("verified before append");
    const verification = { bytes: valid.byteLength, sha256: sha256(valid) };
    await writeFile(target, valid);
    const handle = await open(target, "r");
    try {
      const before = await handle.stat();
      expect(before.size).toBe(verification.bytes);
      await appendFile(target, Buffer.from("concurrent append"));

      await expect(hashOpenVisualArtifact(handle, verification)).rejects.toThrow(
        `model verification failed: expected ${verification.bytes} bytes`,
      );
    } finally {
      await handle.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
