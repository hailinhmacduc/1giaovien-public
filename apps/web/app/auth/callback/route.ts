import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../lib/supabase/server.js";
import { ensureUserWorkspace } from "../../../lib/auth/ensure-workspace.js";
import { safeAuthRedirect } from "../../../lib/auth/safe-redirect.js";

const DEFAULT_AUTH_REDIRECT = "/dashboard";

function appOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}

function redirectToPath(path: string): NextResponse {
  const response = new NextResponse(null, { status: 307 });
  response.headers.set("Location", path);
  return response;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const flowId = searchParams.get("sb_flow_id");
  const providerError = searchParams.get("error");
  const providerErrorCode = searchParams.get("error_code");
  const next = safeAuthRedirect(searchParams.get("next"), appOrigin(), process.env.NEXT_PUBLIC_STORE_ORIGIN, DEFAULT_AUTH_REDIRECT);

  // OAuth providers return errors directly to the callback when a user
  // cancels consent or the provider cannot complete the exchange. Do not send
  // these requests through the email-confirmation route, which has a
  // different token format and would produce a misleading auth error.
  if (providerError || providerErrorCode) {
    if (providerErrorCode === "otp_expired") {
      return redirectToPath("/login?error=email_confirmation_expired");
    }

    return redirectToPath(providerError === "access_denied" || providerErrorCode === "access_denied"
      ? "/login?error=google_auth_cancelled"
      : "/login?error=google_auth_failed");
  }

  if (code) {
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );

    if (!error && data.user) {
      const workspace = await ensureUserWorkspace(data.user.id);
      return redirectToPath(workspace.needsProfileSetup ? "/settings?onboarding=1" : next);
    }

    console.error("oauth callback exchange failed", {
      code: error?.code ?? null,
      status: error?.status ?? null,
    });

    return redirectToPath("/login?error=auth_callback_failed");
  }

  // Email confirmation links created by Auth's implicit flow put the tokens in
  // the URL fragment. Fragments never reach this server route, so hand the
  // browser the fragment-aware confirmation page instead of showing a false
  // callback failure.
  return redirectToPath(`/auth/confirm?next=${encodeURIComponent(next)}`);
}
