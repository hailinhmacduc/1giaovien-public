import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { FIXTURE_METADATA_PATH, STORAGE_STATE_PATH } from "./constants.js";
import { createStoreMiniAppZip } from "./fixtures/store-mini-app.js";

type StoreObjectTarget = {
  bucket: "store-public-previews" | "store-private-downloads" | "store-demo-bundles";
  path: string;
};

type StoreFixtureMetadata = {
  itemIds: string[];
  versionIds: string[];
  assetIds: string[];
  bannerIds: string[];
  collectionIds: string[];
  eventIds: string[];
  objectTargets: StoreObjectTarget[];
  reviewerUserId: string | null;
  reviewerOrganizationId: string | null;
  reviewerSubscriptionIds: string[];
};

type LocalFixture = {
  userId: string;
  organizationIds: string[];
  store?: StoreFixtureMetadata;
};

export type StoreBrowserAuth = {
  cookies: Array<{ name: string; value: string }>;
};

export type StoreWorkflowFixture = {
  rootAuth: StoreBrowserAuth;
  reviewerAuth: StoreBrowserAuth;
  teacherUserId: string;
  freeMiniAppId: string;
  proMiniAppId: string;
  serviceId: string;
  freeMiniAppSlug: "vong-quay-goi-ten";
  proMiniAppSlug: "o-chu-bi-mat-pro";
  serviceSlug: "thiet-ke-slide-theo-yeu-cau";
};

export type StoreMeasuredEvent = "DEMO_OPEN" | "DOWNLOAD" | "UPGRADE_CLICK" | "CONTACT_ZALO";

export type StoreEventSnapshot = {
  itemId: string;
  userId: string;
  eventType: StoreMeasuredEvent;
  eventIds: string[];
  statValue: number;
};

export type HomeroomStudentIntakeFixture = {
  classId: string;
  groupId: string;
  studentId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Keep the schema parameters explicit. `ReturnType<typeof createClient>` loses
// the generic defaults in supabase-js 2.109 and resolves the schema to `never`,
// which makes otherwise valid dynamic cleanup tables fail type checking.
type LocalAdmin = SupabaseClient<any, "public", "public">;

function exactRowIds(data: unknown): string[] | null {
  if (!Array.isArray(data)) return null;
  const ids: string[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string" || !UUID.test(row.id)) return null;
    ids.push(row.id);
  }
  return ids;
}

async function selectExactIds(
  admin: LocalAdmin,
  table: string,
  column: string,
  value: string,
  failures: Error[],
  label: string,
): Promise<string[] | null> {
  const result = await admin.from(table).select("id").eq(column, value);
  if (result.error) {
    failures.push(new Error(`E2E fixture cleanup: failed to query ${label}: ${result.error.message}`));
    return null;
  }
  const ids = exactRowIds(result.data);
  if (!ids) {
    failures.push(new Error(`E2E fixture cleanup: ${label} returned malformed identifiers`));
    return null;
  }
  return ids;
}

async function verifyNoExactRows(
  admin: LocalAdmin,
  table: string,
  column: string,
  value: string,
  failures: Error[],
  label: string,
): Promise<void> {
  const result = await admin.from(table).select(column).eq(column, value);
  if (result.error) {
    failures.push(new Error(`E2E fixture cleanup: failed to query ${label}: ${result.error.message}`));
    return;
  }
  if (!Array.isArray(result.data)) {
    failures.push(new Error(`E2E fixture cleanup: ${label} returned malformed rows`));
    return;
  }
  if (result.data.length > 0) failures.push(new Error(`E2E fixture cleanup: ${label} still exist (${result.data.length})`));
}

export function assertLocalSupabaseUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("E2E fixture cleanup: NEXT_PUBLIC_SUPABASE_URL must be a valid local URL");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
    throw new Error(`E2E fixture cleanup refuses non-local Supabase host ${hostname}; use localhost, 127.0.0.1, or ::1 only.`);
  }
}

export function writeFixtureMetadata(fixture: LocalFixture): void {
  fs.mkdirSync(path.dirname(FIXTURE_METADATA_PATH), { recursive: true });
  fs.writeFileSync(FIXTURE_METADATA_PATH, `${JSON.stringify(fixture)}\n`, { mode: 0o600 });
}

function readFixtureMetadata(): LocalFixture | null {
  if (!fs.existsSync(FIXTURE_METADATA_PATH)) return null;
  const parsed: unknown = JSON.parse(fs.readFileSync(FIXTURE_METADATA_PATH, "utf8"));
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("userId" in parsed) ||
    !("organizationIds" in parsed) ||
    typeof parsed.userId !== "string" ||
    !Array.isArray(parsed.organizationIds) ||
    parsed.organizationIds.length === 0 ||
    !UUID.test(parsed.userId) ||
    !parsed.organizationIds.every((id): id is string => typeof id === "string" && UUID.test(id))
  ) {
    throw new Error("E2E fixture cleanup: refusing malformed fixture metadata");
  }
  const store = "store" in parsed && parsed.store !== undefined ? parseStoreFixtureMetadata(parsed.store) : undefined;
  return { userId: parsed.userId, organizationIds: parsed.organizationIds, ...(store ? { store } : {}) };
}

function parseStoreFixtureMetadata(value: unknown): StoreFixtureMetadata {
  if (!value || typeof value !== "object") throw new Error("E2E Store fixture cleanup: refusing malformed metadata");
  const row = value as Record<string, unknown>;
  const uuidList = (key: string) => {
    const entries = row[key];
    if (!Array.isArray(entries) || !entries.every((id): id is string => typeof id === "string" && UUID.test(id))) {
      throw new Error(`E2E Store fixture cleanup: refusing malformed ${key}`);
    }
    return entries;
  };
  const objectTargets = row.objectTargets;
  if (!Array.isArray(objectTargets) || !objectTargets.every((target): target is StoreObjectTarget => {
    if (!target || typeof target !== "object") return false;
    const candidate = target as Record<string, unknown>;
    return ["store-public-previews", "store-private-downloads", "store-demo-bundles"].includes(String(candidate.bucket))
      && typeof candidate.path === "string" && candidate.path.length > 0 && !candidate.path.includes("\0");
  })) throw new Error("E2E Store fixture cleanup: refusing malformed object targets");
  const reviewerUserId = row.reviewerUserId;
  const reviewerOrganizationId = row.reviewerOrganizationId;
  if (reviewerUserId !== null && (typeof reviewerUserId !== "string" || !UUID.test(reviewerUserId))) throw new Error("E2E Store fixture cleanup: refusing malformed reviewer user id");
  if (reviewerOrganizationId !== null && (typeof reviewerOrganizationId !== "string" || !UUID.test(reviewerOrganizationId))) throw new Error("E2E Store fixture cleanup: refusing malformed reviewer organization id");
  return {
    itemIds: uuidList("itemIds"), versionIds: uuidList("versionIds"), assetIds: uuidList("assetIds"),
    bannerIds: uuidList("bannerIds"), collectionIds: uuidList("collectionIds"), eventIds: uuidList("eventIds"),
    objectTargets, reviewerUserId, reviewerOrganizationId, reviewerSubscriptionIds: uuidList("reviewerSubscriptionIds"),
  };
}

