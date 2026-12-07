import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseFetch } from "./lib/supabase/server-fetch.js";
import { isPublicAccessPaused, PUBLIC_PAUSE_MESSAGE, PUBLIC_PAUSE_QUERY } from "./lib/public-access.js";
import { sharedAuthCookieOptions } from "./lib/auth/cookie-options.js";

const BILLING_EXEMPT = [
  // These routes are the recovery/onboarding path for an account that does
  // not have an active plan yet. They must stay reachable so a teacher can
  // redeem an activation code or finish the profile before the paid API gate
  // applies.
  "/api/license",
  // The activation gate needs campaign copy before a user has a paid plan.
  "/api/activation-promotion",
  "/api/settings",
  "/api/analytics/page-view",
  "/api/billing/catalog",
  "/api/billing/quote",
  "/api/billing/checkout",
  "/api/billing/webhook/",
  // Admin APIs have their own database-role guards. Keeping this exemption
  // scoped to /api/admin avoids granting reviewers access to paid teacher APIs.
  "/api/admin/",
  // These endpoints are needed to activate or inspect an account before it
  // has an active subscription. Feature APIs remain behind the gate below.
  "/api/settings",
  "/api/license",
  // The ICS calendar feed is polled by a calendar app (Google/Apple/Outlook),
  // which sends no cookies and cannot log in. It authenticates by an
  // unguessable, revocable token in the URL instead of a session — see
  // apps/web/app/api/timetable/feed/[token]/lich-day.ics/route.ts.
  "/api/timetable/feed/",
];

function isExempt(pathname: string): boolean {
  return BILLING_EXEMPT.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

function copyCookies(source: NextResponse, destination: NextResponse): NextResponse {
  for (const cookie of destination.cookies.getAll()) source.cookies.set(cookie);
  return source;
}

function canonicalHostRedirect(request: NextRequest): NextResponse | null {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim();
  const host = (forwardedHost || request.headers.get("host") || request.nextUrl.hostname).split(":", 1)[0]?.toLowerCase();
  if (host !== "www.1giaovien.example") return null;

  const url = request.nextUrl.clone();
  url.protocol = "https:";
  url.hostname = "1giaovien.example";
  url.port = "";
  return NextResponse.redirect(url, 308);
}

function canonicalHost(request: NextRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim();
  return (forwardedHost || request.headers.get("host") || request.nextUrl.hostname).split(":", 1)[0]?.toLowerCase() ?? "";
}

function appOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}

function appHostname(): string {
  try {
    return new URL(appOrigin()).hostname;
  } catch {
    return "1giaovien.example";
  }
}

function storeOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_STORE_ORIGIN;
  return raw?.trim() ? raw.replace(/\/+$/, "") : null;
}

function storeHostname(): string | null {
  const origin = storeOrigin();
  if (!origin) return null;
  try {
    return new URL(origin).hostname;
  } catch {
    return null;
  }
}

const AUTH_COOKIE_MIGRATION_MARKER = "gv_auth_domain_v1";
const MIGRATION_MAX_AGE_SECONDS = 400 * 24 * 60 * 60; // ~400 days, matches @supabase/ssr default

interface SetCookieOptions {
  domain?: string;
  path?: string;
  maxAge: number;
  sameSite?: string;
  secure?: boolean;
}

function serializeSetCookieHeader(name: string, value: string, options: SetCookieOptions): string {
  let header = `${name}=${encodeURIComponent(value)}`;
  if (options.domain) header += `; Domain=${options.domain}`;
  if (options.path) header += `; Path=${options.path}`;
  if (options.maxAge !== undefined) header += `; Max-Age=${options.maxAge}`;
  if (options.sameSite) header += `; SameSite=${options.sameSite}`;
  if (options.secure) header += "; Secure";
  return header;
}

function isKnownAuthHost(host: string, appHostName: string, storeHostName: string | null): boolean {
  return host === appHostName || (storeHostName !== null && host === storeHostName);
}

function shouldMigrateCookies(
  request: NextRequest,
  appHostName: string,
  storeHostName: string | null,
): boolean {
  const options = sharedAuthCookieOptions();
  if (!options?.domain) return false;

  const host = canonicalHost(request);
  if (!isKnownAuthHost(host, appHostName, storeHostName)) return false;

  const pathname = request.nextUrl.pathname;
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.startsWith("/store-demo/")) {
    return false;
  }

  if (request.cookies.get(AUTH_COOKIE_MIGRATION_MARKER)) return false;

  return request.cookies.getAll().some((cookie) => cookie.name.startsWith("sb-"));
}

