/**
 * Shared cookie options for Supabase SSR clients. When
 * NEXT_PUBLIC_AUTH_COOKIE_DOMAIN is set, auth cookies are written with that
 * domain so sessions are shared across subdomains (e.g. 1giaovien.example and
 * store.1giaovien.example). When unset, clients fall back to host-only cookies as
 * before.
 */
export function sharedAuthCookieOptions(): { domain?: string } | undefined {
  const domain = process.env.NEXT_PUBLIC_AUTH_COOKIE_DOMAIN?.trim();
  return domain ? { domain } : undefined;
}
