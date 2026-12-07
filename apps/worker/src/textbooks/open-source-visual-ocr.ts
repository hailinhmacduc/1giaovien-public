import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

export const LAYOUT_MODEL_SHA256 = "c2336493a0a13cd9b9b457ca68aea370b327c362a4a7da4917c2bba96029bceb";
export const FORMULA_MODEL_SHA256 = "0ee32c7bfbd9e586364f89f71860476ccb5334e35674a61f3df5e0553d6a6dcc";
export const FORMULA_TOKENIZER_SHA256 = "2811d82701ec97c192fa256aa2b4516929373870ae660326cc5b1dc879b95ff2";

export const OPEN_SOURCE_VISUAL_LIMITS = Object.freeze({
  maxAssets: 128,
  maxAssetTextBytes: 16 * 1024,
  maxInputBytes: 64 * 1024 * 1024,
  maxStderrBytes: 64 * 1024,
  maxStdoutBytes: 2 * 1024 * 1024,
  timeoutMs: 5 * 60 * 1000,
  maxPngDimension: 8_192,
});

const ROOT_KEYS = [
  "assets",
  "engine",
  "engineVersion",
  "formulaModelSha256",
  "formulaTokenizerSha256",
  "formulaCrop",
  "inferenceMode",
  "inputPngSha256",
  "layoutModelSha256",
  "pipelineVariant",
  "status",
  "version",
] as const;
const ASSET_KEYS = ["assetType", "bbox", "confidence", "text"] as const;
const BOX_KEYS = ["height", "width", "x", "y"] as const;
const FORMULA_CROP_KEYS = ["bbox", "rgbSha256"] as const;
const PERSISTED_ASSET_KEYS = ["assetType", "bbox", "confidence", "contentHash", "modelHashes", "provenance", "text"] as const;
const PERSISTED_PROVENANCE_KEYS = [
  "engine",
  "engineVersion",
  "formulaCrop",
  "inferenceMode",
  "inputPngSha256",
  "pipelineVariant",
  "sourcePageContentHash",
  "version",
] as const;
const ASSET_TYPES = new Set<OpenSourceVisualAssetType>(["formula", "image", "table", "diagram"]);
const PERSISTED_ASSET_ENVELOPE_VERSION = "asset-v2";
const ZERO_HASH = "0".repeat(64);

export type OpenSourceVisualAssetType = "formula" | "image" | "table" | "diagram";

export type OpenSourceVisualAsset = {
  assetType: OpenSourceVisualAssetType;
  text: string;
  confidence: number;
  bbox: { x: number; y: number; width: number; height: number };
};

export type OpenSourceFormulaCrop = {
  bbox: { x: number; y: number; width: number; height: number };
  rgbSha256: string;
};

export type OpenSourceVisualResult = {
  version: "sgk-open-source-visual-v1";
  engine: "oar-ocr";
  engineVersion: "0.9.0";
  layoutModelSha256: string;
  formulaModelSha256: string | null;
  formulaTokenizerSha256: string | null;
  inferenceMode: "page" | "formula_crop";
  pipelineVariant: "structure" | "layout_only_table_fallback" | "formula_crop" | "adapter_output_unresolved";
  inputPngSha256: string;
  formulaCrop: OpenSourceFormulaCrop | null;
  status: "complete" | "unresolved";
  assets: OpenSourceVisualAsset[];
};

export type PersistedOpenSourceVisualAsset = OpenSourceVisualAsset & {
  modelHashes: {
    layout: string;
    formula?: string;
    formulaTokenizer?: string;
  };
  provenance: {
    version: OpenSourceVisualResult["version"];
    engine: OpenSourceVisualResult["engine"];
    engineVersion: OpenSourceVisualResult["engineVersion"];
    inferenceMode: OpenSourceVisualResult["inferenceMode"];
    pipelineVariant: OpenSourceVisualResult["pipelineVariant"];
    inputPngSha256: string;
    sourcePageContentHash: string;
    formulaCrop: OpenSourceFormulaCrop | null;
  };
  contentHash: string;
};