/**
 * One-time migration from host-only Supabase auth cookies to domain-scoped
 * cookies. When NEXT_PUBLIC_AUTH_COOKIE_DOMAIN is first enabled, existing
 * sessions are rewritten with the shared Domain without forcing users to log in
 * again, and a marker cookie prevents repeated rewriting.
 *
 * This runs only on HTML-page requests on the app/store hosts, never on /api
 * routes where Supabase itself refreshes cookies.
 */
function migrateAuthCookies(
  request: NextRequest,
  response: NextResponse,
  appHostName: string,
  storeHostName: string | null,
): void {
  if (!shouldMigrateCookies(request, appHostName, storeHostName)) return;

  const domain = sharedAuthCookieOptions()!.domain!;
  const sbCookies = request.cookies.getAll().filter((cookie) => cookie.name.startsWith("sb-"));

  for (const cookie of sbCookies) {
    // Delete the old host-only cookie (no Domain attribute).
    response.headers.append(
      "Set-Cookie",
      serializeSetCookieHeader(cookie.name, "", { path: "/", maxAge: 0 }),
    );
    // Re-issue the same value with the shared Domain so the session survives
    // across subdomains. Matches @supabase/ssr defaults plus Domain/Secure.
    response.headers.append(
      "Set-Cookie",
      serializeSetCookieHeader(cookie.name, cookie.value, {
        domain,
        path: "/",
        maxAge: MIGRATION_MAX_AGE_SECONDS,
        sameSite: "Lax",
        secure: true,
      }),
    );
  }

  response.headers.append(
    "Set-Cookie",
    serializeSetCookieHeader(AUTH_COOKIE_MIGRATION_MARKER, "1", {
      domain,
      path: "/",
      maxAge: MIGRATION_MAX_AGE_SECONDS,
      sameSite: "Lax",
      secure: true,
    }),
  );
}

const STATIC_OR_INTERNAL_PREFIXES = ["/_next", "/api/", "/store-demo/"];

