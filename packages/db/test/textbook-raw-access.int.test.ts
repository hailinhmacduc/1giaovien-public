import { config } from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { admin, makeTeacher } from "./helpers.js";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const rawTables = ["textbook_files", "textbook_pages", "textbook_chunks"] as const;

async function expectRawTablesDenied(client: SupabaseClient): Promise<void> {
  for (const table of rawTables) {
    const result = await client.from(table).select("id").limit(1);
    expect(result.data, `${table} must return no raw rows`).toBeNull();
    expect(result.error?.message, `${table} must be denied`).toMatch(/permission denied/iu);
  }
}

describe("textbook raw-content access", () => {
  it("denies every raw-content table to anon and an ordinary authenticated teacher", async () => {
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const teacher = await makeTeacher(`textbook_raw_denied_${suffix}@t.test`);
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });

    try {
      await expectRawTablesDenied(anon);
      await expectRawTablesDenied(teacher.client);
    } finally {
      await admin.from("organization_members").delete().eq("organization_id", teacher.orgId);
      await admin.from("organizations").delete().eq("id", teacher.orgId);
      await admin.auth.admin.deleteUser(teacher.userId);
    }
  });
});