function removeLocalFixtureFiles(): void {
  fs.rmSync(STORAGE_STATE_PATH, { force: true });
  fs.rmSync(FIXTURE_METADATA_PATH, { force: true });
}

function emptyStoreMetadata(): StoreFixtureMetadata {
  return {
    itemIds: [], versionIds: [], assetIds: [], bannerIds: [], collectionIds: [], eventIds: [], objectTargets: [],
    reviewerUserId: null, reviewerOrganizationId: null, reviewerSubscriptionIds: [],
  };
}

function persistStoreMetadata(update: (store: StoreFixtureMetadata) => void): LocalFixture {
  const fixture = readFixtureMetadata();
  if (!fixture) throw new Error("E2E Store fixture: global teacher metadata is missing");
  const store = fixture.store ?? emptyStoreMetadata();
  update(store);
  const next = { ...fixture, store };
  writeFixtureMetadata(next);
  return next;
}

function addUnique(values: string[], value: string): void {
  if (!values.includes(value)) values.push(value);
}

function addObjectTarget(store: StoreFixtureMetadata, target: StoreObjectTarget): void {
  if (!store.objectTargets.some((existing) => existing.bucket === target.bucket && existing.path === target.path)) {
    store.objectTargets.push(target);
  }
}

function isMissingAuthUser(error: { message: string; status?: number } | null): boolean {
  return !!error && (error.status === 404 || error.message.toLocaleLowerCase("en-US").includes("user not found"));
}

function cookieHeader(auth: StoreBrowserAuth): string {
  return auth.cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
}

async function sessionCookies(
  supabaseUrl: string,
  anonKey: string,
  session: { access_token: string; refresh_token: string },
): Promise<StoreBrowserAuth> {
  const cookies: Array<{ name: string; value: string }> = [];
  const ssr = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => [],
      setAll: (next: Array<{ name: string; value: string }>) => cookies.push(...next.map(({ name, value }) => ({ name, value }))),
    },
  });
  const result = await ssr.auth.setSession(session);
  if (result.error || !result.data.user || cookies.length === 0) throw new Error("E2E Store fixture: could not serialize local auth session");
  return { cookies };
}

async function passwordAuth(supabaseUrl: string, anonKey: string, email: string, password: string): Promise<StoreBrowserAuth> {
  const auth = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await auth.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.session) throw new Error(`E2E Store fixture: local sign-in failed (${signedIn.error?.message ?? "missing session"})`);
  return sessionCookies(supabaseUrl, anonKey, signedIn.data.session);
}

async function primaryAdminAuth(admin: LocalAdmin, supabaseUrl: string, anonKey: string): Promise<StoreBrowserAuth> {
  const email = process.env.E2E_ROOT_ADMIN_EMAIL;
  if (!email) throw new Error("E2E_ROOT_ADMIN_EMAIL must identify a root admin provisioned on the local test database");
  const generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = generated.data.properties?.hashed_token;
  if (generated.error || !tokenHash) throw new Error(`E2E Store fixture: local root Admin link failed (${generated.error?.message ?? "missing token"})`);
  const auth = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const verified = await auth.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (verified.error || !verified.data.session) throw new Error(`E2E Store fixture: local root Admin verification failed (${verified.error?.message ?? "missing session"})`);
  return sessionCookies(supabaseUrl, anonKey, verified.data.session);
}

