import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { E2E_BASE_URL, E2E_ORGANIZATION_ID, E2E_PORT, STORAGE_STATE_PATH } from "./e2e/constants.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Task 17 core happy-path E2E: create → generate → edit → export, against a
 * real local stack (Next app + worker + local Supabase + Redis, all with
 * AI_PROVIDER=fake). See apps/web/e2e/happy-path.spec.ts and
 * apps/web/e2e/global-setup.ts.
 *
 * `webServer` runs on E2E_PORT (3100), not 3000, so this suite never fights
 * an unrelated process that may already be bound to 3000 on a dev machine.
 * The worker (`pnpm worker:dev`) is NOT started here — it must already be
 * running with AI_PROVIDER=fake, or generation/export will hang until the
 * test times out. See the `e2e` script / task report for the exact command.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: {
    baseURL: E2E_BASE_URL,
    storageState: STORAGE_STATE_PATH,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec next dev -p ${E2E_PORT}`,
    cwd: here,
    // There is no app/page.tsx at "/" (root always 404s — the app only has
    // routes under (app)/ and (auth)/), and Playwright's readiness probe
    // requires a 2xx/3xx response. /login always exists and is public, so
    // it's used as the health-check URL instead of the bare origin.
    url: `${E2E_BASE_URL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      SGK_SYSTEM_GROUNDING_MODE: "canary",
      SGK_SYSTEM_GROUNDING_CANARY_ORG_IDS: E2E_ORGANIZATION_ID,
    },
  },
});
