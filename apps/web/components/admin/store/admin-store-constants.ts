import type { StoreAdminCatalogDto, StorePublishBlocker } from "../../../lib/store/types.js";

export type AdminStoreItem = StoreAdminCatalogDto["items"][number];

export const ADMIN_STORE_TYPE_LABELS = {
  MINI_APP: "Mini Game",
  TEMPLATE: "Template",
  RESOURCE: "Phần mềm / tài nguyên",
  SERVICE: "Dịch vụ",
} as const;

export const ADMIN_STORE_LIFECYCLE_LABELS = {
  DRAFT: "Bản nháp",
  PUBLISHED: "Đã xuất bản",
  HIDDEN: "Đã ẩn",
  ARCHIVED: "Đã lưu trữ",
} as const;

export const ADMIN_STORE_PUBLISH_BLOCKER_LABELS: Record<StorePublishBlocker, string> = {
  ITEM_ARCHIVED: "Mục đã lưu trữ",
  TITLE_REQUIRED: "Thiếu tên",
  SLUG_REQUIRED: "Thiếu đường dẫn",
  SUMMARY_REQUIRED: "Thiếu mô tả",
  TYPE_INVALID: "Loại chưa hợp lệ",
  ACCESS_INVALID: "Quyền truy cập chưa hợp lệ",
  PAID_FUTURE_NOT_PUBLISHABLE: "Chế độ trả phí chưa được phát hành",
  CATEGORY_INACTIVE: "Danh mục chưa hoạt động",
  CATEGORY_TYPE_MISMATCH: "Danh mục không phù hợp",
  PRIMARY_PREVIEW_REQUIRED: "Thiếu ảnh đại diện",
  PRIMARY_PREVIEW_INVALID: "Ảnh đại diện chưa hợp lệ",
  CURRENT_VERSION_REQUIRED: "Thiếu phiên bản",
  CURRENT_VERSION_INVALID: "Phiên bản chưa hợp lệ",
  DOWNLOAD_ASSET_REQUIRED: "Thiếu tệp tải về",
  DOWNLOAD_ASSET_INVALID: "Tệp tải về chưa hợp lệ",
  DEMO_ENTRY_REQUIRED: "Thiếu trang demo",
  DEMO_ASSET_INVALID: "Demo chưa hợp lệ",
  SERVICE_CONTACT_REQUIRED: "Thiếu liên hệ Zalo",
  DELETE_NEVER_PUBLISHED_ONLY: "Không thể xoá mục từng xuất bản",
};

export function preferredPublishVersion(item: AdminStoreItem) {
  return item.versions.find((version) => version.status === "DRAFT" && version.validationState !== "INVALID")
    ?? item.versions.find((version) => version.status === "PUBLISHED");
}