async function guardedAdminJson<T>(baseUrl: string, auth: StoreBrowserAuth, pathname: string, method: "GET" | "POST" | "PATCH", body?: unknown): Promise<T> {
  const response = await fetch(new URL(pathname, baseUrl), {
    method,
    headers: {
      cookie: cookieHeader(auth),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null) as T | null;
  if (!response.ok || payload === null) {
    const code = payload && typeof payload === "object" && "error" in payload
      ? JSON.stringify((payload as Record<string, unknown>).error)
      : "missing error body";
    throw new Error(`E2E Store fixture: ${method} ${pathname} failed (${response.status}; ${code})`);
  }
  return payload;
}

type AdminItemInput = {
  categoryId: string;
  slug: string;
  itemType: "MINI_APP" | "TEMPLATE" | "RESOURCE" | "SERVICE";
  accessType: "FREE" | "PRO_INCLUDED" | "CONTACT";
  title: string;
  summary: string;
  descriptionMarkdown: string;
  badgeLabel: string | null;
  tags: string[];
  educationLevels: string[];
  subjects: string[];
  gradeLevels: string[];
  priceAmount?: number;
  demoVideoUrl?: string | null;
  websiteUrl?: string | null;
  primaryPreviewAssetId: string | null;
  sortOrder: number;
  contact?: {
    destinationUrl: string;
    buttonLabel: string;
    priceLabel: string | null;
    turnaroundLabel: string | null;
    supportHours: string | null;
    useGlobalFallback: boolean;
  } | null;
};

async function guardedUpload(
  options: { baseUrl: string; supabaseUrl: string; anonKey: string; admin: LocalAdmin; auth: StoreBrowserAuth },
  input: { itemId: string | null; assetKind: "PRIMARY_PREVIEW" | "DOWNLOAD" | "BANNER_DESKTOP"; filename: string; mimeType: string; bytes: Buffer; version: null | { versionLabel: string; releaseNotes: string | null; offlineSupported: boolean | null; requiresInternet: boolean; recommendedBrowser: string | null; allowedConnectOrigins: string[] } },
): Promise<{ assetId: string; versionId: string | null }> {
  const created = await guardedAdminJson<{ upload: { uploadId: string; bucket: "store-private-downloads"; path: string; token: string } }>(options.baseUrl, options.auth, "/api/admin/store/uploads", "POST", {
    itemId: input.itemId, assetKind: input.assetKind, filename: input.filename, mimeType: input.mimeType, byteSize: input.bytes.byteLength,
  });
  const upload = created.upload;
  if (!upload || !UUID.test(upload.uploadId) || upload.bucket !== "store-private-downloads" || !upload.path || !upload.token) {
    throw new Error("E2E Store fixture: malformed guarded upload session");
  }
  persistStoreMetadata((store) => {
    addUnique(store.assetIds, upload.uploadId);
    addObjectTarget(store, { bucket: upload.bucket, path: upload.path });
  });

  const storage = createClient(options.supabaseUrl, options.anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const uploaded = await storage.storage.from(upload.bucket).uploadToSignedUrl(upload.path, upload.token, input.bytes, { contentType: input.mimeType });
  if (uploaded.error) throw new Error(`E2E Store fixture: signed Storage upload failed (${uploaded.error.message})`);

  const finalized = await guardedAdminJson<{ asset: { assetId: string; versionId: string | null } }>(options.baseUrl, options.auth, `/api/admin/store/uploads/${upload.uploadId}/finalize`, "POST", { version: input.version });
  if (!finalized.asset || finalized.asset.assetId !== upload.uploadId || (finalized.asset.versionId !== null && !UUID.test(finalized.asset.versionId))) {
    throw new Error("E2E Store fixture: malformed guarded finalize response");
  }
  const assetRow = await options.admin.from("store_assets").select("bucket, object_path").eq("id", upload.uploadId).single();
  if (assetRow.error || !assetRow.data) throw new Error(`E2E Store fixture: finalized asset readback failed (${assetRow.error?.message ?? "missing row"})`);
  persistStoreMetadata((store) => {
    addObjectTarget(store, { bucket: assetRow.data.bucket as StoreObjectTarget["bucket"], path: assetRow.data.object_path });
    if (finalized.asset.versionId) addUnique(store.versionIds, finalized.asset.versionId);
    if (input.itemId && finalized.asset.versionId && input.assetKind === "DOWNLOAD" && input.mimeType === "application/zip") {
      for (const filename of ["HUONG-DAN.txt", "app.js", "index.html", "style.css"]) {
        addObjectTarget(store, { bucket: "store-demo-bundles", path: `${input.itemId}/${finalized.asset.versionId}/${filename}` });
      }
    }
  });
  return finalized.asset;
}

export async function setupStoreWorkflowFixture(options: {
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  baseUrl: string;
}): Promise<StoreWorkflowFixture> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  const fixture = readFixtureMetadata();
  if (!fixture) throw new Error("E2E Store fixture: global teacher fixture must be established first");
  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  if (fixture.store) {
    const failures: Error[] = [];
    await cleanupStoreFixture(admin, fixture, failures);
    if (failures.length > 0) {
      throw new AggregateError(failures, `E2E Store fixture setup could not clean the previous exact allowlist: ${failures.map((failure) => failure.message).join("; ")}`);
    }
    writeFixtureMetadata({ userId: fixture.userId, organizationIds: fixture.organizationIds });
  }
  persistStoreMetadata(() => undefined);

  const reviewerEmail = `e2e-store-reviewer-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}@soanday.test`;
  const reviewerPassword = "E2e-Store-Reviewer-Passw0rd!";
  const reviewer = await admin.auth.admin.createUser({ email: reviewerEmail, password: reviewerPassword, email_confirm: true });
  if (reviewer.error || !reviewer.data.user) throw new Error(`E2E Store fixture: reviewer creation failed (${reviewer.error?.message ?? "missing user"})`);
  persistStoreMetadata((store) => { store.reviewerUserId = reviewer.data.user.id; });

  const reviewerOrganizationId = randomUUID();
  const reviewerOrganization = await admin.from("organizations").insert({ id: reviewerOrganizationId, name: "Không gian reviewer Store E2E" });
  if (reviewerOrganization.error) throw new Error(`E2E Store fixture: reviewer organization failed (${reviewerOrganization.error.message})`);
  persistStoreMetadata((store) => { store.reviewerOrganizationId = reviewerOrganizationId; });
  const reviewerMember = await admin.from("organization_members").insert({ organization_id: reviewerOrganizationId, user_id: reviewer.data.user.id, role: "owner" });
  if (reviewerMember.error) throw new Error(`E2E Store fixture: reviewer membership failed (${reviewerMember.error.message})`);
  const reviewerProfile = await admin.from("teacher_profiles").insert({ user_id: reviewer.data.user.id });
  if (reviewerProfile.error) throw new Error(`E2E Store fixture: reviewer profile failed (${reviewerProfile.error.message})`);
  const reviewerRole = await admin.from("platform_user_roles").insert({ user_id: reviewer.data.user.id, role: "content_reviewer" });
  if (reviewerRole.error) throw new Error(`E2E Store fixture: reviewer role failed (${reviewerRole.error.message})`);
  const reviewerSubscriptions = await admin.from("subscriptions").select("id").eq("team_id", reviewerOrganizationId);
  if (reviewerSubscriptions.error) throw new Error(`E2E Store fixture: reviewer subscription readback failed (${reviewerSubscriptions.error.message})`);
  persistStoreMetadata((store) => {
    for (const row of reviewerSubscriptions.data ?? []) if (typeof row.id === "string" && UUID.test(row.id)) addUnique(store.reviewerSubscriptionIds, row.id);
  });

  const [rootAuth, reviewerAuth] = await Promise.all([
    primaryAdminAuth(admin, options.supabaseUrl, options.anonKey),
    passwordAuth(options.supabaseUrl, options.anonKey, reviewerEmail, reviewerPassword),
  ]);
  const categories = await admin.from("store_categories").select("id, key");
  if (categories.error) throw new Error(`E2E Store fixture: Store category read failed (${categories.error.message})`);
  const category = (key: string) => {
    const id = categories.data?.find((row) => row.key === key)?.id;
    if (typeof id !== "string" || !UUID.test(id)) throw new Error(`E2E Store fixture: missing category ${key}`);
    return id;
  };
  const previewBytes = await sharp(path.resolve(process.cwd(), "public/login-motifs/trong-dong.png"))
    .resize(960, 540, { fit: "cover", position: "centre" }).png().toBuffer();
  const zipBytes = await createStoreMiniAppZip();
  const uploadOptions = { ...options, admin, auth: rootAuth };

  const createItem = async (input: AdminItemInput) => {
    const response = await guardedAdminJson<{ item: { id: string } }>(options.baseUrl, rootAuth, "/api/admin/store/items", "POST", input);
    if (!response.item || !UUID.test(response.item.id)) throw new Error("E2E Store fixture: malformed item response");
    persistStoreMetadata((store) => addUnique(store.itemIds, response.item.id));
    return response.item.id;
  };
  const patchItem = (id: string, input: AdminItemInput) => guardedAdminJson(options.baseUrl, rootAuth, `/api/admin/store/items/${id}`, "PATCH", input);
  const publishItem = (id: string, versionId: string | null) => guardedAdminJson(options.baseUrl, rootAuth, `/api/admin/store/items/${id}/publish`, "POST", { versionId });
  const baseItem = (categoryId: string, slug: string, title: string, accessType: "FREE" | "PRO_INCLUDED"): AdminItemInput => ({
    categoryId, slug, itemType: "MINI_APP", accessType, title,
    summary: "Mini game HTML chạy ngay trên trình duyệt, phù hợp cho hoạt động tương tác trong lớp.",
    descriptionMarkdown: "## Dễ dùng trong lớp học\n\nTải về, giải nén và mở `index.html` để sử dụng ngoại tuyến.",
    badgeLabel: accessType === "FREE" ? "Miễn phí" : "Pro", tags: ["HTML", "Tiểu học", "THCS"],
    educationLevels: ["Tiểu học", "THCS"], subjects: [], gradeLevels: [], primaryPreviewAssetId: null, sortOrder: accessType === "FREE" ? 1 : 2, contact: null,
  });

  for (const [slug, title, accessType, filename] of [
    ["vong-quay-goi-ten", "Vòng quay gọi tên", "FREE", "vong-quay-goi-ten.zip"],
    ["o-chu-bi-mat-pro", "Ô chữ bí mật Pro", "PRO_INCLUDED", "o-chu-bi-mat-pro.zip"],
  ] as const) {
    let input = baseItem(category("MINI_GAME"), slug, title, accessType);
    const itemId = await createItem(input);
    const preview = await guardedUpload(uploadOptions, { itemId, assetKind: "PRIMARY_PREVIEW", filename: `${slug}.png`, mimeType: "image/png", bytes: previewBytes, version: null });
    input = { ...input, primaryPreviewAssetId: preview.assetId };
    await patchItem(itemId, input);
    const download = await guardedUpload(uploadOptions, {
      itemId, assetKind: "DOWNLOAD", filename, mimeType: "application/zip", bytes: zipBytes,
      version: { versionLabel: "1.0.0", releaseNotes: "Fixture E2E xác định", offlineSupported: true, requiresInternet: false, recommendedBrowser: "Chrome, Edge, Safari", allowedConnectOrigins: [] },
    });
    await publishItem(itemId, download.versionId);
  }

  const pdfBytes = Buffer.from("%PDF-1.4\nStore resource fixture\n%%EOF");
  for (const [categoryKey, itemType, slug, title] of [
    ["TEMPLATE", "TEMPLATE", "mau-ke-hoach-bai-day", "Mẫu kế hoạch bài dạy"],
    ["RESOURCE", "RESOURCE", "bo-hoc-lieu-sinh-hoc", "Bộ học liệu Sinh học"],
  ] as const) {
    let input: AdminItemInput = {
      ...baseItem(category(categoryKey), slug, title, "FREE"),
      itemType,
      summary: "Tài nguyên kiểm thử cho bộ lọc dùng chung Template và Resource.",
    };
    const itemId = await createItem(input);
    const preview = await guardedUpload(uploadOptions, { itemId, assetKind: "PRIMARY_PREVIEW", filename: `${slug}.png`, mimeType: "image/png", bytes: previewBytes, version: null });
    input = { ...input, primaryPreviewAssetId: preview.assetId };
    await patchItem(itemId, input);
    const download = await guardedUpload(uploadOptions, {
      itemId, assetKind: "DOWNLOAD", filename: `${slug}.pdf`, mimeType: "application/pdf", bytes: pdfBytes,
      version: { versionLabel: "1.0.0", releaseNotes: "Fixture E2E xác định", offlineSupported: true, requiresInternet: false, recommendedBrowser: "Chrome, Edge, Safari", allowedConnectOrigins: [] },
    });
    await publishItem(itemId, download.versionId);
  }

  const serviceInput: AdminItemInput = {
    categoryId: category("SERVICE"), slug: "thiet-ke-slide-theo-yeu-cau", itemType: "SERVICE", accessType: "CONTACT",
    title: "Thiết kế slide theo yêu cầu", summary: "Thiết kế slide chuyên nghiệp, đúng nội dung và phong cách lớp học.",
    descriptionMarkdown: "## Đồng hành cùng giáo viên\n\nTrao đổi trực tiếp qua Zalo để nhận tư vấn và báo giá.", badgeLabel: "Dịch vụ",
    tags: ["Slide", "Theo yêu cầu"], educationLevels: [], subjects: [], gradeLevels: [], priceAmount: 25_000,
    demoVideoUrl: "https://www.youtube.com/embed/math-cards-grade-3", websiteUrl: "https://example.edu.vn/bo-the-toan-lop-3",
    primaryPreviewAssetId: null, sortOrder: 3,
    contact: { destinationUrl: "https://zalo.me/1giaovien-e2e", buttonLabel: "Chat Zalo ngay", priceLabel: "Liên hệ báo giá", turnaroundLabel: "1–3 ngày", supportHours: "7:00–22:00", useGlobalFallback: false },
  };
  const serviceId = await createItem(serviceInput);
  const servicePreview = await guardedUpload(uploadOptions, { itemId: serviceId, assetKind: "PRIMARY_PREVIEW", filename: "thiet-ke-slide.png", mimeType: "image/png", bytes: previewBytes, version: null });
  await patchItem(serviceId, { ...serviceInput, primaryPreviewAssetId: servicePreview.assetId });
  await publishItem(serviceId, null);

  const bannerAsset = await guardedUpload(uploadOptions, { itemId: null, assetKind: "BANNER_DESKTOP", filename: "store-banner.png", mimeType: "image/png", bytes: previewBytes, version: null });
  const banner = await guardedAdminJson<{ banner: { id: string } }>(options.baseUrl, rootAuth, "/api/admin/store/banners", "POST", {
    id: null, name: "Store E2E", headline: "Bộ mini game tương tác cho lớp học", subheadline: "Đa dạng – Sinh động – Dễ sử dụng", body: "Giúp tiết học sôi nổi hơn bao giờ hết!",
    ctaLabel: "Xem ngay bộ sưu tập", ctaHref: "/store", desktopAssetId: bannerAsset.assetId, mobileAssetId: null,
    theme: "BLUE_GOLD", sortOrder: 1, activeFrom: null, activeUntil: null, isActive: true,
  });
  if (!banner.banner || !UUID.test(banner.banner.id)) throw new Error("E2E Store fixture: malformed banner response");
  persistStoreMetadata((store) => addUnique(store.bannerIds, banner.banner.id));

  const storeRows = await admin.from("store_items").select("id, slug").in("slug", [
    "vong-quay-goi-ten", "o-chu-bi-mat-pro", "mau-ke-hoach-bai-day", "bo-hoc-lieu-sinh-hoc", "thiet-ke-slide-theo-yeu-cau",
  ]);
  if (storeRows.error || (storeRows.data?.length ?? 0) !== 5) throw new Error("E2E Store fixture: published item readback failed");
  const bySlug = new Map(storeRows.data!.map((row) => [row.slug, row.id]));
  for (const collectionInput of [
    { id: null, key: "WEEKLY", title: "Nổi bật tuần này", isActive: true, activeFrom: null, activeUntil: null, itemIds: [bySlug.get("vong-quay-goi-ten"), bySlug.get("o-chu-bi-mat-pro")] },
    { id: null, key: "FREE_FOR_PRO", title: "Miễn phí cho Pro", isActive: true, activeFrom: null, activeUntil: null, itemIds: [bySlug.get("o-chu-bi-mat-pro")] },
    { id: null, key: "POPULAR_SERVICE", title: "Dịch vụ được quan tâm", isActive: true, activeFrom: null, activeUntil: null, itemIds: [bySlug.get("thiet-ke-slide-theo-yeu-cau")] },
  ]) {
    if (!collectionInput.itemIds.every((id): id is string => typeof id === "string" && UUID.test(id))) throw new Error("E2E Store fixture: collection item missing");
    const created = await guardedAdminJson<{ collection: { id: string } }>(options.baseUrl, rootAuth, "/api/admin/store/collections", "POST", collectionInput);
    if (!created.collection || !UUID.test(created.collection.id)) throw new Error("E2E Store fixture: malformed collection response");
    persistStoreMetadata((store) => addUnique(store.collectionIds, created.collection.id));
  }

  const freeMiniAppId = bySlug.get("vong-quay-goi-ten");
  const proMiniAppId = bySlug.get("o-chu-bi-mat-pro");
  if (![freeMiniAppId, proMiniAppId, serviceId].every((id): id is string => typeof id === "string" && UUID.test(id))) {
    throw new Error("E2E Store fixture: captured item identifiers are malformed");
  }
  return {
    rootAuth,
    reviewerAuth,
    teacherUserId: fixture.userId,
    freeMiniAppId,
    proMiniAppId,
    serviceId,
    freeMiniAppSlug: "vong-quay-goi-ten",
    proMiniAppSlug: "o-chu-bi-mat-pro",
    serviceSlug: "thiet-ke-slide-theo-yeu-cau",
  };
}

export async function readStoreEventSnapshot(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  itemId: string;
  userId: string;
  eventType: StoreMeasuredEvent;
}): Promise<StoreEventSnapshot> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  if (!UUID.test(options.itemId) || !UUID.test(options.userId)) throw new Error("E2E Store event probe: refusing malformed captured identifiers");
  const statColumn = {
    DEMO_OPEN: "demo_open_count",
    DOWNLOAD: "download_count",
    UPGRADE_CLICK: "upgrade_click_count",
    CONTACT_ZALO: "contact_zalo_count",
  }[options.eventType];
  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const [events, stats] = await Promise.all([
    admin.from("store_events")
      .select("id, item_id, user_id, event_type")
      .eq("item_id", options.itemId)
      .eq("user_id", options.userId)
      .eq("event_type", options.eventType),
    admin.from("store_item_stats").select(statColumn).eq("item_id", options.itemId).maybeSingle(),
  ]);
  if (events.error || stats.error) throw new Error(`E2E Store event probe failed for ${options.eventType}`);
  const eventIds = exactRowIds(events.data);
  if (!eventIds) throw new Error(`E2E Store event probe returned malformed ${options.eventType} rows`);
  for (const row of events.data ?? []) {
    if (row.item_id !== options.itemId || row.user_id !== options.userId || row.event_type !== options.eventType) {
      throw new Error(`E2E Store event probe returned a cross-target ${options.eventType} row`);
    }
  }
  const statRow: unknown = stats.data;
  const rawStat = statRow && typeof statRow === "object" ? (statRow as Record<string, unknown>)[statColumn] : undefined;
  const statValue = rawStat === undefined ? 0 : Number(rawStat);
  if (!Number.isSafeInteger(statValue) || statValue < 0) throw new Error(`E2E Store event probe returned a malformed ${statColumn}`);
  persistStoreMetadata((store) => eventIds.forEach((id) => addUnique(store.eventIds, id)));
  return { itemId: options.itemId, userId: options.userId, eventType: options.eventType, eventIds, statValue };
}

