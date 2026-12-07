import { normalizeStoreExternalUrl, normalizeStorePhone, MAX_STORE_PRICE_AMOUNT } from "../../../lib/store/public-presentation.js";
import type { StoreAdminCatalogDto, StoreAdminItemMutationInput } from "../../../lib/store/types.js";
import type { AdminStoreItem } from "./admin-store-constants.js";

export type AdminStoreFormValue = {
  categoryId: string;
  slug: string;
  slugEdited: boolean;
  itemType: StoreAdminItemMutationInput["itemType"];
  accessType: StoreAdminItemMutationInput["accessType"];
  title: string;
  summary: string;
  descriptionMarkdown: string;
  priceAmount: string;
  demoVideoUrl: string;
  websiteUrl: string;
  externalAccessUrl: string;
  primaryPreviewAssetId: string;
  badgeLabel: string;
  tags: string;
  educationLevels: string;
  subjects: string;
  gradeLevels: string;
  sortOrder: number;
  contactUrl: string;
  contactLabel: string;
  phone: string;
  priceLabel: string;
  turnaroundLabel: string;
  supportHours: string;
  useGlobalFallback: boolean;
};

export type AdminStoreFieldError = {
  field: "title" | "slug" | "categoryId" | "summary" | "priceAmount" | "demoVideoUrl" | "websiteUrl" | "externalAccessUrl" | "contactUrl" | "phone" | "downloadFile" | "galleryImages";
  message: string;
};

export type AdminStorePendingMedia = {
  /** Pictures chosen in the Images grid, still only in the browser. */
  galleryImages: File[];
  downloadFile: File | null;
};

export const MAX_STORE_ITEM_IMAGES = 8;
const MAX_STORE_IMAGE_BYTES = 10 * 1024 * 1024;
const STORE_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];

export function createAdminStoreFormValue(item: AdminStoreItem | null, categories: StoreAdminCatalogDto["categories"]): AdminStoreFormValue {
  const firstCategory = categories.find((category) => category.isActive) ?? categories[0];
  return {
    categoryId: item?.categoryId ?? firstCategory?.id ?? "",
    slug: item?.slug ?? "",
    slugEdited: Boolean(item?.slug),
    itemType: item?.itemType ?? firstCategory?.itemType ?? "RESOURCE",
    accessType: item?.accessType ?? "FREE",
    title: item?.title ?? "",
    summary: item?.summary ?? "",
    descriptionMarkdown: item?.descriptionMarkdown ?? "",
    priceAmount: String(item?.priceAmount ?? 0),
    demoVideoUrl: item?.demoVideoUrl ?? "",
    websiteUrl: item?.websiteUrl ?? "",
    externalAccessUrl: item?.externalAccessUrl ?? "",
    primaryPreviewAssetId: item?.primaryPreviewAssetId ?? "",
    badgeLabel: item?.badgeLabel ?? "",
    tags: item?.tags.join(", ") ?? "",
    educationLevels: item?.educationLevels.join(", ") ?? "",
    subjects: item?.subjects.join(", ") ?? "",
    gradeLevels: item?.gradeLevels.join(", ") ?? "",
    sortOrder: item?.sortOrder ?? 0,
    contactUrl: item?.contact?.destinationUrl ?? "",
    contactLabel: item?.contact?.buttonLabel ?? "",
    phone: item?.contact?.phone ?? "",
    priceLabel: item?.contact?.priceLabel ?? "",
    turnaroundLabel: item?.contact?.turnaroundLabel ?? "",
    supportHours: item?.contact?.supportHours ?? "",
    useGlobalFallback: item?.contact?.useGlobalFallback ?? false,
  };
}

export function createAdminStorePendingMedia(): AdminStorePendingMedia {
  return { galleryImages: [], downloadFile: null };
}

/**
 * The server transcodes every picture to WebP and refuses anything else, so the
 * grid says no here rather than after a slow upload that was never going to land.
 */
export function validateAdminStoreImages(files: File[], alreadyStored: number): AdminStoreFieldError | null {
  if (files.length + alreadyStored > MAX_STORE_ITEM_IMAGES) {
    return error("galleryImages", `Tối đa ${MAX_STORE_ITEM_IMAGES} ảnh cho mỗi sản phẩm.`);
  }
  for (const file of files) {
    const name = file.name.trim().toLowerCase();
    if (!STORE_IMAGE_EXTENSIONS.some((extension) => name.endsWith(extension))) {
      return error("galleryImages", "Ảnh phải là JPG, PNG hoặc WebP.");
    }
    if (file.size <= 0 || file.size > MAX_STORE_IMAGE_BYTES) return error("galleryImages", "Mỗi ảnh tối đa 10 MB.");
  }
  return null;
}

export function updateTitleAndSlug(value: AdminStoreFormValue, title: string): AdminStoreFormValue {
  return { ...value, title, slug: value.slugEdited ? value.slug : slugify(title) };
}

