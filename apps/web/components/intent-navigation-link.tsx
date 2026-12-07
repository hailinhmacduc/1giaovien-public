"use client";

import React, { type ComponentProps } from "react";
import Link from "next/link";
import { finishNavigationIntent, startNavigationIntent, useNavigationPending } from "./navigation-progress.js";

/** Navigation feedback without any feature data provider or implicit preloading. */
export function IntentNavigationLink({ href, active: _active, onClick, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string; active?: boolean }) {
  const pending = useNavigationPending(href);
  return <Link {...props} href={href} prefetch={false} aria-busy={pending || undefined} onClick={(event) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || (props.target && props.target !== "_self") || props.download) return;
    const destination = new URL(href, window.location.href);
    if (destination.origin !== window.location.origin) return;
    if (destination.href === window.location.href) finishNavigationIntent();
    else startNavigationIntent(href);
  }} />;
}