export async function setStoreTeacherPlan(options: { supabaseUrl: string; serviceRoleKey: string; plan: "LITE" | "STANDARD" | "PRO" | "TEAM" }): Promise<void> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  const fixture = readFixtureMetadata();
  if (!fixture) throw new Error("E2E Store fixture: teacher metadata is missing");
  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const membership = await admin.from("organization_members").select("organization_id").eq("user_id", fixture.userId).limit(1).single();
  if (membership.error || !membership.data) throw new Error("E2E Store fixture: teacher organization is missing");
  const plan = await admin.from("billing_plans").select("id").eq("key", options.plan).single();
  if (plan.error || !plan.data) throw new Error(`E2E Store fixture: plan ${options.plan} is missing`);
  const price = await admin.from("billing_prices").select("id").eq("plan_id", plan.data.id).eq("billing_cycle", "MONTHLY").eq("currency", "VND").single();
  if (price.error || !price.data) throw new Error(`E2E Store fixture: price ${options.plan} is missing`);
  const updated = await admin.from("subscriptions").update({
    plan_id: plan.data.id, price_id: price.data.id, status: "ACTIVE", current_period_start: new Date(Date.now() - 60_000).toISOString(), current_period_end: new Date(Date.now() + 86_400_000).toISOString(),
  }).eq("team_id", membership.data.organization_id).eq("owner_user_id", fixture.userId).select("id").single();
  if (updated.error || !updated.data) throw new Error(`E2E Store fixture: could not set teacher plan ${options.plan}`);
}

