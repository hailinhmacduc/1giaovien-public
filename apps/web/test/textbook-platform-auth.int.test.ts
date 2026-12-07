import { config } from "dotenv";

config({ path: new URL("../../../.env", import.meta.url).pathname });

import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";
import { PlatformAccessError, requirePlatformRole } from "../lib/textbooks/platform-auth.js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

const createdUserIds: string[] = [];

async function createAuthenticatedUser(email: string, userMetadata?: Record<string, unknown>) {
  const created = await service.auth.admin.createUser({
    email,
    password: "Passw0rd!",
    email_confirm: true,
    user_metadata: userMetadata,
  });
  if (created.error || !created.data.user) throw created.error ?? new Error("user creation failed");
  createdUserIds.push(created.data.user.id);

  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signedIn.error) throw signedIn.error;
  return { client, userId: created.data.user.id };
}

afterEach(async () => {
  for (const userId of createdUserIds.splice(0)) {
    await service.from("platform_user_roles").delete().eq("user_id", userId);
    await service.auth.admin.deleteUser(userId);
  }
});

describe("requirePlatformRole", () => {
  it("rejects an unauthenticated request", async () => {
    const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });

    await expect(requirePlatformRole(client, ["content_admin"])).rejects.toMatchObject({
      code: "unauthorized",
    });
  });

  it("rejects forged user_metadata when the database has no platform role", async () => {
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const teacher = await createAuthenticatedUser(`textbook_forged_role_${suffix}@t.test`, {
      role: "content_admin",
      platform_role: "content_admin",
    });

    await expect(requirePlatformRole(teacher.client, ["content_admin"])).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("returns only an allowed role assigned in platform_user_roles", async () => {
    const suffix = `${Date.now()}-${crypto.randomUUID()}`;
    const reviewer = await createAuthenticatedUser(`textbook_db_role_${suffix}@t.test`);
    const assigned = await service
      .from("platform_user_roles")
      .insert({ user_id: reviewer.userId, role: "content_reviewer" });
    expect(assigned.error).toBeNull();

    await expect(requirePlatformRole(reviewer.client, ["content_admin"])).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    await expect(requirePlatformRole(reviewer.client, ["content_reviewer"])).resolves.toEqual({
      userId: reviewer.userId,
      role: "content_reviewer",
    });
  });
});
