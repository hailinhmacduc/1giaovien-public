"use client";

import React, { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";

export const APP_NAVIGATION_START_EVENT = "app-navigation-start";
export const APP_NAVIGATION_END_EVENT = "app-navigation-end";
const NAVIGATION_INTENT_TIMEOUT_MS = 15_000;

type NavigationIntent = {
  href: string;
  id: number;
};

let currentIntent: NavigationIntent | null = null;
let intentSequence = 0;
let intentTimeout: ReturnType<typeof setTimeout> | null = null;
const intentListeners = new Set<() => void>();

function emitIntentChange() {
  for (const listener of intentListeners) listener();
}

function subscribeToIntent(listener: () => void) {
  intentListeners.add(listener);
  return () => intentListeners.delete(listener);
}

function intentSnapshot() {
  return currentIntent;
}

function serverIntentSnapshot(): NavigationIntent | null {
  return null;
}

function dispatchIntentEvent(name: string, intent: NavigationIntent) {
  window.dispatchEvent(new CustomEvent<NavigationIntent>(name, { detail: intent }));
}

/** Starts one bounded intent. A newer destination always supersedes it. */
export function startNavigationIntent(href: string): number {
  const previous = currentIntent;
  if (intentTimeout) clearTimeout(intentTimeout);
  if (previous) dispatchIntentEvent(APP_NAVIGATION_END_EVENT, previous);

  const intent = { href, id: ++intentSequence };
  currentIntent = intent;
  intentTimeout = setTimeout(() => finishNavigationIntent(intent.id), NAVIGATION_INTENT_TIMEOUT_MS);
  emitIntentChange();
  dispatchIntentEvent(APP_NAVIGATION_START_EVENT, intent);
  return intent.id;
}

/** Completes/cancels only the named intent so stale work cannot clear a newer one. */
export function finishNavigationIntent(intentId?: number) {
  if (!currentIntent || (intentId !== undefined && currentIntent.id !== intentId)) return;
  const completed = currentIntent;
  currentIntent = null;
  if (intentTimeout) clearTimeout(intentTimeout);
  intentTimeout = null;
  emitIntentChange();
  dispatchIntentEvent(APP_NAVIGATION_END_EVENT, completed);
}

export function useNavigationPending(href: string) {
  const intent = useSyncExternalStore(subscribeToIntent, intentSnapshot, serverIntentSnapshot);
  return intent?.href === href;
}

function routeKey(pathname: string, search: string) {
  return search ? `${pathname}?${search}` : pathname;
}

function destinationKey(href: string) {
  const destination = new URL(href, window.location.origin);
  return routeKey(destination.pathname, destination.searchParams.toString());
}

/** Global feedback for an intent while the previous route remains truthful. */
export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const intent = useSyncExternalStore(subscribeToIntent, intentSnapshot, serverIntentSnapshot);
  const committedRoute = routeKey(pathname, searchParams.toString());

  useEffect(() => () => finishNavigationIntent(), []);

  useEffect(() => {
    if (intent && destinationKey(intent.href) === committedRoute) {
      finishNavigationIntent(intent.id);
    }
  }, [committedRoute, intent]);

  if (!intent) return null;

  return (
    <div
      aria-label="Đang chuyển trang"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-brand-100"
      role="progressbar"
    >
      <div className="h-full w-2/5 motion-safe:animate-pulse rounded-full bg-brand-500" />
    </div>
  );
}