export type OpenSourceVisualOcrErrorCode =
  | "open_source_visual_aborted"
  | "open_source_visual_output_invalid"
  | "open_source_visual_path_invalid"
  | "open_source_visual_process_failed"
  | "open_source_visual_source_stale"
  | "open_source_visual_stderr_too_large"
  | "open_source_visual_stdout_too_large"
  | "open_source_visual_timeout"
  | "open_source_visual_persist_conflict"
  | "source_image_hash_mismatch"
  | "source_image_too_large";

export class OpenSourceVisualOcrError extends Error {
  constructor(readonly code: OpenSourceVisualOcrErrorCode) {
    super(code);
    this.name = "OpenSourceVisualOcrError";
  }
}

export interface OpenSourceExecFileOptions {
  maxBuffer: number;
  signal?: AbortSignal;
  timeout: number;
}

export type OpenSourceExecFile = (
  command: string,
  args: string[],
  options: OpenSourceExecFileOptions,
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;

export interface OpenSourceVisualOcrAdapterOptions {
  sidecarPath: string;
  layoutModelPath: string;
  formulaModelPath?: string;
  formulaTokenizerPath?: string;
  execFile?: OpenSourceExecFile;
  tempRoot?: string;
}

export interface OpenSourceVisualExtractionInput {
  image: Buffer;
  sourceRenderedImageSha256: string;
  formulaCrop?: OpenSourceFormulaCrop;
  signal?: AbortSignal;
}

export interface OpenSourceVisualOcrAdapter {
  extract(input: OpenSourceVisualExtractionInput): Promise<OpenSourceVisualResult>;
}

type RequiredAdapterOptions = {
  sidecarPath: string;
  layoutModelPath: string;
  formulaModelPath?: string;
  formulaTokenizerPath?: string;
  execFile: OpenSourceExecFile;
  tempRoot: string;
};

export function createOpenSourceVisualOcrAdapter(options: OpenSourceVisualOcrAdapterOptions): OpenSourceVisualOcrAdapter {
  validatePaths(options);
  return new SerializedOpenSourceVisualOcrAdapter({
    ...options,
    execFile: options.execFile ?? defaultExecFile,
    tempRoot: options.tempRoot ?? tmpdir(),
  });
}

class SerializedOpenSourceVisualOcrAdapter implements OpenSourceVisualOcrAdapter {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly options: RequiredAdapterOptions) {}

  extract(input: OpenSourceVisualExtractionInput): Promise<OpenSourceVisualResult> {
    if (input.signal?.aborted) return Promise.reject(new OpenSourceVisualOcrError("open_source_visual_aborted"));
    const extraction = this.queue.then(() => this.extractOne(input));
    this.queue = extraction.then(() => undefined, () => undefined);
    return extraction;
  }

  private async extractOne(input: OpenSourceVisualExtractionInput): Promise<OpenSourceVisualResult> {
    if (input.signal?.aborted) throw new OpenSourceVisualOcrError("open_source_visual_aborted");
    if (input.image.byteLength > OPEN_SOURCE_VISUAL_LIMITS.maxInputBytes) {
      throw new OpenSourceVisualOcrError("source_image_too_large");
    }
    if (!isSha256(input.sourceRenderedImageSha256)
      || sha256(input.image) !== input.sourceRenderedImageSha256) {
      throw new OpenSourceVisualOcrError("source_image_hash_mismatch");
    }
    const formulaCrop = input.formulaCrop ?? null;
    if ((formulaCrop !== null && !isValidFormulaCrop(formulaCrop))
      || (formulaCrop !== null && !this.options.formulaModelPath)) {
      throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
    }

    const directory = await mkdtemp(join(this.options.tempRoot, "sgk-open-source-visual-"));
    await chmod(directory, 0o700);
    const inputPath = join(directory, "page.png");
    try {
      await writeFile(inputPath, input.image, { mode: 0o600 });
      const args = [
        "--input", inputPath,
        "--expected-input-sha256", input.sourceRenderedImageSha256,
        "--layout-model", this.options.layoutModelPath,
      ];
      if (this.options.formulaModelPath && this.options.formulaTokenizerPath) {
        args.push("--formula-model", this.options.formulaModelPath, "--formula-tokenizer", this.options.formulaTokenizerPath);
      }
      if (formulaCrop !== null) {
        args.push(
          "--formula-crop-bbox",
          `${formulaCrop.bbox.x},${formulaCrop.bbox.y},${formulaCrop.bbox.width},${formulaCrop.bbox.height}`,
          "--formula-crop-rgb-sha256",
          formulaCrop.rgbSha256,
        );
      }

      let processResult: { stdout: string | Buffer; stderr: string | Buffer };
      try {
        processResult = await this.options.execFile(this.options.sidecarPath, args, {
          maxBuffer: OPEN_SOURCE_VISUAL_LIMITS.maxStdoutBytes,
          signal: input.signal,
          timeout: OPEN_SOURCE_VISUAL_LIMITS.timeoutMs,
        });
      } catch (error) {
        if (input.signal?.aborted || isAbortError(error)) {
          throw new OpenSourceVisualOcrError("open_source_visual_aborted");
        }
        if (isTimeoutError(error)) throw new OpenSourceVisualOcrError("open_source_visual_timeout");
        throw new OpenSourceVisualOcrError("open_source_visual_process_failed");
      }

      if (byteLength(processResult.stdout) > OPEN_SOURCE_VISUAL_LIMITS.maxStdoutBytes) {
        throw new OpenSourceVisualOcrError("open_source_visual_stdout_too_large");
      }
      if (byteLength(processResult.stderr) > OPEN_SOURCE_VISUAL_LIMITS.maxStderrBytes) {
        throw new OpenSourceVisualOcrError("open_source_visual_stderr_too_large");
      }
      const formulaEnabled = Boolean(this.options.formulaModelPath);
      const expectedProvenance: OpenSourceVisualProvenance = {
        inferenceMode: formulaCrop === null ? "page" : "formula_crop",
        inputPngSha256: input.sourceRenderedImageSha256,
        formulaCrop,
      };
      try {
        return parseOpenSourceVisualResult(toUtf8(processResult.stdout), { formulaEnabled, expectedProvenance });
      } catch (error) {
        if (!isMalformedOpenSourceVisualOutput(error)) throw error;
        return unresolvedOpenSourceVisualResult(formulaEnabled, expectedProvenance);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export function parseOpenSourceVisualResult(
  stdout: string,
  options: { formulaEnabled: boolean; expectedProvenance?: OpenSourceVisualProvenance },
): OpenSourceVisualResult {
  if (Buffer.byteLength(stdout, "utf8") > OPEN_SOURCE_VISUAL_LIMITS.maxStdoutBytes) {
    throw new OpenSourceVisualOcrError("open_source_visual_stdout_too_large");
  }
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  if (!isRecord(value) || !hasExactKeys(value, ROOT_KEYS)
    || value.version !== "sgk-open-source-visual-v1"
    || value.engine !== "oar-ocr"
    || value.engineVersion !== "0.9.0"
    || value.layoutModelSha256 !== LAYOUT_MODEL_SHA256
    || value.formulaModelSha256 !== (options.formulaEnabled ? FORMULA_MODEL_SHA256 : null)
    || value.formulaTokenizerSha256 !== (options.formulaEnabled ? FORMULA_TOKENIZER_SHA256 : null)
    || (value.inferenceMode !== "page" && value.inferenceMode !== "formula_crop")
    || (value.pipelineVariant !== "structure"
      && value.pipelineVariant !== "layout_only_table_fallback"
      && value.pipelineVariant !== "formula_crop"
      && value.pipelineVariant !== "adapter_output_unresolved")
    || !isSha256Value(value.inputPngSha256)
    || (value.status !== "complete" && value.status !== "unresolved")
    || !Array.isArray(value.assets)
    || value.assets.length > OPEN_SOURCE_VISUAL_LIMITS.maxAssets
    || (value.status === "unresolved" && value.assets.length !== 0)) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }

  const formulaCrop = parseFormulaCrop(value.formulaCrop);
  const provenance: OpenSourceVisualProvenance = {
    inferenceMode: value.inferenceMode,
    inputPngSha256: value.inputPngSha256,
    formulaCrop,
  };
  if ((provenance.inferenceMode === "page") !== (formulaCrop === null)
    || (value.pipelineVariant === "formula_crop" && provenance.inferenceMode !== "formula_crop")
    || ((value.pipelineVariant === "structure" || value.pipelineVariant === "layout_only_table_fallback")
      && provenance.inferenceMode !== "page")
    || (value.pipelineVariant === "adapter_output_unresolved" && value.status !== "unresolved")
    || (provenance.inferenceMode === "formula_crop" && !options.formulaEnabled)
    || (options.expectedProvenance !== undefined
      && !sameProvenance(provenance, options.expectedProvenance))) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }

  const assets: OpenSourceVisualAsset[] = [];
  for (const candidate of value.assets) {
    if (!isRecord(candidate) || !hasExactKeys(candidate, ASSET_KEYS)
      || typeof candidate.assetType !== "string"
      || !ASSET_TYPES.has(candidate.assetType as OpenSourceVisualAssetType)
      || typeof candidate.text !== "string"
      || Buffer.byteLength(candidate.text, "utf8") === 0
      || Buffer.byteLength(candidate.text, "utf8") > OPEN_SOURCE_VISUAL_LIMITS.maxAssetTextBytes
      || typeof candidate.confidence !== "number"
      || !Number.isFinite(candidate.confidence)
      || candidate.confidence < 0 || candidate.confidence > 1
      || !isValidBox(candidate.bbox)) {
      throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
    }
    const assetType = candidate.assetType as OpenSourceVisualAssetType;
    if ((assetType === "formula" && (!options.formulaEnabled || candidate.text.trim().length === 0))
      || (assetType !== "formula" && candidate.text !== assetType)) {
      throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
    }
    assets.push({
      assetType,
      text: candidate.text,
      confidence: candidate.confidence,
      bbox: candidate.bbox,
    });
  }
  if (provenance.inferenceMode === "formula_crop" && value.status === "complete"
    && (assets.length !== 1 || assets[0]?.assetType !== "formula")) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }

  return {
    version: "sgk-open-source-visual-v1",
    engine: "oar-ocr",
    engineVersion: "0.9.0",
    layoutModelSha256: LAYOUT_MODEL_SHA256,
    formulaModelSha256: options.formulaEnabled ? FORMULA_MODEL_SHA256 : null,
    formulaTokenizerSha256: options.formulaEnabled ? FORMULA_TOKENIZER_SHA256 : null,
    ...provenance,
    pipelineVariant: value.pipelineVariant,
    status: value.status,
    assets,
  };
}

export function buildOpenSourceVisualValidationVersion(models: {
  layoutModelSha256: string;
  formulaModelSha256: string | null;
  formulaTokenizerSha256: string | null;
  inferenceMode: "page" | "formula_crop";
  pipelineVariant: OpenSourceVisualResult["pipelineVariant"];
  inputPngSha256: string;
  formulaCrop: OpenSourceFormulaCrop | null;
  status: "complete" | "unresolved";
}): string {
  if (models.layoutModelSha256 !== LAYOUT_MODEL_SHA256
    || (models.formulaModelSha256 !== null && models.formulaModelSha256 !== FORMULA_MODEL_SHA256)
    || (models.formulaTokenizerSha256 !== null && models.formulaTokenizerSha256 !== FORMULA_TOKENIZER_SHA256)
    || (models.formulaModelSha256 === null) !== (models.formulaTokenizerSha256 === null)
    || (models.inferenceMode !== "page" && models.inferenceMode !== "formula_crop")
    || (models.pipelineVariant !== "structure"
      && models.pipelineVariant !== "layout_only_table_fallback"
      && models.pipelineVariant !== "formula_crop"
      && models.pipelineVariant !== "adapter_output_unresolved")
    || !isSha256(models.inputPngSha256)
    || (models.inferenceMode === "page") !== (models.formulaCrop === null)
    || (models.inferenceMode === "formula_crop"
      && (models.pipelineVariant !== "formula_crop" && models.pipelineVariant !== "adapter_output_unresolved"))
    || (models.inferenceMode === "formula_crop"
      && (models.formulaModelSha256 === null || !isValidFormulaCrop(models.formulaCrop)))
    || (models.inferenceMode === "page" && models.pipelineVariant === "formula_crop")
    || (models.pipelineVariant === "adapter_output_unresolved" && models.status !== "unresolved")) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  const cropIdentity = models.formulaCrop === null
    ? "none"
    : `${models.formulaCrop.bbox.x},${models.formulaCrop.bbox.y},${models.formulaCrop.bbox.width},${models.formulaCrop.bbox.height}:${models.formulaCrop.rgbSha256}`;
  const sourceHash = sha256(Buffer.from(
    `envelope=${PERSISTED_ASSET_ENVELOPE_VERSION};layout=${models.layoutModelSha256};formula=${models.formulaModelSha256 ?? "none"};tokenizer=${models.formulaTokenizerSha256 ?? "none"};mode=${models.inferenceMode};pipeline=${models.pipelineVariant};input=${models.inputPngSha256};crop=${cropIdentity}`,
    "utf8",
  ));
  return `sgk-oar-ocr-0.9.0-${PERSISTED_ASSET_ENVELOPE_VERSION}-source-${sourceHash}`;
}

/**
 * Converts strict OAR output into the immutable asset envelope consumed by
 * system certification. The envelope carries no generated description: for
 * non-formula assets `text` remains the deterministic type marker validated
 * by parseOpenSourceVisualResult.
 */
export function serializeOpenSourceVisualAssets(
  result: OpenSourceVisualResult,
  sourcePageContentHash: string,
): PersistedOpenSourceVisualAsset[] {
  const parsed = parseOpenSourceVisualResult(JSON.stringify(result), {
    formulaEnabled: result.formulaModelSha256 !== null,
  });
  if (!isSha256(sourcePageContentHash) || parsed.status !== "complete") return [];
  return parsed.assets.map((asset) => {
    const modelHashes: PersistedOpenSourceVisualAsset["modelHashes"] = {
      layout: parsed.layoutModelSha256,
      ...(parsed.formulaModelSha256 === null ? {} : { formula: parsed.formulaModelSha256 }),
      ...(parsed.formulaTokenizerSha256 === null ? {} : { formulaTokenizer: parsed.formulaTokenizerSha256 }),
    };
    const provenance: PersistedOpenSourceVisualAsset["provenance"] = {
      version: parsed.version,
      engine: parsed.engine,
      engineVersion: parsed.engineVersion,
      inferenceMode: parsed.inferenceMode,
      pipelineVariant: parsed.pipelineVariant,
      inputPngSha256: parsed.inputPngSha256,
      sourcePageContentHash,
      formulaCrop: parsed.formulaCrop,
    };
    const identity = { ...asset, modelHashes, provenance };
    return { ...identity, contentHash: sha256(Buffer.from(stableJson(identity), "utf8")) };
  });
}

export function parsePersistedOpenSourceVisualAsset(
  value: unknown,
  expected: { sourcePageContentHash: string; sourceRenderedImageSha256: string },
): { asset: PersistedOpenSourceVisualAsset; result: OpenSourceVisualResult } {
  if (!isRecord(value) || !hasExactKeys(value, PERSISTED_ASSET_KEYS)
    || !isRecord(value.modelHashes) || !isRecord(value.provenance)
    || !hasExactKeys(value.provenance, PERSISTED_PROVENANCE_KEYS)
    || !isSha256Value(value.contentHash)
    || value.provenance.sourcePageContentHash !== expected.sourcePageContentHash
    || value.provenance.inputPngSha256 !== expected.sourceRenderedImageSha256) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  const hasFormulaModels = Object.hasOwn(value.modelHashes, "formula")
    || Object.hasOwn(value.modelHashes, "formulaTokenizer");
  const expectedModelKeys = hasFormulaModels
    ? ["formula", "formulaTokenizer", "layout"] as const
    : ["layout"] as const;
  if (!hasExactKeys(value.modelHashes, expectedModelKeys)
    || !Object.values(value.modelHashes).every(isSha256Value)) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  const rawAsset = {
    assetType: value.assetType,
    text: value.text,
    confidence: value.confidence,
    bbox: value.bbox,
  };
  const candidate = {
    version: value.provenance.version,
    engine: value.provenance.engine,
    engineVersion: value.provenance.engineVersion,
    layoutModelSha256: value.modelHashes.layout,
    formulaModelSha256: hasFormulaModels ? value.modelHashes.formula : null,
    formulaTokenizerSha256: hasFormulaModels ? value.modelHashes.formulaTokenizer : null,
    inferenceMode: value.provenance.inferenceMode,
    pipelineVariant: value.provenance.pipelineVariant,
    inputPngSha256: value.provenance.inputPngSha256,
    formulaCrop: value.provenance.formulaCrop,
    status: "complete",
    assets: [rawAsset],
  };
  const result = parseOpenSourceVisualResult(JSON.stringify(candidate), {
    formulaEnabled: hasFormulaModels,
    expectedProvenance: {
      inferenceMode: value.provenance.inferenceMode as OpenSourceVisualResult["inferenceMode"],
      inputPngSha256: expected.sourceRenderedImageSha256,
      formulaCrop: parseFormulaCrop(value.provenance.formulaCrop),
    },
  });
  const identity = {
    ...result.assets[0]!,
    modelHashes: value.modelHashes,
    provenance: value.provenance,
  };
  if (sha256(Buffer.from(stableJson(identity), "utf8")) !== value.contentHash) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  return { asset: value as PersistedOpenSourceVisualAsset, result };
}

export interface OpenSourceVisualQueryClient {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ rowCount: number | null; rows: Array<Record<string, unknown>> }>;
}

