const MAX_STORE_EXTERNAL_URL_LENGTH = 2_048;
const MAX_STORE_PHONE_INPUT_LENGTH = 32;
export const MAX_STORE_PRICE_AMOUNT = 1_000_000_000;
const KNOWN_PRIVATE_OBJECT_PATH = /\/(?:storage\/v1\/)?object\/(?:sign|authenticated|private)(?:\/|$)/iu;
const SIGNED_OBJECT_QUERY_KEYS = new Set([
  "awsaccesskeyid",
  "expires",
  "signature",
  "x-amz-algorithm",
  "x-amz-credential",
  "x-amz-date",
  "x-amz-expires",
  "x-amz-security-token",
  "x-amz-signature",
]);

export type StoreExternalUrlKind = "demoVideo" | "website" | "accessLink";

export function normalizeStoreExternalUrl(value: string, kind: StoreExternalUrlKind): string | null {
  const normalized = value.trim().normalize("NFC");
  if (normalized.length === 0 || normalized.length > MAX_STORE_EXTERNAL_URL_LENGTH) return null;

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.port) return null;
  // A fragment is meaningful in a destination people open themselves — "#gid=0"
  // picks the sheet tab — but it has no place in an embedded video or a website link.
  if (url.hash && kind !== "accessLink") return null;
  if (isKnownPrivateObjectUrl(url)) return null;
  if (kind === "website" || kind === "accessLink") return url.toString();
  return isAllowedDemoVideoUrl(url) ? url.toString() : null;
}

/**
 * Store presentation metadata must never carry a private-object coordinate or
 * a bearer-style signed URL. This intentionally targets only known Supabase
 * object routes and AWS presigned-query markers; ordinary HTTPS websites and
 * the approved Task 2 video hosts/extensions remain valid.
 */
function isKnownPrivateObjectUrl(url: URL): boolean {
  const pathname = fullyDecodeUrlComponent(url.pathname);
  if (pathname === null || KNOWN_PRIVATE_OBJECT_PATH.test(pathname)) return true;
  return [...url.searchParams.keys()].some((key) => {
    const decoded = fullyDecodeUrlComponent(key);
    return decoded === null || SIGNED_OBJECT_QUERY_KEYS.has(decoded.toLowerCase());
  });
}

function fullyDecodeUrlComponent(value: string): string | null {
  let decoded = value;
  try {
    for (let pass = 0; pass <= value.length; pass += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return decoded.normalize("NFC");
      decoded = next;
    }
  } catch {
    return null;
  }
  return null;
}

export function normalizeStorePhone(value: string): string | null {
  const normalized = value.trim().normalize("NFC");
  if (normalized.length === 0 || normalized.length > MAX_STORE_PHONE_INPUT_LENGTH) return null;
  const compact = normalized.replace(/[\s().-]/gu, "");
  if (!/^[+\d]+$/u.test(compact)) return null;

  let canonical = compact;
  if (/^0[2-9]\d{8,9}$/u.test(compact)) canonical = `+84${compact.slice(1)}`;
  else if (/^84[2-9]\d{8,9}$/u.test(compact)) canonical = `+${compact}`;

  return /^\+[1-9]\d{7,14}$/u.test(canonical) ? canonical : null;
}

export function normalizeStorePriceAmount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_STORE_PRICE_AMOUNT ? value : 0;
}

/**
 * A listed price is a purchase gate in its own right: no access mode and no Pro
 * entitlement settles it, so a priced item is never a free download.
 */
export function isPricedStoreItem(item: { priceAmount?: unknown }): boolean {
  const raw = item.priceAmount;
  if (raw === null || raw === undefined) return false;
  const amount = typeof raw === "number" ? raw : Number(String(raw).trim());
  // An unreadable amount counts as priced. Handing a paid product away for free
  // is the expensive mistake here; asking a buyer to make contact is not.
  return !Number.isFinite(amount) || amount > 0;
}

/** Services always fulfil through contact; other types do so once they carry a price. */
export function canContactStoreItem(item: { itemType: string; accessType: string; priceAmount?: unknown }): boolean {
  if (isPricedStoreItem(item)) return true;
  return item.itemType === "SERVICE" && item.accessType === "CONTACT";
}

