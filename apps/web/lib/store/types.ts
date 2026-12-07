import type { StoreAccessType, StoreEventType, StoreItemType, StoreLifecycleState, StoreVersionStatus } from "@soanday/db";

export type StorePublicBucket = "store-public-previews" | "store-demo-bundles";
export type StoreAssetKind = "PRIMARY_PREVIEW" | "GALLERY" | "DOWNLOAD" | "DEMO_SOURCE" | "BANNER_DESKTOP" | "BANNER_MOBILE";
export type StorePublicAccessType = Extract<StoreAccessType, "FREE" | "PRO_INCLUDED" | "CONTACT">;

export type StoreQuery = {
  q: string;
  types: StoreItemType[];
  category: string | null;
  accessType: StorePublicAccessType | null;
  page: number;
  pageSize: number;
};

export type StoreCapabilitiesDto = {
  canPreview: boolean;
  canDemo: boolean;
  canDownload: boolean;
  canOpenExternal: boolean;
  requiresUpgrade: boolean;
  canContact: boolean;
};

export type StoreCardDto = {
  id: string;
  slug: string;
  itemType: StoreItemType;
  accessType: StorePublicAccessType;
  title: string;
  summary: string;
  badgeLabel: string | null;
  tags: string[];
  previewUrl: string | null;
  priceAmount?: number;
  demoVideoUrl?: string | null;
  websiteUrl?: string | null;
  /** Null whenever the price or Pro gate withholds it, so the client can never rebuild the CTA. */
  externalAccessUrl?: string | null;
  phone?: string | null;
  downloadCount: number;
  capabilities: StoreCapabilitiesDto;
};

export type StoreBannerDto = {
  id: string;
  headline: string;
  subheadline: string;
  body: string | null;
  ctaLabel: string;
  ctaHref: string;
  desktopImageUrl: string;
  mobileImageUrl: string | null;
  theme: "BLUE_GOLD";
};

export type StoreHomeDto = {
  banner: StoreBannerDto | null;
  weekly: StoreCardDto[];
  freeForPro: StoreCardDto[];
  popularServices: StoreCardDto[];
  globalSupportAvailable: boolean;
};

export type StoreCurrentVersionDto = {
  id: string;
  label: string;
  fileFormat: string | null;
  offlineSupported: boolean | null;
  requiresInternet: boolean;
  recommendedBrowser: string | null;
  compatibility: StoreCompatibilityDto;
};

export type StoreCompatibilityDto = {
  allowedConnectOrigins: string[];
};

export type StorePublicContactDto = {
  destinationUrl: string | null;
  buttonLabel: string | null;
  phone: string | null;
  websiteUrl: string | null;
  priceLabel: string | null;
  turnaroundLabel: string | null;
  supportHours: string | null;
};

export type StoreItemDetailDto = StoreCardDto & {
  descriptionMarkdown: string;
  galleryUrls: string[];
  currentVersion: StoreCurrentVersionDto | null;
  contact: StorePublicContactDto | null;
  relatedItems: StoreCardDto[];
};

export type StoreListDto = {
  query: StoreQuery;
  items: StoreCardDto[];
  total: number;
  pageCount: number;
};

export type StoreUploadSessionDto = {
  uploadId: string;
  bucket: "store-private-downloads";
  path: string;
  token: string;
  expiresAt: string;
};

export type StoreFinalizeUploadDto = {
  assetId: string;
  versionId: string | null;
  previewUrl: string | null;
  sha256: string;
};

export type StoreItemInput = {
  categoryId: string;
  slug: string;
  itemType: StoreItemType;
  accessType: StoreAccessType;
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
  externalAccessUrl?: string | null;
  primaryPreviewAssetId: string | null;
  sortOrder: number;
};

export type StoreUploadInput = {
  itemId: string | null;
  assetKind: StoreAssetKind;
  filename: string;
  mimeType: string;
  byteSize: number;
};

export type StoreFinalizeVersionInput = {
  versionLabel: string;
  releaseNotes: string | null;
  offlineSupported: boolean | null;
  requiresInternet: boolean;
  recommendedBrowser: string | null;
  allowedConnectOrigins: string[];
};

export type StoreFinalizeUploadInput = {
  version: StoreFinalizeVersionInput | null;
};

