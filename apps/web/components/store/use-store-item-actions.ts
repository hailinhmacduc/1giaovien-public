"use client";

import { useState } from "react";
import { isStoreActionUrl } from "../../lib/store/urls.js";

export type StoreItemActionName = "preview" | "download" | "upgrade" | null;

export const STORE_ACTION_ERROR = {
  preview: "Không thể mở bản xem trước lúc này. Vui lòng thử lại sau.",
  download: "Không thể chuẩn bị tệp tải về lúc này. Vui lòng thử lại sau.",
  upgrade: "Không thể mở trang nâng cấp lúc này. Vui lòng thử lại sau.",
} as const;

export function storeUpgradeHref(slug: string): string {
  return `/pricing?source=store&item=${encodeURIComponent(slug)}&recommended=PRO`;
}

export function storeContactHref(slug: string): string {
  return `/store/items/${encodeURIComponent(slug)}/contact`;
}

/** Only an allowlisted absolute HTTPS action URL may be navigated to. */
function publicHttpsUrl(value: unknown): string | null {
  return isStoreActionUrl(value) ? new URL(value).toString() : null;
}

/** The upgrade endpoint may only ever send the teacher to this app's pricing page. */
function pricingPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null;
  try {
    const url = new URL(value, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname !== "/pricing") return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

function isAmbiguousNetworkFailure(error: unknown) {
  return error instanceof TypeError;
}

async function postAction(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, { method: "POST", cache: "no-store", ...init });
}

/**
 * The single implementation of the Store's authenticated actions. The catalogue
 * card and the item detail page both drive downloads, so they share one
 * signed-URL and event-recording path rather than keeping two that can drift.
 */
export function useStoreItemActions(slug: string) {
  const [busy, setBusy] = useState<StoreItemActionName>(null);
  const [error, setError] = useState<string | null>(null);

  const openPreview = async (onPreviewOpen?: (url: string) => void) => {
    setBusy("preview");
    setError(null);
    try {
      const response = await postAction(`/api/store/items/${encodeURIComponent(slug)}/preview-open`);
      if (!response.ok) throw new Error("Store public action rejected");
      const url = publicHttpsUrl((await response.json() as { url?: unknown }).url);
      if (!url) throw new Error("Store public action returned an invalid URL");
      onPreviewOpen?.(url);
    } catch {
      setError(STORE_ACTION_ERROR.preview);
    } finally {
      setBusy(null);
    }
  };

  const download = async () => {
    const idempotencyKey = crypto.randomUUID();
    setBusy("download");
    setError(null);
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await postAction(`/api/store/items/${encodeURIComponent(slug)}/download`, {
            headers: { "Idempotency-Key": idempotencyKey },
          });
          if (!response.ok) throw new Error("Store download rejected");
          const url = publicHttpsUrl((await response.json() as { url?: unknown }).url);
          if (!url) throw new Error("Store download returned an invalid URL");
          window.location.assign(url);
          return;
        } catch (requestError) {
          if (attempt === 0 && isAmbiguousNetworkFailure(requestError)) continue;
          throw requestError;
        }
      }
    } catch {
      setError(STORE_ACTION_ERROR.download);
    } finally {
      setBusy(null);
    }
  };

  const upgrade = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setBusy("upgrade");
    setError(null);
    try {
      const response = await postAction(`/api/store/items/${encodeURIComponent(slug)}/upgrade-click`);
      if (!response.ok) throw new Error("Store upgrade rejected");
      const href = pricingPath((await response.json() as { href?: unknown }).href);
      if (!href) throw new Error("Store upgrade returned an invalid path");
      window.location.assign(href);
    } catch {
      setError(STORE_ACTION_ERROR.upgrade);
    } finally {
      setBusy(null);
    }
  };

  return { busy, error, openPreview, download, upgrade };
}
