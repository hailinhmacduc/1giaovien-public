// Railway/Railpack build dispatcher for the monorepo. Railway injects
// RAILWAY_SERVICE_NAME; we run the correct per-service build from the repo root
// (keeping full pnpm-workspace context, which a per-app rootDirectory would lose).
import { spawnSync } from "node:child_process";

import {
  isRailwayWorkerService,
  resolveRailwayWorkerProfile,
  shouldBootstrapTextbookOcr,
} from "./railway-service.mjs";

const svc = (process.env.RAILWAY_SERVICE_NAME || "").toLowerCase();

if (svc === "web") {
  const r = spawnSync("pnpm", ["--filter", "@soanday/web", "build"], { stdio: "inherit" });
  process.exit(r.status ?? 1);
} else if (isRailwayWorkerService(svc)) {
  let profile;
  try {
    profile = resolveRailwayWorkerProfile(svc, process.env.WORKER_PROFILE);
  } catch (error) {
    console.error(`[railway-build] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  // The worker uses the packaged native Tesseract binary and this pinned,
  // checksummed Vietnamese model. The bootstrap exits non-zero on a failed
  // download or checksum verification, so Railway must not deploy a worker
  // that would silently switch OCR engines at runtime.
  if (shouldBootstrapTextbookOcr(profile)) {
    const bootstrap = spawnSync(process.execPath, ["scripts/bootstrap-textbook-ocr.mjs"], { stdio: "inherit" });
    if (bootstrap.status !== 0) process.exit(bootstrap.status ?? 1);
  }
  // The worker has no TypeScript build step — it runs via tsx.
  const ocrStatus = shouldBootstrapTextbookOcr(profile) ? "OCR model verified" : "OCR bootstrap skipped";
  console.log(`[railway-build] profile='${profile}'; ${ocrStatus}; no worker TypeScript build step`);
  process.exit(0);
} else {
  console.log(`[railway-build] no build step for service '${svc || "(unknown)"}'`);
  process.exit(0);
}