export async function persistOpenSourceVisualValidation(
  client: OpenSourceVisualQueryClient,
  input: {
    editionId: string;
    ingestionRunId: string;
    preparationRunId: string;
    sourceFingerprint: string;
    pageId: string;
    sourcePageContentHash: string;
    sourceRenderedImageSha256: string;
    result: OpenSourceVisualResult;
  },
): Promise<{ id: string; status: "verified" | "unresolved"; validationHash: string; reused: boolean }> {
  const parsed = parseOpenSourceVisualResult(JSON.stringify(input.result), {
    formulaEnabled: input.result.formulaModelSha256 !== null,
  });
  if (!isUuid(input.editionId) || !isUuid(input.ingestionRunId) || !isUuid(input.preparationRunId)
    || !isSha256(input.sourceFingerprint) || !isUuid(input.pageId)
    || !isSha256(input.sourcePageContentHash) || !isSha256(input.sourceRenderedImageSha256)) {
    throw new OpenSourceVisualOcrError("open_source_visual_source_stale");
  }
  if (parsed.inputPngSha256 !== input.sourceRenderedImageSha256) {
    throw new OpenSourceVisualOcrError("open_source_visual_source_stale");
  }
  const validationVersion = buildOpenSourceVisualValidationVersion(parsed);
  const status = parsed.status === "complete" ? "verified" : "unresolved";
  const assets = status === "verified"
    ? serializeOpenSourceVisualAssets(parsed, input.sourcePageContentHash)
    : [];
  const serializedAssets = JSON.stringify(assets);

  await client.query("begin");
  try {
    // Page/review/asset mutations take the page lock before their 0053
    // statement trigger bumps the file revision. Keep the same row order so
    // a human review cannot form file -> page / page -> file deadlocks here.
    const current = await client.query(
      `select page.content_hash as "contentHash", page.rendered_image_sha256 as "renderedImageSha256",
              page.file_id as "fileId"
         from textbook_pages page
        where page.id = $1 and page.edition_id = $2 and page.ingestion_run_id = $3
        for update`,
      [input.pageId, input.editionId, input.ingestionRunId],
    );
    const page = current.rows[0] as {
      fileId?: unknown;
      contentHash?: unknown;
      renderedImageSha256?: unknown;
    } | undefined;
    if (current.rowCount !== 1 || !page || typeof page.fileId !== "string"
      || page.contentHash !== input.sourcePageContentHash
      || page.renderedImageSha256 !== input.sourceRenderedImageSha256) {
      throw new OpenSourceVisualOcrError("open_source_visual_source_stale");
    }
    const source = await client.query(
      `select file.id as "fileId"
         from public.textbook_editions edition
         join public.textbook_ingestion_runs run
           on run.id = edition.active_ingestion_run_id and run.id = $2 and run.status = 'completed'
         join public.textbook_files file
           on file.id = run.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = run.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.id = $3 and preparation.edition_id = edition.id
          and preparation.file_id = file.id and preparation.ingestion_run_id = run.id
          and preparation.status = 'completed' and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
          and preparation.source_fingerprint = $4
        where edition.id = $1 and edition.rights_status = 'licensed' and file.id = $5
        for update of edition, file, run, preparation nowait`,
      [input.editionId, input.ingestionRunId, input.preparationRunId, input.sourceFingerprint, page.fileId],
    );
    const fileId = source.rows[0]?.fileId;
    if (source.rowCount !== 1 || fileId !== page.fileId) {
      throw new OpenSourceVisualOcrError("open_source_visual_source_stale");
    }
    const protectedState = await client.query(
      `select (
         (select count(*) from public.textbook_lesson_scope_reviews where edition_id = $1 and ingestion_run_id = $2)
         + (select count(*) from public.textbook_page_asset_reviews where page_id = $3)
         + (select count(*) from public.textbook_lesson_publications where edition_id = $1 and ingestion_run_id = $2)
         + (select count(*)
              from public.textbook_system_certification_pages mapped
              join public.textbook_system_lesson_certifications certification
                on certification.id = mapped.certification_id and certification.status = 'certified'
             where mapped.page_id = $3)
       )::text as blocked`,
      [input.editionId, input.ingestionRunId, input.pageId],
    );
    if (protectedState.rows[0]?.blocked !== "0") throw new Error("remediation_protected_state_exists");

    const inserted = await client.query(
      `insert into textbook_machine_visual_validations
         (page_id, validation_version, source_page_content_hash, source_rendered_image_sha256,
          status, assets, validation_hash)
       values ($1,$2,$3,$4,$5,$6::jsonb,$7)
       on conflict (page_id, validation_version, source_page_content_hash, source_rendered_image_sha256) do nothing
       returning id, status, validation_hash as "validationHash"`,
      [input.pageId, validationVersion, input.sourcePageContentHash, input.sourceRenderedImageSha256,
        status, serializedAssets, ZERO_HASH],
    );
    if (inserted.rowCount === 1 && inserted.rows[0]) {
      const row = inserted.rows[0] as { id: string; status: "verified" | "unresolved"; validationHash: string };
      await client.query("commit");
      return { ...row, reused: false };
    }

    const existing = await client.query(
      `select id, status, validation_hash as "validationHash"
         from textbook_machine_visual_validations
        where page_id = $1 and validation_version = $2
          and source_page_content_hash = $3 and source_rendered_image_sha256 = $4
          and status = $5 and assets = $6::jsonb`,
      [input.pageId, validationVersion, input.sourcePageContentHash, input.sourceRenderedImageSha256,
        status, serializedAssets],
    );
    const row = existing.rows[0] as {
      id: string;
      status: "verified" | "unresolved";
      validationHash: string;
    } | undefined;
    if (existing.rowCount !== 1 || !row) {
      throw new OpenSourceVisualOcrError("open_source_visual_persist_conflict");
    }
    await client.query("commit");
    return { id: row.id, status: row.status, validationHash: row.validationHash, reused: true };
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  }
}

