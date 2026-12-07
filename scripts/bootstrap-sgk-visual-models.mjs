import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODELSCOPE_BASE = "https://www.modelscope.cn/api/v1/models/greatv/oar-ocr/repo?Revision=master&FilePath=";

export const SGK_VISUAL_ARTIFACTS = Object.freeze({
  layout: Object.freeze({
    filename: "pp-doclayout-s.onnx",
    url: `${MODELSCOPE_BASE}pp-doclayout-s.onnx`,
    bytes: 4_914_918,
    sha256: "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb",
  }),
  formulaModel: Object.freeze({
    filename: "pp-formulanet-s.onnx",
    url: `${MODELSCOPE_BASE}pp-formulanet-s.onnx`,
    bytes: 231_878_904,
    sha256: "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc",
  }),
  formulaTokenizer: Object.freeze({
    filename: "pp-formulanet-tokenizer.json",
    url: `${MODELSCOPE_BASE}pp-formulanet-tokenizer.json`,
    bytes: 2_140_014,
    sha256: "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2",
  }),
});

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultTargetDir = resolve(repositoryRoot, "apps/worker/.ocr-models/sgk-visual");
const pinnedArtifacts = new Set(Object.values(SGK_VISUAL_ARTIFACTS));
const DEFAULT_REQUEST_TIMEOUT_MS = 30 * 60 * 1_000;
const DEFAULT_INACTIVITY_TIMEOUT_MS = 30 * 1_000;
const SYSTEM_TIMER_API = Object.freeze({
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (handle) => clearTimeout(handle),
});

export function selectSgkVisualArtifacts({ withFormula = false } = {}) {
  return withFormula
    ? [SGK_VISUAL_ARTIFACTS.layout, SGK_VISUAL_ARTIFACTS.formulaModel, SGK_VISUAL_ARTIFACTS.formulaTokenizer]
    : [SGK_VISUAL_ARTIFACTS.layout];
}

function validateTimeout(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
}

function abortMessage(signal) {
  return signal.reason instanceof Error ? signal.reason.message : "model download aborted";
}

