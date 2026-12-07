import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";

config({ path: new URL("../../../.env", import.meta.url).pathname });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const cleanupUserIds: string[] = [];
const cleanupOrganizationIds: string[] = [];
const cleanupItemIds: string[] = [];

async function makeTeacher(email: string) {
  const created = await admin.auth.admin.createUser({ email, password: "Passw0rd!", email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user!.id;
  const organization = await admin.from("organizations").insert({ name: `Org ${email}` }).select("id").single();
  if (organization.error) throw organization.error;
  const member = await admin.from("organization_members").insert({ organization_id: organization.data.id, user_id: userId, role: "owner" });
  if (member.error) throw member.error;
  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await client.auth.signInWithPassword({ email, password: "Passw0rd!" });
  if (signedIn.error) throw signedIn.error;
  return { client, userId, organizationId: organization.data.id };
}

async function seedPublishedItem(createdBy: string) {
  const category = await admin.from("store_categories").select("id").eq("key", "MINI_GAME").single();
  if (category.error) throw category.error;
  const slug = `published-item-${crypto.randomUUID()}`;
  const item = await admin.from("store_items").insert({
    category_id: category.data.id,
    slug,
    item_type: "MINI_APP",
    access_type: "FREE",
    lifecycle_state: "PUBLISHED",
    title: "Published item",
    summary: "A published Store catalog item",
    created_by: createdBy,
    updated_by: createdBy,
    published_at: new Date().toISOString(),
  }).select("id, slug").single();
  if (item.error) throw item.error;
  cleanupItemIds.push(item.data.id);
  return item.data;
}

describe("Store RLS", () => {
  afterAll(async () => {
    if (cleanupItemIds.length) await admin.from("store_items").delete().in("id", cleanupItemIds);
    if (cleanupOrganizationIds.length) await admin.from("organizations").delete().in("id", cleanupOrganizationIds);
    for (const userId of cleanupUserIds) await admin.auth.admin.deleteUser(userId);
  });

  it("allows teachers to read only published catalog items and denies all Store writes", async () => {
    const teacher = await makeTeacher(`store_rls_${crypto.randomUUID()}@example.test`);
    cleanupUserIds.push(teacher.userId);
    cleanupOrganizationIds.push(teacher.organizationId);
    const published = await seedPublishedItem(teacher.userId);
    const anonymous = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });

    expect((await anonymous.from("store_items").select("id")).error?.code).toBe("42501");
    expect((await teacher.client.from("store_items").select("slug").eq("id", published.id)).data).toEqual([{ slug: published.slug }]);

    const draftPayload = {
      category_id: (await admin.from("store_categories").select("id").eq("key", "MINI_GAME").single()).data!.id,
      slug: `draft-item-${crypto.randomUUID()}`,
      item_type: "MINI_APP",
      access_type: "FREE",
      title: "Draft item",
      summary: "A private Store catalog item",
      created_by: teacher.userId,
      updated_by: teacher.userId,
    };
    expect((await teacher.client.from("store_items").insert(draftPayload)).error?.code).toBe("42501");
  });

  it("keeps contact destinations and Store telemetry service-only", async () => {
    const teacher = await makeTeacher(`store_rls_private_${crypto.randomUUID()}@example.test`);
    cleanupUserIds.push(teacher.userId);
    cleanupOrganizationIds.push(teacher.organizationId);
    expect((await teacher.client.from("store_item_contacts").select("destination_url")).error?.code).toBe("42501");
    expect((await teacher.client.from("store_events").select("id")).error?.code).toBe("42501");
    expect((await teacher.client.from("store_events").insert({
      item_id: crypto.randomUUID(), user_id: teacher.userId, event_type: "VIEW", dedupe_key: crypto.randomUUID(),
    })).error?.code).toBe("42501");
    expect((await teacher.client.from("store_item_stats").upsert({ item_id: crypto.randomUUID(), download_count: 999 })).error?.code).toBe("42501");
  });

  it("denies teachers direct access to raw Store asset metadata", async () => {
    // Break caught: an authenticated SELECT grant reveals original filenames, SHA-256 values, validation reports, and object paths.
    const teacher = await makeTeacher(`store_rls_assets_${crypto.randomUUID()}@example.test`);
    cleanupUserIds.push(teacher.userId);
    cleanupOrganizationIds.push(teacher.organizationId);
    const published = await seedPublishedItem(teacher.userId);
    const asset = await admin.from("store_assets").insert({
      item_id: published.id,
      asset_kind: "PRIMARY_PREVIEW",
      bucket: "store-public-previews",
      object_path: `${published.id}/cover.webp`,
      original_filename: "teacher-private-name.webp",
      mime_type: "image/webp",
      byte_size: 123,
      sha256: "a".repeat(64),
      validation_state: "VALID",
      validation_report: { internal: "must-not-leak" },
      created_by: teacher.userId,
    }).select("id").single();
    if (asset.error) throw asset.error;

    const direct = await teacher.client.from("store_assets").select("original_filename, sha256, validation_report, object_path").eq("id", asset.data.id);

    expect(direct.error?.code).toBe("42501");
    expect(direct.data).toBeNull();
  });
});