export function isMalformedOpenSourceVisualOutput(error: unknown): boolean {
  return error instanceof OpenSourceVisualOcrError && error.code === "open_source_visual_output_invalid";
}

type OpenSourceVisualProvenance = Pick<OpenSourceVisualResult, "formulaCrop" | "inferenceMode" | "inputPngSha256">;

function unresolvedOpenSourceVisualResult(
  formulaEnabled: boolean,
  provenance: OpenSourceVisualProvenance,
): OpenSourceVisualResult {
  return {
    version: "sgk-open-source-visual-v1",
    engine: "oar-ocr",
    engineVersion: "0.9.0",
    layoutModelSha256: LAYOUT_MODEL_SHA256,
    formulaModelSha256: formulaEnabled ? FORMULA_MODEL_SHA256 : null,
    formulaTokenizerSha256: formulaEnabled ? FORMULA_TOKENIZER_SHA256 : null,
    ...provenance,
    pipelineVariant: "adapter_output_unresolved",
    status: "unresolved",
    assets: [],
  };
}

function parseFormulaCrop(value: unknown): OpenSourceFormulaCrop | null {
  if (value === null) return null;
  if (!isValidFormulaCrop(value)) {
    throw new OpenSourceVisualOcrError("open_source_visual_output_invalid");
  }
  return {
    bbox: { x: value.bbox.x, y: value.bbox.y, width: value.bbox.width, height: value.bbox.height },
    rgbSha256: value.rgbSha256,
  };
}