export type StoreAdminItemDto = StoreItemInput & {
  id: string;
  lifecycleState: StoreLifecycleState;
  createdAt: string;
  updatedAt: string;
};

export type StoreAdminVersionDto = {
  id: string;
  itemId: string;
  versionLabel: string;
  versionNumber: number;
  status: StoreVersionStatus;
  validationState: string | null;
};

export type StoreEventInput = {
  itemId: string;
  versionId: string | null;
  userId: string;
  eventType: StoreEventType;
  dedupeKey: string;
  metadata: Record<string, unknown>;
};

export type StorePublishBlocker =
  | "ITEM_ARCHIVED"
  | "TITLE_REQUIRED"
  | "SLUG_REQUIRED"
  | "SUMMARY_REQUIRED"
  | "TYPE_INVALID"
  | "ACCESS_INVALID"
  | "PAID_FUTURE_NOT_PUBLISHABLE"
  | "CATEGORY_INACTIVE"
  | "CATEGORY_TYPE_MISMATCH"
  | "PRIMARY_PREVIEW_REQUIRED"
  | "PRIMARY_PREVIEW_INVALID"
  | "CURRENT_VERSION_REQUIRED"
  | "CURRENT_VERSION_INVALID"
  | "DOWNLOAD_ASSET_REQUIRED"
  | "DOWNLOAD_ASSET_INVALID"
  | "DEMO_ENTRY_REQUIRED"
  | "DEMO_ASSET_INVALID"
  | "SERVICE_CONTACT_REQUIRED"
  | "DELETE_NEVER_PUBLISHED_ONLY";

export type StoreItemContactInput = {
  destinationUrl: string | null;
  buttonLabel: string;
  phone?: string | null;
  priceLabel: string | null;
  turnaroundLabel: string | null;
  supportHours: string | null;
  useGlobalFallback: boolean;
};

export type StoreAdminItemMutationInput = StoreItemInput & {
  contact?: StoreItemContactInput | null;
};

export type StoreCategoryInput = {
  id: string | null;
  key: string;
  name: string;
  description: string | null;
  iconKey: string;
  itemType: StoreItemType | null;
  sortOrder: number;
  isActive: boolean;
};

export type StoreCollectionInput = {
  id: string | null;
  key: string;
  title: string;
  isActive: boolean;
  activeFrom: string | null;
  activeUntil: string | null;
  itemIds: string[];
};

export type StoreBannerInput = {
  id: string | null;
  name: string;
  headline: string;
  subheadline: string;
  body: string | null;
  ctaLabel: string;
  ctaHref: string;
  desktopAssetId: string;
  mobileAssetId: string | null;
  theme: "BLUE_GOLD";
  sortOrder: number;
  activeFrom: string | null;
  activeUntil: string | null;
  isActive: boolean;
};

export type StoreSettingsInput = {
  globalZaloUrl: string | null;
  globalZaloLabel: string;
  supportHours: string | null;
};

export type StoreAdminAssetDto = {
  id: string;
  itemId: string | null;
  versionId: string | null;
  assetKind: StoreAssetKind;
  bucket: "store-public-previews" | "store-private-downloads" | "store-demo-bundles";
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  validationState: "STAGING" | "VALID" | "REJECTED" | "QUARANTINED";
  validationReport: {
    code: string;
    sourceSha256?: string;
    fileCount?: number;
    expandedBytes?: number;
    normalizedFormat?: string;
    cleanupPending?: boolean;
  };
  publicUrl: string | null;
};

export type StoreAdminCatalogDto = {
  items: Array<StoreAdminItemDto & {
    contact: StoreItemContactInput | null;
    versions: StoreAdminVersionDto[];
    assets: StoreAdminAssetDto[];
    stats: {
      viewCount: number;
      demoOpenCount: number;
      downloadCount: number;
      previewOpenCount: number;
      contactZaloCount: number;
      upgradeClickCount: number;
    };
    publishBlockers: StorePublishBlocker[];
  }>;
  assets: StoreAdminAssetDto[];
  categories: StoreCategoryInput[];
  collections: StoreCollectionInput[];
  banners: StoreBannerInput[];
  settings: StoreSettingsInput;
};
