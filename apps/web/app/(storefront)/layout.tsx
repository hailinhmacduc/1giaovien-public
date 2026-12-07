import React from "react";
import type { ReactNode } from "react";
import { createServerSupabase } from "../../lib/supabase/server.js";
import { StorefrontAuthProvider } from "../../components/store/storefront-context.js";
import { StorefrontFooter, StorefrontHeader, StorefrontMobileNav } from "../../components/store/storefront-chrome.js";

/**
 * Storefront shell for `store.1giaovien.example`.
 *
 * Deliberately lighter than `(app)`: no teacher app shell, no sidebar, no
 * persisted query cache and no workspace bootstrap. A guest may browse the
 * published catalogue, so a missing session is not a redirect to /login — the
 * chrome and every action button decide what to show from the real session.
 */
export default async function StorefrontLayout({ children }: { children: ReactNode }) {
  const supabase = await createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();

  return (
    <StorefrontAuthProvider signedIn={Boolean(user)}>
      <div className="min-h-screen bg-canvas-100 text-ink-900">
        <StorefrontHeader />
        {children}
        <StorefrontFooter />
        <StorefrontMobileNav />
      </div>
    </StorefrontAuthProvider>
  );
}
