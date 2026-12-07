// Explicit local-only integration probe. Uses the existing synthetic fixture.
// Keeps generated draft/plan evidence; never resets or deletes user data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const source = process.argv[2];
assert(source, "Pass canonical local source root");
const env = {
  ...parseEnv(readFileSync(resolve(source, ".env"), "utf8")),
  ...parseEnv(readFileSync(resolve(source, "apps/web/.env.local"), "utf8")),
};
const dbUrl = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
assert(["127.0.0.1", "localhost"].includes(dbUrl.hostname) && dbUrl.port === "54321", "Local Supabase :54321 only");
const authUrl = new URL(process.env.PRESCHOOL_TEST_AUTH_URL ?? dbUrl.origin);
assert(
  (["127.0.0.1", "localhost"].includes(authUrl.hostname) || authUrl.hostname.endsWith(".ts.net"))
    && authUrl.port === "54321",
  "Loopback or Tailscale-routed local Supabase :54321 only",
);
const origin = "http://127.0.0.1:3218";
const fixture = JSON.parse(readFileSync(resolve(".e2e/preschool.json"), "utf8"));
assert(/^preschool-[a-f0-9]+@example\.invalid$/.test(fixture.email), "Synthetic preschool identity required");
const jar = new Map();
const auth = createServerClient(authUrl.origin, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
  },
});
const login = await auth.auth.signInWithPassword({ email: fixture.email, password: "Preschool-local-2026!" });
assert.ifError(login.error);
assert.equal(login.data.user.id, fixture.userId);
const admin = createClient(dbUrl.origin, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
async function request(path, options = {}) {
  const response = await fetch(`${origin}${path}`, {
    ...options,
    headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "), "content-type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  assert(response.headers.get("content-type")?.includes("application/json"), `${path}: HTTP ${response.status}, non-JSON response ${text.slice(0, 160)}`);
  const data = JSON.parse(text);
  return { status: response.status, data };
}
const id = randomUUID();
const input = { topic: "Bé khám phá màu sắc — kiểm thử local", ageGroup: "4-5", kind: "week", domain: "integrated", durationMinutes: 25, objectives: "Trẻ gọi tên màu quen thuộc", materials: "Thẻ màu khổ lớn", notes: "Không chấm điểm hoặc xếp hạng trẻ" };
const post = () => request("/api/preschool/generations", { method: "POST", headers: { "Idempotency-Key": id }, body: JSON.stringify(input) });
const malformedId = randomUUID();
const malformed = await request("/api/preschool/generations", { method: "POST", headers: { "Idempotency-Key": malformedId }, body: "{" });
assert.equal(malformed.status, 400);
assert.equal(malformed.data.error, "invalid_generation_request");
assert.equal((await request(`/api/preschool/generations/${malformedId}`)).status, 404);
const first = await post();
assert([200, 202].includes(first.status), `Start status ${first.status}: ${JSON.stringify(first.data)}`);
assert.equal(first.data.run.id, id);
const duplicate = await post();
assert([200, 202].includes(duplicate.status));
assert.equal(duplicate.data.run.id, id);
const conflict = await request("/api/preschool/generations", { method: "POST", headers: { "Idempotency-Key": id }, body: JSON.stringify({ ...input, topic: "Changed payload" }) });
assert.equal(conflict.status, 409);
let run = first.data.run;
const deadline = Date.now() + 90000;
while (!["completed", "failed"].includes(run.status) && Date.now() < deadline) {
  await new Promise((done) => setTimeout(done, 1000));
  const status = await request(`/api/preschool/generations/${id}`);
  assert.equal(status.status, 200);
  run = status.data.run;
}
assert.equal(run.status, "completed", `Terminal state: ${JSON.stringify(run)}`);
assert.equal(run.source, "fake", "Probe must never call paid AI");
assert.equal(run.planId, id, "Generation must expose its durable plan identity");
assert.equal(run.result.kind, "week");
assert.equal(run.result.ageGroup, "4-5");
assert.equal(run.result.content.steps.length, 5);
assert.equal(run.result.content.schemaVersion, "preschool-plan-v3");
const replay = await post();
assert.equal(replay.status, 200);
assert.deepEqual(replay.data.run.result, run.result);
const { data: events, error } = await admin.from("quota_events").select("event_type,units,period_id,subscription_id").eq("user_id", fixture.userId).eq("resource_id", id);
assert.ifError(error);
assert.equal(events.filter((event) => event.event_type === "CONSUME").length, 1);
assert.equal(events.find((event) => event.event_type === "CONSUME").units, 1);
assert.equal(events.filter((event) => event.event_type === "REFUND").length, 0);

const planId = run.planId;
const saved = await request(`/api/preschool/plans/${planId}`);
assert.equal(saved.status, 200, `Saved plan status ${saved.status}: ${JSON.stringify(saved.data)}`);
let plan = saved.data.plan;
assert.equal(plan.title, run.result.title);
assert.deepEqual(plan.content, run.result.content);
assert.equal(plan.generationStatus, "ready");
assert.equal(plan.generationSource, "fake");
for (const archived of [true, false, true]) {
  const updated = await request(`/api/preschool/plans/${planId}`, { method: "PATCH", body: JSON.stringify({ revision: plan.revision, archived }) });
  assert.equal(updated.status, 200);
  plan = updated.data.plan;
  assert.equal(plan.archived, archived);
  const list = await request(`/api/preschool/plans?archived=${archived ? "1" : "0"}&age=4-5`);
  assert.equal(list.status, 200);
  assert(list.data.plans.some((row) => row.id === planId));
}
// Optional, serial-only check: temporarily exhaust this synthetic user's exact
// local bucket, then restore its original limit even if the HTTP assertion fails.
if (process.argv.includes("--check-quota")) {
  const consume = events.find((event) => event.event_type === "CONSUME");
  assert.equal(consume.subscription_id, fixture.subscriptionId);
  const bucketResult = await admin.from("quota_buckets").select("id,limit_units,used_units")
    .eq("subscription_period_id", consume.period_id).eq("user_id", fixture.userId)
    .eq("meter_key", "lesson_plan_ai").eq("scope", "USER").single();
  assert.ifError(bucketResult.error);
  const bucket = bucketResult.data;
  const limited = await admin.from("quota_buckets").update({ limit_units: bucket.used_units })
    .eq("id", bucket.id).eq("user_id", fixture.userId)
    .eq("limit_units", bucket.limit_units).eq("used_units", bucket.used_units).select("id").single();
  assert.ifError(limited.error);
  const deniedId = randomUUID();
  try {
    const denied = await request("/api/preschool/generations", { method: "POST", headers: { "Idempotency-Key": deniedId }, body: JSON.stringify(input) });
    assert.equal(denied.status, 429);
    assert.equal(denied.data.error.code, "QUOTA_EXHAUSTED");
    const absent = await admin.from("preschool_generation_runs").select("id").eq("id", deniedId).maybeSingle();
    assert.ifError(absent.error);
    assert.equal(absent.data, null, "Denied reservation must roll back");
  } finally {
    const restored = await admin.from("quota_buckets").update({ limit_units: bucket.limit_units })
      .eq("id", bucket.id).eq("user_id", fixture.userId).eq("limit_units", bucket.used_units)
      .select("limit_units").single();
    assert.ifError(restored.error);
    assert.equal(restored.data.limit_units, bucket.limit_units);
  }
}
console.log(JSON.stringify({ result: "PASS", source: "fake", runId: id, planId, checks: ["durable generation", "same-key duplicate", "payload conflict", "five-day draft", "immutable replay", "one quota consume", "automatic plan save", "owner plan read", "archive/restore"], quotaDenialChecked: process.argv.includes("--check-quota"), retained: "Synthetic AI plan archived, recoverable" }));
