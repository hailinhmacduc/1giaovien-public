const DEFAULT_AUTH_REDIRECT = "/dashboard";

function allowedOrigins(appOrigin: string, storeOrigin?: string | null): string[] {
  const origins = [new URL(appOrigin).origin];
  if (storeOrigin) {
    try {
      origins.push(new URL(storeOrigin).origin);
    } catch {
      // Ignore an invalid Store origin; relative redirects still work.
    }
  }
  return origins;
}

/**
 * Validates a post-auth `next` value to prevent open redirects.
 *
 * - Relative paths starting with `/` (but not `//`) and pointing to the app
 *   origin are returned as-is.
 * - Absolute URLs are allowed only when their origin matches the app origin or,
 *   when configured, the Store origin.
 * - Everything else falls back to `defaultPath`.
 */
export function safeAuthRedirect(
  value: string | null,
  appOrigin: string,
  storeOrigin?: string | null,
  defaultPath = DEFAULT_AUTH_REDIRECT,
): string {
  if (!value) return defaultPath;

  if (value.includes("\\") || /[\u0000-\u001f\u007f]/u.test(value)) return defaultPath;

  const origins = allowedOrigins(appOrigin, storeOrigin);

  if (value.startsWith("/") && !value.startsWith("//")) {
    try {
      const candidate = new URL(value, appOrigin);
      if (candidate.origin === origins[0]) {
        return `${candidate.pathname}${candidate.search}${candidate.hash}`;
      }
    } catch {
      // Fall through to default.
    }
  }

  if (value.startsWith("http://") || value.startsWith("https://")) {
    try {
      const candidate = new URL(value);
      if (candidate.origin === origins[0]) {
        return `${candidate.pathname}${candidate.search}${candidate.hash}`;
      }
      if (origins.includes(candidate.origin)) {
        return candidate.toString();
      }
    } catch {
      // Fall through to default.
    }
  }

  return defaultPath;
}