function isValidFormulaCrop(value: unknown): value is OpenSourceFormulaCrop {
  return isRecord(value) && hasExactKeys(value, FORMULA_CROP_KEYS)
    && isValidPixelBox(value.bbox) && isSha256Value(value.rgbSha256);
}

function isValidPixelBox(value: unknown): value is OpenSourceFormulaCrop["bbox"] {
  if (!isRecord(value) || !hasExactKeys(value, BOX_KEYS)) return false;
  const components = [value.x, value.y, value.width, value.height];
  if (!components.every((component) => typeof component === "number" && Number.isSafeInteger(component))) return false;
  const { x, y, width, height } = value as Record<keyof OpenSourceFormulaCrop["bbox"], number>;
  return x >= 0 && y >= 0 && width > 0 && height > 0
    && x + width <= OPEN_SOURCE_VISUAL_LIMITS.maxPngDimension
    && y + height <= OPEN_SOURCE_VISUAL_LIMITS.maxPngDimension;
}

function sameProvenance(left: OpenSourceVisualProvenance, right: OpenSourceVisualProvenance): boolean {
  if (left.inferenceMode !== right.inferenceMode || left.inputPngSha256 !== right.inputPngSha256) return false;
  if (left.formulaCrop === null || right.formulaCrop === null) return left.formulaCrop === right.formulaCrop;
  return left.formulaCrop.rgbSha256 === right.formulaCrop.rgbSha256
    && left.formulaCrop.bbox.x === right.formulaCrop.bbox.x
    && left.formulaCrop.bbox.y === right.formulaCrop.bbox.y
    && left.formulaCrop.bbox.width === right.formulaCrop.bbox.width
    && left.formulaCrop.bbox.height === right.formulaCrop.bbox.height;
}

