"use client";

import React, { createContext, useContext } from "react";

/**
 * The storefront runs outside the teacher app shell, so a visitor may be a
 * signed-out guest. Components default to signed-in so a standalone render
 * (tests, previews) keeps its server-decided capabilities; the storefront
 * layout always supplies the real answer.
 */
export type StorefrontAuth = { signedIn: boolean };

const StorefrontAuthContext = createContext<StorefrontAuth>({ signedIn: true });

export function StorefrontAuthProvider({ signedIn, children }: { signedIn: boolean; children: React.ReactNode }) {
  return <StorefrontAuthContext.Provider value={{ signedIn }}>{children}</StorefrontAuthContext.Provider>;
}

export function useStorefrontAuth(): StorefrontAuth {
  return useContext(StorefrontAuthContext);
}