function isStaticOrInternal(pathname: string): boolean {
  return STATIC_OR_INTERNAL_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

const APP_PATH_ALLOWLIST = [
  "/login",
  "/dashboard",
  "/lessons",
  "/admin",
  "/settings",
  "/auth",
  "/forgot-password",
  "/pricing",
  "/demo",
  "/templates",
  "/toolkit",
  "/materials",
  "/thoi-khoa-bieu",
  "/viec-can-lam",
  "/so-chu-nhiem",
  "/preschool",
];

function isAppPath(pathname: string): boolean {
  return APP_PATH_ALLOWLIST.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isStoreSlugPath(pathname: string): boolean {
  // Root plus paths made of lowercase letters, digits and hyphens. Anything else
  // is not a storefront slug and is allowed to fall through to the app/router.
  return pathname === "/" || /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(pathname);
}

/**
 * Handles requests that arrive on the dedicated Store host. Public assets,
 * API calls and legacy `/store/*` links pass through unchanged. App-only paths
 * are redirected back to the main origin. Everything else is rewritten to the
 * internal `/store/*` page tree so the storefront can own the root path.
 */
function storeHostResponse(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  if (isStaticOrInternal(pathname) || pathname.startsWith("/store")) {
    return NextResponse.next({ request });
  }

  if (isAppPath(pathname)) {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    url.hostname = appHostname();
    url.port = "";
    return NextResponse.redirect(url, 308);
  }

  if (isStoreSlugPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = `/store${pathname === "/" ? "" : pathname}`;
    return NextResponse.rewrite(url, { request });
  }

  return NextResponse.next({ request });
}

/**
 * On the main app host, HTML storefront routes live under `/store` for
 * historical reasons. Redirect them to the Store host while keeping the
 * non-HTML contact route handlers on the app host.
 */
function appHostStoreRedirect(request: NextRequest): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (pathname !== "/store" && !pathname.startsWith("/store/")) return null;

  // Keep these route handlers on the app host; they are not storefront pages.
  if (pathname === "/store/contact") return null;
  if (/^\/store\/items\/[^/]+\/contact$/.test(pathname)) return null;

  const origin = storeOrigin();
  if (!origin) return null;

  const suffix = pathname.slice("/store".length);
  const url = new URL(`${origin}${suffix}${request.nextUrl.search}${request.nextUrl.hash}`);
  return NextResponse.redirect(url.toString(), 308);
}

const LANDING_PATHS = new Set(["/", "/privacy", "/terms", "/robots.txt", "/sitemap.xml", "/icon.png", "/logo-1giaovien.png"]);
const LANDING_ASSET = /^\/(?:marketing|motifs)\/[a-z0-9-]+\.(?:png|webp|svg)$/i;

function landingOnlyResponse(request: NextRequest, isStoreHost: boolean): NextResponse {
  const { pathname } = request.nextUrl;
  const headers = { "Cache-Control": "no-store" };
  if (pathname === "/api/ops/health") {
    return NextResponse.next();
  }
  if ((!isStoreHost && LANDING_PATHS.has(pathname)) || LANDING_ASSET.test(pathname)) {
    return NextResponse.next();
  }

  if (pathname === "/pricing" || pathname.startsWith("/pricing/")) {
    return new NextResponse(PUBLIC_PAUSE_MESSAGE, { status: 410, headers });
  }
  if (pathname === "/api/billing" || pathname.startsWith("/api/billing/")) {
    return NextResponse.json({ error: { code: "BILLING_CLOSED", message: PUBLIC_PAUSE_MESSAGE } }, { status: 410, headers });
  }
  if (pathname === "/api" || pathname.startsWith("/api/") || !["GET", "HEAD"].includes(request.method)) {
    return NextResponse.json(
      { error: { code: "PUBLIC_ACCESS_PAUSED", message: PUBLIC_PAUSE_MESSAGE } },
      { status: 503, headers },
    );
  }

  const url = isStoreHost ? new URL("/", appOrigin()) : request.nextUrl.clone();
  url.pathname = "/";
  url.search = "";
  url.searchParams.set(PUBLIC_PAUSE_QUERY, "1");
  return NextResponse.redirect(url, { status: 307, headers });
}

/**
 * Defense-in-depth subscription gate. Route-level entitlement/quota checks
 * still run for the specific feature; this gate prevents an unlicensed
 * authenticated browser from reaching any paid API through DevTools.
 */
export async function middleware(request: NextRequest): Promise<NextResponse> {
  const canonicalRedirect = canonicalHostRedirect(request);
  if (canonicalRedirect) return canonicalRedirect;

  const host = canonicalHost(request);
  const storeHostName = storeHostname();
  const appHostName = appHostname();

  if (isPublicAccessPaused()) return landingOnlyResponse(request, host === storeHostName);

  if (storeHostName && host === storeHostName) {
    if (!request.nextUrl.pathname.startsWith("/api/")) {
      const response = storeHostResponse(request);
      migrateAuthCookies(request, response, appHostName, storeHostName);
      return response;
    }
    // API calls on the store host still pass through the billing gate below.
  } else if (storeHostName && host === appHostName) {
    const redirect = appHostStoreRedirect(request);
    if (redirect) return redirect;
  }

  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/") || isExempt(pathname)) {
    const response = NextResponse.next({ request });
    migrateAuthCookies(request, response, appHostName, storeHostName);
    return response;
  }

  const response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { fetch: createServerSupabaseFetch(process.env.NEXT_PUBLIC_SUPABASE_URL!) },
      cookieOptions: sharedAuthCookieOptions(),
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>) {
          for (const { name, value, options } of cookiesToSet) {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return response;
  }

  const { data: allowed, error } = await supabase.rpc("has_active_billing_subscription");
  if (error) {
    console.error("billing middleware entitlement check failed", { code: error.code });
    return copyCookies(NextResponse.json({ error: { code: "BILLING_UNAVAILABLE", message: "Billing chưa sẵn sàng." } }, { status: 503, headers: { "cache-control": "no-store" } }), response);
  }
  if (allowed !== true) {
    return copyCookies(NextResponse.json({ error: { code: "SUBSCRIPTION_REQUIRED", message: "Vui lòng chọn gói để tiếp tục." } }, { status: 402, headers: { "cache-control": "no-store" } }), response);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