function validatePaths(options: OpenSourceVisualOcrAdapterOptions): void {
  const formulaPaths = [options.formulaModelPath, options.formulaTokenizerPath];
  if (!isAbsolute(options.sidecarPath) || !isAbsolute(options.layoutModelPath)
    || formulaPaths.some((path) => path !== undefined && !isAbsolute(path))
    || (formulaPaths[0] === undefined) !== (formulaPaths[1] === undefined)) {
    throw new OpenSourceVisualOcrError("open_source_visual_path_invalid");
  }
}

function isValidBox(value: unknown): value is OpenSourceVisualAsset["bbox"] {
  if (!isRecord(value) || !hasExactKeys(value, BOX_KEYS)) return false;
  const coordinates = [value.x, value.y, value.width, value.height];
  return coordinates.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate))
    && (value.x as number) >= 0 && (value.y as number) >= 0
    && (value.width as number) > 0 && (value.height as number) > 0
    && (value.x as number) + (value.width as number) <= 100
    && (value.y as number) + (value.height as number) <= 100;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === [...expected].sort()[index]);
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/u.test(value);
}

function isSha256Value(value: unknown): value is string {
  return typeof value === "string" && isSha256(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function byteLength(value: string | Buffer): number {
  return Buffer.isBuffer(value) ? value.byteLength : Buffer.byteLength(value, "utf8");
}

function toUtf8(value: string | Buffer): string {
  return Buffer.isBuffer(value) ? value.toString("utf8") : value;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ABORT_ERR") || ("name" in error && error.name === "AbortError"));
}

function isTimeoutError(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (("code" in error && error.code === "ETIMEDOUT")
      || ("killed" in error && error.killed === true && "signal" in error && error.signal === "SIGTERM"));
}

async function defaultExecFile(
  command: string,
  args: string[],
  options: OpenSourceExecFileOptions,
): Promise<{ stdout: string | Buffer; stderr: string | Buffer }> {
  return execFile(command, args, options);
}
