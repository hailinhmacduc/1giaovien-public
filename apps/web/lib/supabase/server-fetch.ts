import "server-only";

/** Keep SDK Auth/cookie/Storage identity public; override only our REST transport.
 * Uses Web APIs only so API middleware can share this adapter in the Edge runtime.
 * No fallback/retry: a mutation must never be replayed against another origin.
 */
export function createServerSupabaseFetch(
  publicUrl: string,
  internalUrl = process.env.SUPABASE_INTERNAL_URL,
): typeof fetch | undefined {
  if (!internalUrl?.trim()) return undefined;
  const source = new URL(publicUrl);
  const target = new URL(internalUrl);
  if (!/^https?:$/.test(target.protocol) || target.username || target.password || target.pathname !== "/" || target.search || target.hash) {
    throw new Error("SUPABASE_INTERNAL_URL must be an HTTP(S) origin");
  }
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== source.origin || !url.pathname.startsWith("/rest/v1/")) return fetch(input, init);
    url.protocol = target.protocol;
    url.host = target.host;
    if (!(input instanceof Request)) return fetch(url.toString(), init);
    // Apply init first: replacing a consumed/locked body's Request is valid.
    const resolved = new Request(input, init);
    // Retain fetch extensions (e.g. Next's cache options), but do not attach the
    // original init body again: a replacement stream now belongs to resolved.
    // Its normalized headers also carry any generated Content-Type/boundary.
    return fetch(new Request(url, resolved), { ...init, headers: resolved.headers, body: undefined });
  };
}