async function abortable(promise, signal) {
  if (signal.aborted) throw new Error(abortMessage(signal));
  return new Promise((resolvePromise, rejectPromise) => {
    const abort = () => rejectPromise(new Error(abortMessage(signal)));
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(promise).then(resolvePromise, rejectPromise).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

function downloadAbortScope(callerSignal, requestTimeoutMs, timerApi) {
  const controller = new AbortController();
  const callerAbort = () => {
    if (!controller.signal.aborted) controller.abort(new Error("model download aborted"));
  };
  if (callerSignal?.aborted) callerAbort();
  else callerSignal?.addEventListener("abort", callerAbort, { once: true });
  const deadline = timerApi.setTimeout(() => {
    if (!controller.signal.aborted) controller.abort(new Error("model download deadline exceeded"));
  }, requestTimeoutMs);
  return {
    controller,
    dispose() {
      timerApi.clearTimeout(deadline);
      callerSignal?.removeEventListener("abort", callerAbort);
    },
  };
}

async function readWithInactivityDeadline(reader, signal, inactivityTimeoutMs, timerApi) {
  const read = reader.read();
  read.catch(() => {});
  let inactivity;
  const inactive = new Promise((_, rejectPromise) => {
    inactivity = timerApi.setTimeout(
      () => rejectPromise(new Error("model download inactive")),
      inactivityTimeoutMs,
    );
  });
  try {
    return await abortable(Promise.race([read, inactive]), signal);
  } finally {
    timerApi.clearTimeout(inactivity);
  }
}

async function installPinnedVisualArtifact({
  target,
  artifact,
  fetchImpl,
  callerSignal,
  requestTimeoutMs,
  inactivityTimeoutMs,
  timerApi,
  verifyArtifactImpl,
}) {
  if (!pinnedArtifacts.has(artifact)) throw new Error("artifact is not in the pinned SGK allowlist");
  try {
    await verifyArtifactImpl(target, artifact);
    return { reused: true, target };
  } catch {
    // An invalid existing artifact remains in place until replacement bytes verify.
  }

  const scope = downloadAbortScope(callerSignal, requestTimeoutMs, timerApi);
  try {
    if (scope.controller.signal.aborted) {
      throw new Error(abortMessage(scope.controller.signal));
    }
    const response = await abortable(
      fetchImpl(artifact.url, { signal: scope.controller.signal }),
      scope.controller.signal,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`model download failed: ${response.status}`);
    }
    await commitVerifiedVisualResponse({
      target,
      response,
      verification: artifact,
      signal: scope.controller.signal,
      inactivityTimeoutMs,
      timerApi,
    });
    return { reused: false, target };
  } finally {
    scope.dispose();
  }
}

export async function bootstrapSgkVisualModels({
  targetDir = defaultTargetDir,
  withFormula = false,
  fetchImpl = fetch,
  signal,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
  timerApi = SYSTEM_TIMER_API,
  verifyArtifactImpl = verifyVisualArtifact,
} = {}) {
  if (!isAbsolute(targetDir)) throw new Error("target directory must be absolute");
  validateTimeout(requestTimeoutMs, "request timeout");
  validateTimeout(inactivityTimeoutMs, "inactivity timeout");
  const installed = [];
  for (const artifact of selectSgkVisualArtifacts({ withFormula })) {
    installed.push(await installPinnedVisualArtifact({
      target: join(targetDir, artifact.filename),
      artifact,
      fetchImpl,
      callerSignal: signal,
      requestTimeoutMs,
      inactivityTimeoutMs,
      timerApi,
      verifyArtifactImpl,
    }));
  }
  return installed;
}

export async function commitVerifiedVisualResponse({
  target,
  response,
  verification,
  signal = new AbortController().signal,
  inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
  timerApi = SYSTEM_TIMER_API,
}) {
  validateTimeout(inactivityTimeoutMs, "inactivity timeout");
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await streamVerifiedArtifact(
      response,
      temporary,
      verification,
      signal,
      inactivityTimeoutMs,
      timerApi,
    );
    await rename(temporary, target);
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

async function streamVerifiedArtifact(
  response,
  temporary,
  verification,
  signal,
  inactivityTimeoutMs,
  timerApi,
) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("model download failed: response body missing");
  let output;
  const hash = createHash("sha256");
  let byteLength = 0;
  let completed = false;
  try {
    output = await open(temporary, "wx", 0o600);
    for (;;) {
      const { done, value } = await readWithInactivityDeadline(
        reader,
        signal,
        inactivityTimeoutMs,
        timerApi,
      );
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error("model download failed: invalid response chunk");
      byteLength += value.byteLength;
      if (byteLength > verification.bytes) throw new Error("model download exceeds pinned size");
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) {
        const { bytesWritten } = await output.write(value, offset, value.byteLength - offset);
        if (bytesWritten === 0) throw new Error("model download failed: unable to write model");
        offset += bytesWritten;
      }
    }
    if (byteLength !== verification.bytes) {
      throw new Error(`model verification failed: expected ${verification.bytes} bytes`);
    }
    if (hash.digest("hex") !== verification.sha256) {
      throw new Error("model verification failed: SHA-256 mismatch");
    }
    completed = true;
  } finally {
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
    await output?.close();
  }
}

export async function hashOpenVisualArtifact(handle, verification) {
  if (
    !Number.isSafeInteger(verification.bytes)
    || verification.bytes < 0
    || verification.bytes >= Number.MAX_SAFE_INTEGER
  ) {
    throw new Error("model verification failed: invalid expected byte length");
  }
  const readLimit = verification.bytes + 1;
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, readLimit || 1));
  const hash = createHash("sha256");
  let byteLength = 0;
  while (byteLength < readLimit) {
    const remaining = readLimit - byteLength;
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(buffer.byteLength, remaining),
      byteLength,
    );
    if (bytesRead === 0) break;
    byteLength += bytesRead;
    if (byteLength > verification.bytes) {
      throw new Error(`model verification failed: expected ${verification.bytes} bytes`);
    }
    hash.update(buffer.subarray(0, bytesRead));
  }
  if (byteLength !== verification.bytes) {
    throw new Error(`model verification failed: expected ${verification.bytes} bytes`);
  }
  if (hash.digest("hex") !== verification.sha256) {
    throw new Error("model verification failed: SHA-256 mismatch");
  }
}

export async function verifyVisualArtifact(path, verification) {
  let handle;
  try {
    handle = await open(path, "r");
  } catch {
    throw new Error("model verification failed: file missing");
  }
  try {
    const details = await handle.stat();
    if (!details.isFile() || details.size !== verification.bytes) {
      throw new Error(`model verification failed: expected ${verification.bytes} bytes`);
    }
    await hashOpenVisualArtifact(handle, verification);
  } finally {
    await handle.close();
  }
}

function usage() {
  return [
    "Usage: node scripts/bootstrap-sgk-visual-models.mjs [options]",
    "",
    "Options:",
    "  --target-dir <absolute-path>  Install into an explicit local directory",
    "  --with-formula                Also install FormulaNet and its tokenizer",
    "  --help                        Show this help",
  ].join("\n");
}

function parseCliArgs(argv) {
  let targetDir = defaultTargetDir;
  let withFormula = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--with-formula") {
      withFormula = true;
      continue;
    }
    if (argument === "--target-dir") {
      const value = argv[index + 1];
      if (!value) throw new Error("missing value for --target-dir");
      targetDir = value;
      index += 1;
      continue;
    }
    if (argument === "--help" || argument === "-h") return { help: true };
    throw new Error(`unknown argument: ${argument}`);
  }
  return { help: false, targetDir, withFormula };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    if (options.help) {
      console.info(usage());
    } else {
      const installed = await bootstrapSgkVisualModels(options);
      for (const artifact of installed) {
        console.info(`SGK visual model ${artifact.reused ? "reused" : "installed"}: ${artifact.target}`);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
