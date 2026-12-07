import { config } from "dotenv";

// Vitest does not auto-load .env, so load the repo-root .env explicitly.
// This file lives at apps/web/test/ensure-workspace.test.ts, so ../../../.env
// resolves to the repo root.
config({ path: new URL("../../../.env", import.meta.url).pathname });

import { describe, it, expect } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { ensureUserWorkspaceWith } from "../lib/auth/ensure-workspace.js";

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

describe("ensureUserWorkspace", () => {
  it("is idempotent — calling twice yields one org", async () => {
    const { data } = await admin.auth.admin.createUser({ email: `w_${Date.now()}@t.test`, email_confirm: true });
    const userId = data.user!.id;

    const r1 = await ensureUserWorkspaceWith(admin, userId);
    const r2 = await ensureUserWorkspaceWith(admin, userId);

    expect(r1.organizationId).toBe(r2.organizationId);

    const { count } = await admin
      .from("organization_members")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId);
    expect(count).toBe(1);
  });
});