export function validateAdminStoreForm(value: AdminStoreFormValue): AdminStoreFieldError | null {
  if (!value.categoryId) return error("categoryId", "Chọn danh mục trước khi lưu.");
  if (!value.title.trim()) return error("title", "Nhập tên sản phẩm hoặc dịch vụ.");
  if (!value.slug.trim()) return error("slug", "Nhập đường dẫn sản phẩm hoặc dịch vụ.");
  if (!value.summary.trim()) return error("summary", "Nhập mô tả ngắn.");
  if (!isValidPriceAmount(value.priceAmount)) return error("priceAmount", "Giá phải là số nguyên VND từ 0 đến 1.000.000.000.");
  if (value.demoVideoUrl.trim() && !normalizeStoreExternalUrl(value.demoVideoUrl, "demoVideo")) return error("demoVideoUrl", "Nhập URL video HTTPS hợp lệ.");
  if (value.websiteUrl.trim() && !normalizeStoreExternalUrl(value.websiteUrl, "website")) return error("websiteUrl", "Nhập URL website HTTPS hợp lệ.");
  if (value.externalAccessUrl.trim() && !normalizeStoreExternalUrl(value.externalAccessUrl, "accessLink")) return error("externalAccessUrl", "Nhập link truy cập HTTPS hợp lệ, ví dụ https://docs.google.com/...");
  if (value.contactUrl.trim() && !normalizeStoreZaloUrl(value.contactUrl)) return error("contactUrl", "Nhập URL Zalo HTTPS hợp lệ.");
  if (value.phone.trim() && !normalizeStorePhone(value.phone)) return error("phone", "Nhập số điện thoại hợp lệ.");
  return null;
}

export function toAdminStoreMutationInput(value: AdminStoreFormValue): StoreAdminItemMutationInput | null {
  if (validateAdminStoreForm(value)) return null;
  const priceAmount = Number(value.priceAmount);
  const itemType = value.itemType;
  const accessType = itemType === "SERVICE" ? "CONTACT" : value.accessType === "CONTACT" ? "FREE" : value.accessType;
  const hasContact = Boolean(
    value.contactUrl.trim()
    || value.phone.trim()
    || value.contactLabel.trim()
    || value.priceLabel.trim()
    || value.turnaroundLabel.trim()
    || value.supportHours.trim()
    || value.useGlobalFallback,
  );
  const contact = hasContact
    ? {
      destinationUrl: value.contactUrl.trim() ? normalizeStoreZaloUrl(value.contactUrl)! : null,
      buttonLabel: value.contactLabel.trim() || (value.contactUrl.trim() ? "Nhắn Zalo" : "Liên hệ"),
      phone: optionalPhone(value.phone),
      priceLabel: optional(value.priceLabel),
      turnaroundLabel: optional(value.turnaroundLabel),
      supportHours: optional(value.supportHours),
      useGlobalFallback: value.useGlobalFallback,
    }
    : null;

  return {
    categoryId: value.categoryId,
    slug: value.slug.trim(),
    itemType,
    accessType,
    title: value.title.trim(),
    summary: value.summary.trim(),
    descriptionMarkdown: value.descriptionMarkdown,
    badgeLabel: optional(value.badgeLabel),
    tags: csv(value.tags),
    educationLevels: csv(value.educationLevels),
    subjects: csv(value.subjects),
    gradeLevels: csv(value.gradeLevels),
    priceAmount,
    demoVideoUrl: optionalUrl(value.demoVideoUrl, "demoVideo"),
    websiteUrl: optionalUrl(value.websiteUrl, "website"),
    externalAccessUrl: optionalUrl(value.externalAccessUrl, "accessLink"),
    primaryPreviewAssetId: optional(value.primaryPreviewAssetId),
    sortOrder: Number.isSafeInteger(value.sortOrder) ? value.sortOrder : 0,
    contact,
  };
}

export function validateAdminStoreDownloadFile(_itemType: AdminStoreFormValue["itemType"], file: File): AdminStoreFieldError | null {
  if (!file.name.trim() || file.size <= 0) return error("downloadFile", "Chọn một tệp đính kèm hợp lệ.");
  if (file.size > 50 * 1024 * 1024) return error("downloadFile", "Tệp đính kèm tối đa 50 MB.");
  return null;
}

function slugify(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[đĐ]/gu, (letter) => letter === "đ" ? "d" : "D").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
}

function csv(value: string): string[] {
  return [...new Set(value.split(",").map((entry) => entry.trim()).filter(Boolean))];
}

function optional(value: string): string | null {
  return value.trim() || null;
}

function optionalPhone(value: string): string | null {
  return value.trim() ? normalizeStorePhone(value) : null;
}

function optionalUrl(value: string, kind: "demoVideo" | "website" | "accessLink"): string | null {
  return value.trim() ? normalizeStoreExternalUrl(value, kind) : null;
}

function normalizeStoreZaloUrl(value: string): string | null {
  const normalized = value.trim().normalize("NFC");
  if (!normalized || normalized.length > 512) return null;
  try {
    const url = new URL(normalized);
    return url.protocol === "https:"
      && url.hostname === "zalo.me"
      && url.port === ""
      && url.username === ""
      && url.password === ""
      && url.pathname !== "/"
      && url.pathname.length > 1
      && url.hash === ""
      ? normalized
      : null;
  } catch {
    return null;
  }
}

function isValidPriceAmount(value: string): boolean {
  const normalized = value.trim();
  const amount = Number(normalized);
  return normalized.length > 0 && /^\d+$/u.test(normalized) && Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_STORE_PRICE_AMOUNT;
}

function error(field: AdminStoreFieldError["field"], message: string): AdminStoreFieldError {
  return { field, message };
}