export function captureStoreItemId(itemId: string): void {
  if (!UUID.test(itemId)) throw new Error("E2E Store fixture: refusing malformed captured item id");
  persistStoreMetadata((store) => addUnique(store.itemIds, itemId));
}

export async function captureStoreItemChildren(options: { supabaseUrl: string; serviceRoleKey: string; itemId: string }): Promise<void> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  if (!UUID.test(options.itemId)) throw new Error("E2E Store fixture: refusing malformed item child capture");
  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const [versions, assets] = await Promise.all([
    admin.from("store_item_versions").select("id, demo_prefix").eq("item_id", options.itemId),
    admin.from("store_assets").select("id, bucket, object_path, version_id").eq("item_id", options.itemId),
  ]);
  if (versions.error || assets.error) throw new Error("E2E Store fixture: could not capture item children");
  persistStoreMetadata((store) => {
    for (const version of versions.data ?? []) {
      if (typeof version.id === "string" && UUID.test(version.id)) {
        addUnique(store.versionIds, version.id);
        if (typeof version.demo_prefix === "string") for (const filename of ["HUONG-DAN.txt", "app.js", "index.html", "style.css"]) addObjectTarget(store, { bucket: "store-demo-bundles", path: `${version.demo_prefix}${filename}` });
      }
    }
    for (const asset of assets.data ?? []) {
      if (typeof asset.id === "string" && UUID.test(asset.id)) addUnique(store.assetIds, asset.id);
      if (typeof asset.bucket === "string" && typeof asset.object_path === "string") addObjectTarget(store, { bucket: asset.bucket as StoreObjectTarget["bucket"], path: asset.object_path });
    }
  });
}

