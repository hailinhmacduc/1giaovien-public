/**
 * Runs the local pinned OAR sidecar against source-bound SGK page renders and
 * optionally persists machine-review staging only. It never writes reviewer attestations,
 * reviewed assets, chunks, lesson publications, or grounding snapshots.
 *
 * Required operator environment:
 *   DATABASE_URL
 *   SGK_VISUAL_MODEL_DIR=/absolute/path/to/verified/models
 *
 * Optional:
 *   SGK_OCR_SIDECAR_PATH=/absolute/path/to/sgk-ocr-sidecar
 *   SGK_VISUAL_WITH_FORMULA=1
 *   SGK_VISUAL_FORMULA_CROP_PAGE=<one physical PDF page number>
 *   SGK_VISUAL_FORMULA_CROP_BBOX=X,Y,WIDTH,HEIGHT
 *   SGK_VISUAL_FORMULA_CROP_RGB_SHA256=<lowercase decoded-RGB SHA-256>
 *
 * Usage:
 *   tsx scripts/validate-sgk-page-visuals.ts --edition-id=<uuid> \
 *     --ingestion-run-id=<uuid> --from-page=1 --to-page=100 --mode=dry-run --limit=25
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import pg from "pg";
import { readSystemCertificationCorpusFingerprint } from "@soanday/db";

import { createServiceSupabase } from "../src/supabase.js";
import {
  OpenSourceVisualOcrError,
  buildOpenSourceVisualValidationVersion,
  createOpenSourceVisualOcrAdapter,
  persistOpenSourceVisualValidation,
  type OpenSourceVisualQueryClient,
  type OpenSourceFormulaCrop,
  type OpenSourceVisualResult,
} from "../src/textbooks/open-source-visual-ocr.js";
import {
  assertExpectedSourceFingerprint,
  assertLocalRemediationDatabaseTarget,
  assertLocalRemediationSupabaseTarget,
  assertNoProtectedSgkPageState,
  assertResolvedLocalRemediationDatabaseTarget,
  loadRemediationCheckpoint,
  parseSystemRemediationArgs,
  writeRemediationCheckpoint,
} from "../src/textbooks/system-remediation.js";
import {
  assertOperatorAuthorization, assertRemoteConnectionEndpoint, assertRemoteSupabaseEndpoint,
  connectVerifiedRemotePostgresClient, resolveAndPinRemoteHttpsOrigin,
  resolveAndPinRemotePostgresEndpoint, splitOperatorTargetArgs,
} from "../src/textbooks/operator-target.js";

const BUCKET = "textbooks";
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const defaultSidecarPath = join(repositoryRoot, "tools/sgk-ocr-sidecar/target/release/sgk-ocr-sidecar");

type Page = {
  id: string;
  pdfPageNumber: number;
  contentHash: string;
  renderedImagePath: string;
  renderedImageSha256: string;
};

type VisualScope = { preparationRunId: string; sourceFingerprint: string };

async function main(): Promise<void> {
  const split = splitOperatorTargetArgs(process.argv.slice(2), { requireSupabase: true });
  const args = parseSystemRemediationArgs(split.remaining, "visual-validation");
  assertOperatorAuthorization(split.target, { mutates: args.mode === "apply", sourceScoped: true,
    expectedAuditFingerprint: args.expectedAuditFingerprint, expectedSourceFingerprint: args.expectedSourceFingerprint });
  if (split.target.target === "remote" && !args.expectedAuditFingerprint) throw new Error("operator_remote_expected_audit_fingerprint_required");
  const modelDirectory = process.env.SGK_VISUAL_MODEL_DIR;
  const formulaEnabled = process.env.SGK_VISUAL_WITH_FORMULA === "1";
  const formulaCropRequest = parseFormulaCropEnvironment();
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!databaseUrl || !supabaseUrl || !modelDirectory) {
    throw new Error("invalid_operator_environment");
  }
  if (formulaCropRequest !== null && !formulaEnabled) throw new Error("invalid_operator_environment");
  if (split.target.target === "local") {
    assertLocalRemediationDatabaseTarget(databaseUrl);
    assertLocalRemediationSupabaseTarget(supabaseUrl);
  } else {
    assertRemoteConnectionEndpoint(databaseUrl, split.target);
    assertRemoteSupabaseEndpoint(supabaseUrl, split.target);
  }

  const adapter = createOpenSourceVisualOcrAdapter({
    sidecarPath: process.env.SGK_OCR_SIDECAR_PATH ?? defaultSidecarPath,
    layoutModelPath: join(modelDirectory, "pp-doclayout-s.onnx"),
    ...(formulaEnabled ? {
      formulaModelPath: join(modelDirectory, "pp-formulanet-s.onnx"),
      formulaTokenizerPath: join(modelDirectory, "pp-formulanet-tokenizer.json"),
    } : {}),
  });
  const remoteDatabase = split.target.target === "remote"
    ? await resolveAndPinRemotePostgresEndpoint(databaseUrl, split.target)
    : undefined;
  const sql = remoteDatabase
    ? await connectVerifiedRemotePostgresClient(remoteDatabase.connectionConfig, split.target as Extract<typeof split.target, { target: "remote" }>)
    : new pg.Client({ connectionString: databaseUrl });
  if (!remoteDatabase) await sql.connect();
  try {
    if (split.target.target === "local") {
      const target = (sql as unknown as { connectionParameters: { host: string; port: number; database: string } }).connectionParameters;
      assertResolvedLocalRemediationDatabaseTarget(target);
    } else {
      if (await readSystemCertificationCorpusFingerprint(sql) !== args.expectedAuditFingerprint) {
        throw new Error("operator_expected_audit_fingerprint_changed");
      }
    }
    const scope = await sql.query<VisualScope>(
      `select preparation.id as "preparationRunId", preparation.source_fingerprint as "sourceFingerprint"
         from public.textbook_editions edition
         join public.textbook_ingestion_runs run
           on run.id = edition.active_ingestion_run_id and run.id = $2 and run.status = 'completed'
         join public.textbook_files file
           on file.id = run.file_id and file.edition_id = edition.id
          and file.current_ingestion_run_id = run.id
         join public.textbook_ai_preparation_runs preparation
           on preparation.edition_id = edition.id and preparation.file_id = file.id
          and preparation.ingestion_run_id = run.id and preparation.status = 'completed'
          and preparation.normalization_version = 'sgk-ai-prep-v1'
          and preparation.source_revision = file.ai_source_revision
        where edition.id = $1 and edition.rights_status = 'licensed'`,
      [args.editionId, args.ingestionRunId],
    );
    if (scope.rows.length !== 1) throw new Error("visual_validation_source_not_current_or_ambiguous");
    const sourceFingerprint = scope.rows[0]!.sourceFingerprint;
    assertExpectedSourceFingerprint(sourceFingerprint, args.expectedSourceFingerprint);
    const checkpoint = await loadRemediationCheckpoint(args.checkpointFile, {
      operation: args.operation,
      editionId: args.editionId,
      ingestionRunId: args.ingestionRunId,
      sourceFingerprint,
    });
    const pages = await sql.query<Page>(
      `select page.id, page.pdf_page_number as "pdfPageNumber", page.content_hash as "contentHash",
              page.rendered_image_path as "renderedImagePath", page.rendered_image_sha256 as "renderedImageSha256"
         from textbook_pages page
        where page.edition_id = $1 and page.ingestion_run_id = $2
          and page.pdf_page_number between $3 and $4
          and not (page.pdf_page_number = any($5::int[]))
          and page.rendered_image_path is not null and page.rendered_image_sha256 is not null
        order by page.pdf_page_number
        limit $6`,
      [args.editionId, args.ingestionRunId, args.fromPage, args.toPage, checkpoint.completedPageNumbers, args.limit],
    );
    if (formulaCropRequest !== null
      && !pages.rows.some((page) => page.pdfPageNumber === formulaCropRequest.pageNumber)) {
      throw new Error("formula_crop_page_not_found");
    }
    if (pages.rows.length > 0) {
      await assertNoProtectedSgkPageState(sql, args.editionId, args.ingestionRunId, pages.rows.map((page) => page.id));
    }
    const remoteSupabase = split.target.target === "remote"
      ? await resolveAndPinRemoteHttpsOrigin(supabaseUrl)
      : undefined;
    const service = createServiceSupabase(remoteSupabase ? { fetch: remoteSupabase.fetch } : {});
    let verified = 0;
    let unresolved = 0;
    let reused = 0;
    const validationVersions = new Set<string>();

    // Deliberately sequential: OAR/ONNX and FormulaNet are operator-only and
    // the Task 4 resource contract permits exactly one page process at a time.
    for (const page of pages.rows) {
      const image = await service.storage.from(BUCKET).download(page.renderedImagePath);
      if (image.error || !image.data) throw new Error("source_image_missing");
      const bytes = Buffer.from(await image.data.arrayBuffer());
      const result: OpenSourceVisualResult = await adapter.extract({
        image: bytes,
        sourceRenderedImageSha256: page.renderedImageSha256,
        ...(formulaCropRequest?.pageNumber === page.pdfPageNumber
          ? { formulaCrop: formulaCropRequest.crop }
          : {}),
      });
      const validationVersion = buildOpenSourceVisualValidationVersion(result);
      validationVersions.add(validationVersion);

      const persisted = args.mode === "apply"
        ? await persistOpenSourceVisualValidation(sql as unknown as OpenSourceVisualQueryClient, {
          editionId: args.editionId,
          ingestionRunId: args.ingestionRunId,
          preparationRunId: scope.rows[0]!.preparationRunId,
          sourceFingerprint,
          pageId: page.id,
          sourcePageContentHash: page.contentHash,
          sourceRenderedImageSha256: page.renderedImageSha256,
          result,
        })
        : {
          status: result.status === "complete" ? "verified" as const : "unresolved" as const,
          reused: false,
        };
      if (persisted.reused) reused += 1;
      if (persisted.status === "verified") verified += 1;
      else unresolved += 1;
      if (args.mode === "apply") {
        checkpoint.completedPageNumbers.push(page.pdfPageNumber);
        checkpoint.completedPageNumbers.sort((left, right) => left - right);
        await writeRemediationCheckpoint(args.checkpointFile!, checkpoint);
      }
      console.log(JSON.stringify({
        page: page.pdfPageNumber,
        status: persisted.status,
        assetCount: result.assets.length,
        reused: persisted.reused,
      }));
    }
    console.log(JSON.stringify({
      mode: args.mode === "apply" ? "applied" : "dry_run",
      editionId: args.editionId,
      ingestionRunId: args.ingestionRunId,
      batchLimit: args.limit,
      processed: pages.rows.length,
      verified,
      unresolved,
      reused,
      validationVersions: [...validationVersions].sort(),
      validationVersionCount: validationVersions.size,
      targetIdentityVerified: true,
    }));
  } finally {
    await sql.end();
  }
}

function parseFormulaCropEnvironment(): { pageNumber: number; crop: OpenSourceFormulaCrop } | null {
  const page = process.env.SGK_VISUAL_FORMULA_CROP_PAGE;
  const bbox = process.env.SGK_VISUAL_FORMULA_CROP_BBOX;
  const rgbSha256 = process.env.SGK_VISUAL_FORMULA_CROP_RGB_SHA256;
  if (page === undefined && bbox === undefined && rgbSha256 === undefined) return null;
  if (page === undefined || bbox === undefined || rgbSha256 === undefined
    || bbox.length > 64 || !/^[0-9]+,[0-9]+,[0-9]+,[0-9]+$/u.test(bbox)
    || !/^[a-f0-9]{64}$/u.test(rgbSha256)) {
    throw new Error("invalid_formula_crop_environment");
  }
  const components = bbox.split(",").map(Number);
  if (components.length !== 4) throw new Error("invalid_formula_crop_environment");
  const [x, y, width, height] = components;
  if (![x, y, width, height].every(Number.isSafeInteger)
    || x === undefined || y === undefined || width === undefined || height === undefined
    || x < 0 || y < 0 || width <= 0 || height <= 0
    || x + width > 8_192 || y + height > 8_192) {
    throw new Error("invalid_formula_crop_environment");
  }
  const pageNumber = positiveInt(page);
  if (pageNumber === undefined) throw new Error("invalid_formula_crop_environment");
  return { pageNumber, crop: { bbox: { x, y, width, height }, rgbSha256 } };
}

function positiveInt(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().catch((error) => {
    console.error(error instanceof OpenSourceVisualOcrError ? error.code : "validate_sgk_page_visuals_failed");
    process.exitCode = 1;
  });
}
