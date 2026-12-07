import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Service-role Supabase client for the worker. Bypasses Row Level Security so
 * the worker can write `generation_runs`, `lesson_plan_versions`,
 * `ai_usage_events` (which are SELECT-only under RLS for org members).
 *
 * SECURITY: worker/server use only. The service-role key must never reach a
 * browser — the worker is a headless process, so it never does.
 */
export function createServiceSupabase(options: { fetch?: typeof globalThis.fetch } = {}): SupabaseClient {
  const publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const fetchImpl = options.fetch ?? createInternalSupabaseFetch(publicUrl, process.env.SUPABASE_INTERNAL_URL);
  return createClient(
    publicUrl,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
    }
  );
}

const INTERNAL_PATH_PREFIXES = ["/rest/v1/", "/storage/v1/"];

/**
 * `NEXT_PUBLIC_SUPABASE_URL` is the Cloudflare-proxied public domain, so every
 * worker query used to leave the VPS and come back (~200 ms each, and
 * intermittent 522/525 — measured 2026-09-24 as lost illustration uploads and
 * lost `ai_usage_events` rows). With `SUPABASE_INTERNAL_URL` set (the Kong
 * container origin, same value the web app uses), REST and Storage calls go
 * straight to Kong on the Docker network. The client keeps the public URL, so
 * anything it derives without a request (e.g. `getPublicUrl`) stays public;
 * Auth stays on the public domain like the web app. No fallback/retry: a
 * mutation must never be replayed against another origin.
 */
export function createInternalSupabaseFetch(
  publicUrl: string,
  internalUrl: string | undefined,
): typeof globalThis.fetch | undefined {
  if (!internalUrl?.trim()) return undefined;
  const source = new URL(publicUrl);
  const target = new URL(internalUrl.trim());
  if (!/^https?:$/u.test(target.protocol) || target.username || target.password || target.pathname !== "/" || target.search || target.hash) {
    throw new Error("SUPABASE_INTERNAL_URL must be an HTTP(S) origin");
  }
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== source.origin || !INTERNAL_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
      return fetch(input, init);
    }
    url.protocol = target.protocol;
    url.host = target.host;
    if (!(input instanceof Request)) return fetch(url.toString(), init);
    const resolved = new Request(input, init);
    return fetch(new Request(url, resolved), { ...init, headers: resolved.headers, body: undefined });
  };
}