export function formatStorePriceVnd(value: unknown): string {
  const amount = normalizeStorePriceAmount(value);
  if (amount === 0) return "Miễn phí";
  return `${String(amount).replace(/\B(?=(\d{3})+(?!\d))/gu, ".")} ₫`;
}

/**
 * What a teacher pays, said once and the same way everywhere: the catalogue
 * card, the rail and the detail header all read from here. A service with no
 * listed amount is quoted on request — it is not free.
 */
export function storePriceLabel(item: { priceAmount?: unknown; accessType: string }): string {
  if (isPricedStoreItem(item)) return formatStorePriceVnd(item.priceAmount);
  if (item.accessType === "CONTACT") return "Liên hệ để báo giá";
  if (item.accessType === "PRO_INCLUDED") return "Miễn phí cho Pro";
  return "Miễn phí";
}

/** The same statement trimmed for a badge, where a full sentence would not fit. */
export function storePriceBadgeLabel(item: { priceAmount?: unknown; accessType: string }): string {
  if (isPricedStoreItem(item)) return formatStorePriceVnd(item.priceAmount);
  if (item.accessType === "CONTACT") return "Liên hệ";
  if (item.accessType === "PRO_INCLUDED") return "Pro";
  return "Miễn phí";
}

/**
 * Vietnamese compact notation renders 12.400 as "12,4 N", which reads as a unit
 * nobody uses in this interface. K/M is what the approved design shows and what
 * teachers already recognise.
 */
export function formatStoreDownloadCount(value: unknown): string {
  const count = typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  if (count < 1_000) return new Intl.NumberFormat("vi-VN").format(count);
  // 999.999 rounds to 1.000K at one decimal, which reads worse than 1M.
  const [amount, suffix] = count < 999_950 ? [count / 1_000, "K"] : [count / 1_000_000, "M"];
  return `${new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(amount)}${suffix}`;
}

export function safeStoreWebsiteUrl(value: unknown): string | null {
  return typeof value === "string" ? normalizeStoreExternalUrl(value, "website") : null;
}

/** The "Truy cập ngay" destination, re-checked on the way out to the browser. */
export function safeStoreAccessUrl(value: unknown): string | null {
  return typeof value === "string" ? normalizeStoreExternalUrl(value, "accessLink") : null;
}

export function safeStorePhone(value: unknown): string | null {
  return typeof value === "string" ? normalizeStorePhone(value) : null;
}

export type StoreDemoVideoPresentation =
  | { kind: "embed"; url: string }
  | { kind: "link"; url: string };

export function safeStoreDemoVideo(value: unknown): StoreDemoVideoPresentation | null {
  if (typeof value !== "string") return null;
  const normalized = normalizeStoreExternalUrl(value, "demoVideo");
  if (!normalized) return null;
  const url = new URL(normalized);
  const youtubeId = youtubeVideoId(url);
  return youtubeId
    ? { kind: "embed", url: `https://www.youtube-nocookie.com/embed/${youtubeId}` }
    : { kind: "link", url: normalized };
}

function isAllowedDemoVideoUrl(url: URL): boolean {
  const pathname = url.pathname;
  if (url.hostname === "youtu.be") return /^\/[A-Za-z0-9_-]{1,128}$/u.test(pathname);
  if (url.hostname === "youtube.com" || url.hostname === "www.youtube.com" || url.hostname === "youtube-nocookie.com" || url.hostname === "www.youtube-nocookie.com") {
    if (/^\/(embed|shorts)\/[A-Za-z0-9_-]{1,128}$/u.test(pathname)) return true;
    return pathname === "/watch" && /^[A-Za-z0-9_-]{1,128}$/u.test(url.searchParams.get("v") ?? "");
  }
  return /\.(mp4|webm)$/iu.test(pathname);
}

function youtubeVideoId(url: URL): string | null {
  if (url.hostname === "youtu.be") return url.pathname.slice(1);
  if (url.hostname !== "youtube.com" && url.hostname !== "www.youtube.com" && url.hostname !== "youtube-nocookie.com" && url.hostname !== "www.youtube-nocookie.com") return null;
  if (url.pathname === "/watch") return url.searchParams.get("v");
  const match = url.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{1,128})$/u);
  return match?.[1] ?? null;
}
