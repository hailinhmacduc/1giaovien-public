import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { chromium, type FullConfig } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { E2E_BASE_URL, E2E_LOGIN_PASSWORD_INPUT_SELECTOR, E2E_ORGANIZATION_ID, STORAGE_STATE_PATH } from "./constants.js";
import { assertLocalSupabaseUrl, cleanupLocalFixture, writeFixtureMetadata } from "./local-fixture.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// globalSetup runs as a plain Node process (not through Next.js's boot
// sequence), so it needs its own env loading — apps/web/.env.local, same
// file the Next dev server started by `webServer` reads.
loadEnv({ path: path.resolve(here, "../.env.local") });

const TEACHER_PASSWORD = "E2e-Teacher-Passw0rd!";
const E2E_DISPLAY_NAME = "Giáo viên E2E local";

/**
 * Seeds one CONFIRMED teacher account via the service-role client (a unique
 * email per run so repeated E2E runs never collide on "already registered"),
 * then logs in through the real `/login` UI in a Playwright browser and
 * saves the resulting @supabase/ssr session cookies to STORAGE_STATE_PATH.
 * `happy-path.spec.ts` reuses that storage state so its test starts already
 * signed in. This setup creates one exact local organization/membership before
 * either canary service handles a request, then waits for the dashboard shell.
 */
export default async function globalSetup(config: FullConfig) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "E2E global-setup: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set — is apps/web/.env.local present?",
    );
  }
  // This setup uses service-role auth to create a throwaway teacher. Refuse a
  // shared or production project before constructing that client.
  assertLocalSupabaseUrl(supabaseUrl);

  // A prior failed teardown retains its exact-id allowlist for recovery. Do
  // that loopback-only cleanup before a new user is created, never overwrite
  // the stale metadata with a different run's ids.
  await cleanupLocalFixture({ supabaseUrl, serviceRoleKey });

  const email = `e2e-teacher-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}@soanday.test`;

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: TEACHER_PASSWORD,
    email_confirm: true,
  });
  if (error || !data.user) {
    throw new Error(`E2E global-setup: failed to create teacher user: ${error?.message ?? "unknown error"}`);
  }

  const baseURL = config.projects[0]?.use?.baseURL ?? E2E_BASE_URL;

  let fixtureMetadataWritten = false;
  const browser = await chromium.launch();
  try {
    const organization = await admin.from("organizations").insert({ id: E2E_ORGANIZATION_ID, name: "Không gian E2E local" });
    if (organization.error) throw new Error(`E2E global-setup: failed to create exact local organization: ${organization.error.message}`);
    // Persist the cleanup allowlist immediately after the first tenant write;
    // failures in membership/profile setup must not strand the organization.
    writeFixtureMetadata({ userId: data.user.id, organizationIds: [E2E_ORGANIZATION_ID] });
    fixtureMetadataWritten = true;
    const member = await admin.from("organization_members").insert({ organization_id: E2E_ORGANIZATION_ID, user_id: data.user.id, role: "owner" });
    if (member.error) throw new Error(`E2E global-setup: failed to create exact local membership: ${member.error.message}`);
    const profile = await admin.from("teacher_profiles").insert({ user_id: data.user.id });
    if (profile.error) throw new Error(`E2E global-setup: failed to create local profile: ${profile.error.message}`);
    const page = await browser.newPage();
    await page.goto(`${baseURL}/login`);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.locator(E2E_LOGIN_PASSWORD_INPUT_SELECTOR).fill(TEACHER_PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
    // AppLayout awaits ensureUserWorkspace before rendering AppShell, so this
    // link being visible means the exact membership/profile are usable.
    await page.getByRole("link", { name: "Tạo giáo án mới" }).waitFor({ state: "visible", timeout: 15_000 });
    // Settings requires a non-empty display name. Seed it through the same
    // authenticated BFF path used by the product so later E2E cleanup can
    // restore a valid profile payload deterministically.
    const settingsSeed = await page.evaluate(async (displayName) => {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: { displayName } }),
      });
      return response.status;
    }, E2E_DISPLAY_NAME);
    if (settingsSeed !== 200) throw new Error(`E2E global-setup: failed to seed local profile (${settingsSeed})`);

    const membership = await admin
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", data.user.id);
    if (membership.error || !membership.data || membership.data.length === 0) {
      throw new Error(`E2E global-setup: failed to resolve seeded personal organization: ${membership.error?.message ?? "missing membership"}`);
    }
    // Read back the server-derived membership and keep only those exact ids.
    // globalTeardown consumes this allowlist even when a later E2E test fails.
    writeFixtureMetadata({
      userId: data.user.id,
      organizationIds: membership.data.map(({ organization_id }) => organization_id),
    });
    fixtureMetadataWritten = true;

    fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });
    await page.context().storageState({ path: STORAGE_STATE_PATH });
  } catch (error) {
    // Playwright does not guarantee globalTeardown after a failed globalSetup.
    // Recover the exact organization if setup failed between its
    // creation and metadata persistence, then use the same cleanup path.
    if (!fixtureMetadataWritten) {
      const membership = await admin
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", data.user.id);
      if (membership.data && membership.data.length > 0) {
        writeFixtureMetadata({
          userId: data.user.id,
          organizationIds: membership.data.map(({ organization_id }) => organization_id),
        });
        fixtureMetadataWritten = true;
      } else {
        // No workspace was created, so this exact auth user is the only row
        // owned by setup. Never issue a prefix/list cleanup here.
        const userDelete = await admin.auth.admin.deleteUser(data.user.id);
        if (userDelete.error) {
          throw new AggregateError([error, userDelete.error], "E2E global-setup failed and could not remove its exact local auth user");
        }
        fs.rmSync(STORAGE_STATE_PATH, { force: true });
      }
    }
    if (fixtureMetadataWritten) await cleanupLocalFixture({ supabaseUrl, serviceRoleKey });
    throw error;
  } finally {
    await browser.close();
  }
}
