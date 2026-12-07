import type { StoreAdminCatalogDto } from "../../lib/store/types.js";

export const ADMIN_STORE_ITEM_ID = "22222222-2222-4222-8222-222222222222";
export const ADMIN_STORE_CATEGORY_ID = "11111111-1111-4111-8111-111111111111";
export const ADMIN_STORE_VERSION_ID = "33333333-3333-4333-8333-333333333333";
export const ADMIN_STORE_ASSET_ID = "44444444-4444-4444-8444-444444444444";
export const ADMIN_STORE_COLLECTION_ID = "55555555-5555-4555-8555-555555555555";
export const ADMIN_STORE_SECOND_VERSION_ID = "66666666-6666-4666-8666-666666666666";
export const ADMIN_STORE_BANNER_DESKTOP_ID = "77777777-7777-4777-8777-777777777777";
export const ADMIN_STORE_BANNER_MOBILE_ID = "88888888-8888-4888-8888-888888888888";
export const ADMIN_STORE_BANNER_ID = "99999999-9999-4999-8999-999999999999";
export const ADMIN_STORE_SAVED_ITEM_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const baseFixture: StoreAdminCatalogDto = {
  items: [{
    id: ADMIN_STORE_ITEM_ID, categoryId: ADMIN_STORE_CATEGORY_ID, slug: "vong-quay-goi-ten", itemType: "MINI_APP", accessType: "PRO_INCLUDED", title: "Vòng quay gọi tên", summary: "Chọn học sinh ngẫu nhiên trong lớp.", descriptionMarkdown: "## Hướng dẫn\nDùng trực tiếp trên trình duyệt.", badgeLabel: "NỔI BẬT", tags: ["HTML", "Tiểu học"], educationLevels: ["Tiểu học"], subjects: [], gradeLevels: [], primaryPreviewAssetId: ADMIN_STORE_ASSET_ID, sortOrder: 1, lifecycleState: "DRAFT", createdAt: "2026-09-04T00:00:00.000Z", updatedAt: "2026-09-04T01:00:00.000Z", contact: null,
    versions: [{ id: ADMIN_STORE_VERSION_ID, itemId: ADMIN_STORE_ITEM_ID, versionLabel: "1.0.0", versionNumber: 1, status: "DRAFT", validationState: "VALID" }],
    assets: [{ id: ADMIN_STORE_ASSET_ID, itemId: ADMIN_STORE_ITEM_ID, versionId: null, assetKind: "PRIMARY_PREVIEW", bucket: "store-public-previews", originalFilename: "preview.png", mimeType: "image/png", byteSize: 1234, sha256: "a".repeat(64), validationState: "VALID", validationReport: { code: "VALID", normalizedFormat: "webp" }, publicUrl: "https://storage.example.test/object/public/store-public-previews/items/preview.webp" }],
    stats: { viewCount: 12, demoOpenCount: 4, downloadCount: 3, previewOpenCount: 1, contactZaloCount: 0, upgradeClickCount: 2 }, publishBlockers: [],
  }],
  assets: [{ id: ADMIN_STORE_ASSET_ID, itemId: ADMIN_STORE_ITEM_ID, versionId: null, assetKind: "PRIMARY_PREVIEW", bucket: "store-public-previews", originalFilename: "preview.png", mimeType: "image/png", byteSize: 1234, sha256: "a".repeat(64), validationState: "VALID", validationReport: { code: "VALID", normalizedFormat: "webp" }, publicUrl: "https://storage.example.test/object/public/store-public-previews/items/preview.webp" }],
  categories: [{ id: ADMIN_STORE_CATEGORY_ID, key: "MINI_GAME", name: "Mini Game", description: null, iconKey: "gamepad", itemType: "MINI_APP", sortOrder: 1, isActive: true }],
  collections: [{ id: ADMIN_STORE_COLLECTION_ID, key: "HERO", title: "Nổi bật", isActive: true, activeFrom: null, activeUntil: null, itemIds: [ADMIN_STORE_ITEM_ID] }],
  banners: [],
  settings: { globalZaloUrl: "https://zalo.me/123456789", globalZaloLabel: "Chat Zalo", supportHours: "7:00 – 22:00" },
};

export function buildAdminStoreFixture(): StoreAdminCatalogDto {
  return structuredClone(baseFixture);
}
