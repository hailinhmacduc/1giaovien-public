import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where global-setup saves the logged-in teacher's storage state (cookies). Gitignored — see .gitignore. */
export const STORAGE_STATE_PATH = path.resolve(here, "../.e2e/teacher-storage-state.json");

/** Per-run local-only ids written by global setup and consumed by teardown. */
export const FIXTURE_METADATA_PATH = path.resolve(here, "../.e2e/teacher-fixture.json");

/** Kept off 3000 so the E2E web server never collides with an unrelated dev server on that port. */
export const E2E_PORT = 3100;
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
/** Stable local-only tenant so the server/worker canary allowlist is exact before either process starts. */
export const E2E_ORGANIZATION_ID = "eeeeeeee-0000-4000-8000-000000000012";
/** Exact sign-in input; unlike getByLabel("Mật khẩu"), this cannot match the visibility button. */
export const E2E_LOGIN_PASSWORD_INPUT_SELECTOR = 'input[aria-label="Mật khẩu"][autocomplete="current-password"]';