async function cleanupStoreFixture(admin: LocalAdmin, fixture: LocalFixture, failures: Error[]): Promise<void> {
  const store = fixture.store;
  if (!store) return;
  const recordError = (step: string, error: { message: string } | null) => {
    if (error) failures.push(new Error(`E2E Store fixture cleanup: ${step}: ${error.message}`));
  };

  // Discover only children of the exact persisted item allowlist, then persist
  // their identifiers before deleting anything so a failed teardown is safely
  // retryable without a prefix scan or bucket listing.
  if (store.itemIds.length > 0) {
    const [events, versions, assets] = await Promise.all([
      admin.from("store_events").select("id").in("item_id", store.itemIds),
      admin.from("store_item_versions").select("id, demo_prefix").in("item_id", store.itemIds),
      admin.from("store_assets").select("id, bucket, object_path").in("item_id", store.itemIds),
    ]);
    recordError("could not discover exact events", events.error);
    recordError("could not discover exact versions", versions.error);
    recordError("could not discover exact assets", assets.error);
    if (!events.error && !versions.error && !assets.error) {
      persistStoreMetadata((metadata) => {
        for (const event of events.data ?? []) if (typeof event.id === "string" && UUID.test(event.id)) addUnique(metadata.eventIds, event.id);
        for (const version of versions.data ?? []) {
          if (typeof version.id === "string" && UUID.test(version.id)) addUnique(metadata.versionIds, version.id);
          if (typeof version.demo_prefix === "string") {
            for (const filename of ["HUONG-DAN.txt", "app.js", "index.html", "style.css"]) {
              addObjectTarget(metadata, { bucket: "store-demo-bundles", path: `${version.demo_prefix}${filename}` });
            }
          }
        }
        for (const asset of assets.data ?? []) {
          if (typeof asset.id === "string" && UUID.test(asset.id)) addUnique(metadata.assetIds, asset.id);
          if (typeof asset.bucket === "string" && typeof asset.object_path === "string") {
            addObjectTarget(metadata, { bucket: asset.bucket as StoreObjectTarget["bucket"], path: asset.object_path });
          }
        }
      });
    }
  }

  // Refresh the in-memory allowlist after the discovery checkpoint above.
  const persisted = readFixtureMetadata()?.store;
  if (!persisted) {
    failures.push(new Error("E2E Store fixture cleanup: persisted allowlist disappeared"));
    return;
  }

  if (persisted.reviewerOrganizationId) {
    const reviewerSubscriptions = await admin.from("subscriptions").select("id").eq("team_id", persisted.reviewerOrganizationId);
    recordError("could not discover exact reviewer subscriptions", reviewerSubscriptions.error);
    if (!reviewerSubscriptions.error) {
      persistStoreMetadata((metadata) => {
        for (const subscription of reviewerSubscriptions.data ?? []) {
          if (typeof subscription.id === "string" && UUID.test(subscription.id)) addUnique(metadata.reviewerSubscriptionIds, subscription.id);
        }
      });
      for (const subscription of reviewerSubscriptions.data ?? []) {
        if (typeof subscription.id === "string" && UUID.test(subscription.id)) addUnique(persisted.reviewerSubscriptionIds, subscription.id);
      }
    }
  }

  for (const target of persisted.objectTargets) {
    recordError(
      `could not remove exact object ${target.bucket}/${target.path}`,
      (await admin.storage.from(target.bucket).remove([target.path])).error,
    );
    const check = await admin.storage.from(target.bucket).download(target.path);
    if (!check.error || check.data) failures.push(new Error(`E2E Store fixture cleanup: object still exists ${target.bucket}/${target.path}`));
  }

  for (const bannerId of persisted.bannerIds) {
    recordError(`could not delete banner ${bannerId}`, (await admin.from("store_banners").delete().eq("id", bannerId)).error);
    await verifyNoExactRows(admin, "store_banners", "id", bannerId, failures, `banner ${bannerId}`);
  }
  for (const collectionId of persisted.collectionIds) {
    recordError(
      `could not delete collection items ${collectionId}`,
      (await admin.from("store_featured_collection_items").delete().eq("collection_id", collectionId)).error,
    );
    recordError(`could not delete collection ${collectionId}`, (await admin.from("store_featured_collections").delete().eq("id", collectionId)).error);
    await verifyNoExactRows(admin, "store_featured_collection_items", "collection_id", collectionId, failures, `collection items ${collectionId}`);
    await verifyNoExactRows(admin, "store_featured_collections", "id", collectionId, failures, `collection ${collectionId}`);
  }
  for (const eventId of persisted.eventIds) {
    recordError(`could not delete event ${eventId}`, (await admin.from("store_events").delete().eq("id", eventId)).error);
    await verifyNoExactRows(admin, "store_events", "id", eventId, failures, `event ${eventId}`);
  }
  for (const itemId of persisted.itemIds) {
    recordError(
      `could not clear preview pointer for item ${itemId}`,
      (await admin.from("store_items").update({ primary_preview_asset_id: null }).eq("id", itemId)).error,
    );
  }
  for (const versionId of persisted.versionIds) {
    recordError(
      `could not clear download pointer for version ${versionId}`,
      (await admin.from("store_item_versions").update({ download_asset_id: null }).eq("id", versionId)).error,
    );
    recordError(`could not delete version ${versionId}`, (await admin.from("store_item_versions").delete().eq("id", versionId)).error);
    await verifyNoExactRows(admin, "store_item_versions", "id", versionId, failures, `version ${versionId}`);
  }
  for (const assetId of persisted.assetIds) {
    recordError(`could not delete asset ${assetId}`, (await admin.from("store_assets").delete().eq("id", assetId)).error);
    await verifyNoExactRows(admin, "store_assets", "id", assetId, failures, `asset ${assetId}`);
  }
  for (const itemId of persisted.itemIds) {
    recordError(`could not delete item ${itemId}`, (await admin.from("store_items").delete().eq("id", itemId)).error);
    await verifyNoExactRows(admin, "store_events", "item_id", itemId, failures, `events for item ${itemId}`);
    await verifyNoExactRows(admin, "store_item_versions", "item_id", itemId, failures, `versions for item ${itemId}`);
    await verifyNoExactRows(admin, "store_assets", "item_id", itemId, failures, `assets for item ${itemId}`);
    await verifyNoExactRows(admin, "store_items", "id", itemId, failures, `item ${itemId}`);
  }

  if (persisted.reviewerOrganizationId) {
    for (const subscriptionId of persisted.reviewerSubscriptionIds) {
      recordError(`could not delete reviewer subscription ${subscriptionId}`, (await admin.from("subscriptions").delete().eq("id", subscriptionId).eq("team_id", persisted.reviewerOrganizationId)).error);
      await verifyNoExactRows(admin, "subscriptions", "id", subscriptionId, failures, `reviewer subscription ${subscriptionId}`);
    }
    recordError(
      `could not delete reviewer organization ${persisted.reviewerOrganizationId}`,
      (await admin.from("organizations").delete().eq("id", persisted.reviewerOrganizationId)).error,
    );
    await verifyNoExactRows(admin, "organizations", "id", persisted.reviewerOrganizationId, failures, `reviewer organization ${persisted.reviewerOrganizationId}`);
  }
  if (persisted.reviewerUserId) {
    const reviewerDelete = await admin.auth.admin.deleteUser(persisted.reviewerUserId);
    if (!isMissingAuthUser(reviewerDelete.error)) recordError(`could not delete reviewer user ${persisted.reviewerUserId}`, reviewerDelete.error);
    const reviewerCheck = await admin.auth.admin.getUserById(persisted.reviewerUserId);
    if (reviewerCheck.error?.status !== 404 && (reviewerCheck.error || reviewerCheck.data.user)) {
      failures.push(new Error(`E2E Store fixture cleanup: reviewer user ${persisted.reviewerUserId} still exists`));
    }
  }
}

