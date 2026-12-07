import { StoreError } from "./errors.js";
import type { StorePublicBucket } from "./types.js";

const PUBLIC_BUCKETS = new Set<StorePublicBucket>(["store-public-previews", "store-demo-bundles"]);
const LOCAL_APP_PORT = "3100";
const LOCAL_STORAGE_PORT = "54321";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function isLiteralLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLocaleLowerCase("en-US");
  return normalized === "127.0.0.1" || normalized === "[::1]";
}

function parsedUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLiteralLoopbackHttp(url: URL, allowedPorts: ReadonlySet<string>): boolean {
  return url.protocol === "http:"
    && isLiteralLoopbackHostname(url.hostname)
    && allowedPorts.has(url.port)
    && url.username === ""
    && url.password === "";
}

export function isStoreLocalAppRequestUrl(value: unknown): boolean {
  const url = parsedUrl(value);
  return url !== null && isLiteralLoopbackHttp(url, new Set([LOCAL_APP_PORT]));
}

export function storeLocalAppOrigin(request: Pick<Request, "headers">): string | null {
  const host = request.headers.get("host");
  if (!host) return null;
  const candidate = parsedUrl(`http://${host}`);
  if (!candidate || !isLiteralLoopbackHttp(candidate, new Set([LOCAL_APP_PORT]))
    || candidate.pathname !== "/" || candidate.search !== "" || candidate.hash !== "") return null;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== candidate.origin) return null;
  return candidate.origin;
}

export function isStoreLocalStorageUrl(value: unknown): value is string {
  const url = parsedUrl(value);
  return url !== null && isLiteralLoopbackHttp(url, new Set([LOCAL_STORAGE_PORT]));
}

export function storeLocalDemoAdapterUrl(
  request: Pick<Request, "headers">,
  storageUrl: unknown,
  itemId: string,
  versionId: string,
): string | null {
  const appOrigin = storeLocalAppOrigin(request);
  if (!appOrigin || !isStoreLocalStorageUrl(storageUrl) || !UUID.test(itemId) || !UUID.test(versionId)) return null;
  return `${appOrigin}/store-demo/${itemId}/${versionId}/index.html`;
}

export function isStoreStorageBaseUrl(value: unknown): value is string {
  const url = parsedUrl(value);
  if (!url || url.username || url.password || url.search || url.hash || url.pathname !== "/") return false;
  return url.protocol === "https:" || isLiteralLoopbackHttp(url, new Set([LOCAL_STORAGE_PORT]));
}

export function isStoreActionUrl(value: unknown): value is string {
  const url = parsedUrl(value);
  if (!url || url.username || url.password) return false;
  return url.protocol === "https:" || isLiteralLoopbackHttp(url, new Set([LOCAL_APP_PORT, LOCAL_STORAGE_PORT]));
}

export function isAllowedZaloUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname === "zalo.me"
      && url.port === ""
      && url.username === ""
      && url.password === ""
      && url.pathname !== "/"
      && url.pathname.length > 1
      && url.hash === "";
  } catch {
    return false;
  }
}

export function storePublicObjectUrl(baseUrl: string, bucket: StorePublicBucket, path: string): string {
  if (!PUBLIC_BUCKETS.has(bucket) || !isSafeObjectPath(path)) {
    throw new StoreError("STORE_INVALID_PUBLIC_OBJECT");
  }

  if (!isStoreStorageBaseUrl(baseUrl)) throw new StoreError("STORE_INVALID_PUBLIC_OBJECT");
  const base = new URL(baseUrl);

  const encodedPath = path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
  return `${base.origin}/storage/v1/object/public/${bucket}/${encodedPath}`;
}

function isSafeObjectPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 1024 || path.startsWith("/") || path.endsWith("/")) return false;
  return path.split("/").every((segment) => segment.length > 0
    && segment !== "."
    && segment !== ".."
    && !/[\\\u0000-\u001f\u007f]/u.test(segment));
}

function baseAppOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}

function baseStoreOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_STORE_ORIGIN;
  return raw?.trim() ? raw.replace(/\/+$/, "") : null;
}

function normalizePath(path: string): string {
  return path.startsWith("/") ? path : `/${path}`;
}

/** Public URL for a Store path. Falls back to `/store${path}` when the Store origin is not configured. */
export function storeHref(path: string): string {
  const storeOrigin = baseStoreOrigin();
  if (storeOrigin) return `${storeOrigin}${normalizePath(path)}`;
  const normalized = normalizePath(path);
  return `/store${normalized === "/" ? "" : normalized}`;
}

/** Link back to the main app. Returns the path unchanged when the Store origin is not configured. */
export function appHref(path: string): string {
  const storeOrigin = baseStoreOrigin();
  if (!storeOrigin) return normalizePath(path);
  return `${baseAppOrigin()}${normalizePath(path)}`;
}

/**
 * Login URL that returns the visitor to the Store after authentication.
 * When the Store origin is not configured it stays on the same host.
 */
export function storeLoginHref(returnPath: string): string {
  const storeOrigin = baseStoreOrigin();
  const next = storeOrigin ? `${storeOrigin}${normalizePath(returnPath)}` : normalizePath(returnPath);
  const loginBase = storeOrigin ? baseAppOrigin() : "";
  return `${loginBase}/login?next=${encodeURIComponent(next)}`;
}
