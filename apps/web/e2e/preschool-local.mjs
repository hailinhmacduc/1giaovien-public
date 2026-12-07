// Local development helper. Never accepts a remote Supabase origin.
import {
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { parseEnv } from "node:util";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const sourceRoot = process.argv[3];
if (!sourceRoot)
  throw new Error(
    "Usage: node e2e/preschool-local.mjs prepare|dev|cleanup <local-source-root>",
  );
const values = {
  ...parseEnv(readFileSync(resolve(sourceRoot, ".env"), "utf8")),
  ...parseEnv(readFileSync(resolve(sourceRoot, "apps/web/.env.local"), "utf8")),
};
const origin = values.NEXT_PUBLIC_SUPABASE_URL;
if (
  !origin ||
  !["127.0.0.1", "localhost"].includes(new URL(origin).hostname) ||
  new URL(origin).port !== "54321"
)
  throw new Error("Literal local Supabase :54321 required");
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: origin,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: values.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: values.SUPABASE_SERVICE_ROLE_KEY,
  AI_PROVIDER: "fake",
};
const metadata = resolve(".e2e/preschool.json");
const admin = createClient(origin, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
function check(result) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
if (["dev", "build", "start"].includes(process.argv[2])) {
  const child = spawn(
    "pnpm",
    process.argv[2] === "build"
      ? ["exec", "next", "build"]
      : [
          "exec",
          "next",
          process.argv[2],
          "--hostname",
          "127.0.0.1",
          "--port",
          "3218",
        ],
    { env, stdio: "inherit" },
  );
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  process.on("SIGINT", () => child.kill("SIGINT"));
  child.on("exit", (code) => process.exit(code ?? 0));
} else if (process.argv[2] === "prepare") {
  if (existsSync(metadata))
    throw new Error(
      "Existing preschool fixture metadata; reuse or clean up exact fixture first",
    );
  const id = randomUUID(),
    email = `preschool-${id.slice(0, 8)}@example.invalid`,
    password = "Preschool-local-2026!";
  const { user } = check(
    await admin.auth.admin.createUser({ email, password, email_confirm: true }),
  );
  mkdirSync(resolve(".e2e"), { recursive: true });
  const fixture = {
    userId: user.id,
    email,
    organizationId: null,
    subscriptionId: null,
  };
  const save = () =>
    writeFileSync(metadata, JSON.stringify(fixture), { mode: 0o600 });
  save();
  const org = check(
    await admin
      .from("organizations")
      .insert({ name: "Preschool local QA" })
      .select("id")
      .single(),
  );
  fixture.organizationId = org.id;
  save();
  check(
    await admin
      .from("organization_members")
      .insert({ organization_id: org.id, user_id: user.id, role: "owner" }),
  );
  check(
    await admin
      .from("teacher_profiles")
      .upsert({ user_id: user.id, full_name: "", onboarding_required: true }),
  );
  const plan = check(
    await admin.from("billing_plans").select("id").eq("key", "PRO").single(),
  );
  const price = check(
    await admin
      .from("billing_prices")
      .select("id")
      .eq("plan_id", plan.id)
      .eq("billing_cycle", "MONTHLY")
      .single(),
  );
  const previous = check(
    await admin
      .from("subscriptions")
      .select("id")
      .eq("team_id", org.id)
      .eq("owner_user_id", user.id)
      .maybeSingle(),
  );
  const subscriptionValues = {
    owner_user_id: user.id,
    team_id: org.id,
    plan_id: plan.id,
    price_id: price.id,
    status: "ACTIVE",
    current_period_start: new Date(Date.now() - 60000).toISOString(),
    current_period_end: new Date(Date.now() + 86400000).toISOString(),
  };
  const subscription = check(
    await (
      previous
        ? admin
            .from("subscriptions")
            .update(subscriptionValues)
            .eq("id", previous.id)
        : admin.from("subscriptions").insert(subscriptionValues)
    )
      .select("id")
      .single(),
  );
  fixture.subscriptionId = subscription.id;
  save();
  console.log(
    JSON.stringify({ email, password, fixture: "local-only", userId: user.id }),
  );
} else if (process.argv[2] === "cleanup") {
  const fixture = JSON.parse(readFileSync(metadata, "utf8"));
  const { user } = check(await admin.auth.admin.getUserById(fixture.userId));
  if (
    user.email !== fixture.email ||
    !fixture.email.startsWith("preschool-") ||
    !fixture.email.endsWith("@example.invalid")
  )
    throw new Error("Fixture identity mismatch");
  if (fixture.organizationId)
    check(
      await admin
        .from("subscriptions")
        .delete()
        .eq("team_id", fixture.organizationId)
        .eq("owner_user_id", fixture.userId),
    );
  if (fixture.organizationId)
    check(
      await admin
        .from("organizations")
        .delete()
        .eq("id", fixture.organizationId),
    );
  check(await admin.auth.admin.deleteUser(fixture.userId));
  const result = await admin.auth.admin.getUserById(fixture.userId);
  if (result.data?.user) throw new Error("Fixture cleanup not confirmed");
  unlinkSync(metadata);
  console.log("Exact local fixture removed");
} else throw new Error("Unknown action");