/**
 * Deletes only the exact local user and personal organization persisted by
 * global setup. Never list or filter users by email/prefix: that could reach
 * fixtures from another run. Exact organization ids are deleted first so tenant
 * rows cascade even though deleting auth.users only cascades memberships.
 */
export async function cleanupLocalFixture(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
}): Promise<void> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  const fixture = readFixtureMetadata();
  if (!fixture) {
    removeLocalFixtureFiles();
    return;
  }
  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const failures: Error[] = [];
  await cleanupStoreFixture(admin, fixture, failures);
  for (const organizationId of fixture.organizationIds) {
    // subscriptions.team_id and billing_orders.team_id are both RESTRICT
    // references to organizations. Resolve child ids under this exact tenant;
    // never list by email/prefix or issue an unscoped delete.
    const subscriptionIds = await selectExactIds(
      admin,
      "subscriptions",
      "team_id",
      organizationId,
      failures,
      `subscriptions for organization ${organizationId}`,
    );
    for (const subscriptionId of subscriptionIds ?? []) {
      const periodIds = await selectExactIds(
        admin,
        "subscription_periods",
        "subscription_id",
        subscriptionId,
        failures,
        `periods for subscription ${subscriptionId}`,
      );
      const subscriptionDelete = await admin
        .from("subscriptions")
        .delete()
        .eq("id", subscriptionId)
        .eq("team_id", organizationId);
      if (subscriptionDelete.error) {
        failures.push(new Error(`E2E fixture cleanup: failed to delete subscription ${subscriptionId}: ${subscriptionDelete.error.message}`));
      }
      await verifyNoExactRows(admin, "subscriptions", "id", subscriptionId, failures, `subscription ${subscriptionId}`);
      await verifyNoExactRows(admin, "subscription_periods", "subscription_id", subscriptionId, failures, `periods for subscription ${subscriptionId}`);
      await verifyNoExactRows(admin, "quota_events", "subscription_id", subscriptionId, failures, `quota events for subscription ${subscriptionId}`);
      for (const periodId of periodIds ?? []) {
        await verifyNoExactRows(admin, "quota_buckets", "subscription_period_id", periodId, failures, `quota buckets for period ${periodId}`);
      }
    }
    await verifyNoExactRows(admin, "subscriptions", "team_id", organizationId, failures, `subscriptions for organization ${organizationId}`);

    const billingOrderIds = await selectExactIds(
      admin,
      "billing_orders",
      "team_id",
      organizationId,
      failures,
      `billing orders for organization ${organizationId}`,
    );
    for (const billingOrderId of billingOrderIds ?? []) {
      // These two tables RESTRICT deletion of their referenced billing order.
      // Other billing-order children are CASCADE/SET NULL in migration 0080.
      const rewardDelete = await admin.from("billing_referral_rewards").delete().eq("billing_order_id", billingOrderId);
      if (rewardDelete.error) failures.push(new Error(`E2E fixture cleanup: failed to delete referral rewards for order ${billingOrderId}: ${rewardDelete.error.message}`));
      const redemptionDelete = await admin.from("promo_redemptions").delete().eq("billing_order_id", billingOrderId);
      if (redemptionDelete.error) failures.push(new Error(`E2E fixture cleanup: failed to delete promo redemptions for order ${billingOrderId}: ${redemptionDelete.error.message}`));
      await verifyNoExactRows(admin, "billing_referral_rewards", "billing_order_id", billingOrderId, failures, `referral rewards for order ${billingOrderId}`);
      await verifyNoExactRows(admin, "promo_redemptions", "billing_order_id", billingOrderId, failures, `promo redemptions for order ${billingOrderId}`);
      const orderDelete = await admin
        .from("billing_orders")
        .delete()
        .eq("id", billingOrderId)
        .eq("team_id", organizationId);
      if (orderDelete.error) failures.push(new Error(`E2E fixture cleanup: failed to delete billing order ${billingOrderId}: ${orderDelete.error.message}`));
      await verifyNoExactRows(admin, "billing_orders", "id", billingOrderId, failures, `billing order ${billingOrderId}`);
    }
    await verifyNoExactRows(admin, "billing_orders", "team_id", organizationId, failures, `billing orders for organization ${organizationId}`);

    const organizationDelete = await admin.from("organizations").delete().eq("id", organizationId);
    if (organizationDelete.error) {
      failures.push(new Error(`E2E fixture cleanup: failed to delete organization ${organizationId}: ${organizationDelete.error.message}`));
      continue;
    }
    const organizationCheck = await admin.from("organizations").select("id").eq("id", organizationId).maybeSingle();
    if (organizationCheck.error || organizationCheck.data) {
      failures.push(new Error(`E2E fixture cleanup: organization ${organizationId} still exists`));
    }
  }

  const userDelete = await admin.auth.admin.deleteUser(fixture.userId);
  if (userDelete.error && !isMissingAuthUser(userDelete.error)) {
    failures.push(new Error(`E2E fixture cleanup: failed to delete user ${fixture.userId}: ${userDelete.error.message}`));
  }
  const userCheck = await admin.auth.admin.getUserById(fixture.userId);
  if (userCheck.error?.status !== 404 && (userCheck.error || userCheck.data.user)) {
    const reason = userCheck.error ? `verification failed: ${userCheck.error.message}` : "still exists";
    failures.push(new Error(`E2E fixture cleanup: user ${fixture.userId} ${reason}`));
  }
  // Retain the exact-id allowlist and browser state after a failed cleanup so
  // the next local teardown can retry safely; never erase the only recovery
  // target while reporting a failure.
  if (failures.length > 0) {
    throw new AggregateError(failures, `E2E fixture cleanup verification failed: ${failures.map((failure) => failure.message).join("; ")}`);
  }
  removeLocalFixtureFiles();
}

