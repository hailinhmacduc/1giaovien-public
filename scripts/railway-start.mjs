// Railway start dispatcher: pick the right service to run from RAILWAY_SERVICE_NAME.
// worker -> BullMQ worker (tsx); anything else defaults to the web app (next start,
// which binds to $PORT that Railway provides).
import { spawnSync } from "node:child_process";

import { isRailwayWorkerService, resolveRailwayWorkerProfile } from "./railway-service.mjs";

const svc = (process.env.RAILWAY_SERVICE_NAME || "").toLowerCase();

const workerService = isRailwayWorkerService(svc);
if (workerService) {
  try {
    process.env.WORKER_PROFILE = resolveRailwayWorkerProfile(svc, process.env.WORKER_PROFILE);
  } catch (error) {
    console.error(`[railway-start] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
const cmd = workerService
  ? ["pnpm", "--filter", "@soanday/worker", "start"]
  : ["pnpm", "--filter", "@soanday/web", "start"];

console.log(`[railway-start] service='${svc || "(unknown)"}' -> ${cmd.join(" ")}`);
const r = spawnSync(cmd[0], cmd.slice(1), { stdio: "inherit" });
process.exit(r.status ?? 1);
