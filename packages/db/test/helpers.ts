import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at packages/db/test/helpers.ts, so ../../../.env resolves
// to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });

export async function makeTeacher(email: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (error) throw error;
  const userId = data.user!.id;
  const { data: org } = await admin.from("organizations").insert({ name: `Org ${email}` }).select().single();
  await admin.from("organization_members").insert({ organization_id: org!.id, user_id: userId, role: "owner" });
  const client = createClient(url, anon, { auth: { persistSession: false } });
  await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  return { userId, orgId: org!.id as string, client };
}

/**
 * Creating a workspace no longer grants a plan (migration 0107 removed the
 * signup trial), so a test that needs an already licensed org seeds the
 * subscription the way an activation code or a payment would.
 */
export async function seedActiveSubscription(
  organizationId: string,
  userId: string,
  planKey: "LITE" | "STANDARD" | "PRO" | "TEAM" = "LITE",
  months = 1,
): Promise<string> {
  const plan = await admin.from("billing_plans").select("id").eq("key", planKey).single();
  if (plan.error) throw plan.error;
  const price = await admin
    .from("billing_prices")
    .select("id")
    .eq("plan_id", plan.data.id)
    .eq("billing_cycle", "MONTHLY")
    .eq("currency", "VND")
    .single();
  if (price.error) throw price.error;
  const start = new Date();
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + months);
  const inserted = await admin
    .from("subscriptions")
    .insert({
      owner_user_id: userId,
      team_id: organizationId,
      plan_id: plan.data.id,
      price_id: price.data.id,
      billing_cycle: "MONTHLY",
      status: "ACTIVE",
      current_period_start: start.toISOString(),
      current_period_end: end.toISOString(),
      activation_source: "MANUAL",
    })
    .select("id")
    .single();
  if (inserted.error) throw inserted.error;
  const period = await admin.rpc("billing_initialize_subscription_period", { p_subscription_id: inserted.data.id });
  if (period.error) throw period.error;
  return inserted.data.id as string;
}