/**
 * Removes one E2E intake fixture by its captured IDs. Product DELETE routes
 * intentionally archive classes and memberships, so this local-only service
 * cleanup must run before the global fixture removes its parent organization.
 */
export async function cleanupHomeroomStudentIntakeFixture(options: {
  supabaseUrl: string;
  serviceRoleKey: string;
  fixture: HomeroomStudentIntakeFixture;
}): Promise<void> {
  assertLocalSupabaseUrl(options.supabaseUrl);
  const { classId, groupId, studentId } = options.fixture;
  if (![classId, groupId, studentId].every((id) => UUID.test(id))) {
    throw new Error("E2E homeroom intake cleanup: refusing malformed fixture IDs");
  }

  const admin = createClient(options.supabaseUrl, options.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const failures: Error[] = [];
  const recordError = (step: string, error: { message: string } | null) => {
    if (error) failures.push(new Error(`E2E homeroom intake cleanup: ${step}: ${error.message}`));
  };

  // The private object is not DB-cascaded. Read and remove only the exact
  // created student's stored path before its row is removed.
  const photo = await admin.from("homeroom_students").select("photo_path").eq("id", studentId).maybeSingle();
  recordError("could not read created student photo path", photo.error);
  const photoPath = (photo.data as { photo_path?: unknown } | null)?.photo_path;
  if (typeof photoPath === "string") {
    const removed = await admin.storage.from("homeroom").remove([photoPath]);
    recordError("could not remove created student photo", removed.error);
  }

  // Delete only the exact fixture chain, from children to parents. The class
  // DELETE BFF endpoint is deliberately not used here because it soft archives.
  recordError(
    "could not remove created group membership",
    (await admin.from("homeroom_group_memberships").delete().eq("group_id", groupId).eq("student_id", studentId)).error,
  );
  recordError(
    "could not remove created class membership",
    (await admin.from("homeroom_class_memberships").delete().eq("class_id", classId).eq("student_id", studentId)).error,
  );
  recordError("could not remove created student", (await admin.from("homeroom_students").delete().eq("id", studentId)).error);
  recordError("could not remove created group", (await admin.from("homeroom_groups").delete().eq("id", groupId).eq("class_id", classId)).error);
  recordError("could not remove created class", (await admin.from("homeroom_classes").delete().eq("id", classId)).error);

  const [studentCheck, groupCheck, classCheck] = await Promise.all([
    admin.from("homeroom_students").select("id").eq("id", studentId).maybeSingle(),
    admin.from("homeroom_groups").select("id").eq("id", groupId).maybeSingle(),
    admin.from("homeroom_classes").select("id").eq("id", classId).maybeSingle(),
  ]);
  for (const [label, check] of [["student", studentCheck], ["group", groupCheck], ["class", classCheck]] as const) {
    if (check.error || check.data) failures.push(new Error(`E2E homeroom intake cleanup: ${label} still exists`));
  }
  if (failures.length > 0) throw new AggregateError(failures, "E2E homeroom intake cleanup verification failed");
}
