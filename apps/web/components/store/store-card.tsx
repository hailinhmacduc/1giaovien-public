"use client";

import Image from "next/image";
import Link from "next/link";
import React from "react";
import { Download, ExternalLink, Gamepad2, Library, MessageSquare, Sparkles } from "../ui/icons.js";
import { formatStoreDownloadCount, isPricedStoreItem, safeStoreAccessUrl, storePriceLabel } from "../../lib/store/public-presentation.js";
import { storeLoginHref } from "../../lib/store/urls.js";
import type { StoreCardDto } from "../../lib/store/types.js";
import { storeContactHref, storeUpgradeHref, useStoreItemActions } from "./use-store-item-actions.js";
import { useStorefrontAuth } from "./storefront-context.js";

function itemIcon(item: StoreCardDto) {
  if (item.itemType === "MINI_APP") return Gamepad2;
  if (item.itemType === "SERVICE") return MessageSquare;
  return Library;
}

function itemTypeLabel(item: StoreCardDto): string {
  if (item.itemType === "MINI_APP") return "Mini Game";
  if (item.itemType === "SERVICE") return "Dịch vụ";
  return item.itemType === "TEMPLATE" ? "Template" : "Tài nguyên";
}

/** A real preview image, or a deterministic colour block with the type icon. */
const FALLBACK_PALETTE: Record<StoreCardDto["itemType"], [string, string]> = {
  MINI_APP: ["#3569f6", "#1c3fac"],
  TEMPLATE: ["#2f8cf0", "#18539e"],
  RESOURCE: ["#e9a23b", "#b3651a"],
  SERVICE: ["#1fb489", "#0a6b52"],
};

/** Priced items lead with the amount, the way a shop listing does. */
function priceClass(item: StoreCardDto): string {
  if (isPricedStoreItem(item)) return "text-gold-800";
  return item.accessType === "CONTACT" ? "text-brand-700" : "text-jade-800";
}

const PRIMARY_CLASS = "inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-center text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait disabled:opacity-70";
const SECONDARY_CLASS = "inline-flex min-w-0 items-center justify-center rounded-lg border border-brand-200 px-3 py-2 text-center text-xs font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

function accessBadge(item: StoreCardDto): { label: string; className: string } | null {
  if (isPricedStoreItem(item)) return null;
  if (item.accessType === "PRO_INCLUDED" || item.capabilities.requiresUpgrade) return { label: "PRO", className: "bg-gold-400 text-gold-900" };
  if (item.accessType === "FREE") return { label: "MIỄN PHÍ", className: "bg-emerald-600 text-white" };
  return null;
}

export function StoreCard({ item, priority = false }: { item: StoreCardDto; priority?: boolean }) {
  const { busy, error, download, upgrade } = useStoreItemActions(item.slug);
  const { signedIn } = useStorefrontAuth();
  const Icon = itemIcon(item);
  const href = `/store/${item.slug}`;
  const priced = isPricedStoreItem(item);
  const downloadLabel = item.itemType === "TEMPLATE" ? "Tải mẫu" : "Tải về";
  const accessUrl = item.capabilities.canOpenExternal ? safeStoreAccessUrl(item.externalAccessUrl) : null;
  const badge = accessBadge(item);
  const [from, to] = FALLBACK_PALETTE[item.itemType];

  const guestActionLabel = item.capabilities.canDownload ? "Đăng nhập để tải"
    : item.capabilities.canContact || priced ? "Đăng nhập để liên hệ"
      : item.capabilities.requiresUpgrade ? "Đăng nhập để nâng cấp"
        : "Đăng nhập để xem";

  return (
    <article className="store-card group flex min-w-0 flex-col overflow-hidden rounded-xl border border-soft bg-canvas-50 shadow-card transition hover:-translate-y-0.5 hover:border-brand-200">
      <Link href={href} prefetch={false} aria-label={`Xem chi tiết ${item.title}`} className="relative block aspect-[4/3] overflow-hidden bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
        {item.previewUrl
          ? <Image src={item.previewUrl} alt="" fill unoptimized priority={priority} className="object-cover transition duration-300 group-hover:scale-[1.03]" sizes="(min-width: 1024px) 20vw, (min-width: 640px) 33vw, 50vw" />
          : <span className="flex h-full w-full items-center justify-center" style={{ backgroundImage: `linear-gradient(145deg, ${from}, ${to})` }}><Icon className="h-10 w-10 text-white/90" aria-hidden="true" /><span className="sr-only">Chưa có ảnh xem trước</span></span>}
        <span className="pointer-events-none absolute left-2 top-2 flex flex-col items-start gap-1">
          {badge ? <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${badge.className}`}>{badge.label}</span> : null}
          {item.badgeLabel ? <span className="rounded bg-canvas-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">{item.badgeLabel}</span> : null}
        </span>
      </Link>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">{itemTypeLabel(item)}</span>
        <Link href={href} prefetch={false} className="line-clamp-2 font-display text-sm font-bold leading-snug text-ink-900 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">{item.title}</Link>
        {item.summary ? <p className="line-clamp-2 text-xs leading-5 text-ink-500">{item.summary}</p> : null}
        <p className={`mt-1 text-base font-bold ${priceClass(item)}`}>{storePriceLabel(item)}</p>
        <p className="mt-auto flex items-center gap-1 pt-1 text-[11px] text-ink-500"><Download className="h-3 w-3" aria-hidden="true" />{formatStoreDownloadCount(item.downloadCount)} lượt tải</p>
        <div className="mt-2 grid gap-2">
          {signedIn ? (
            <>
              {item.capabilities.canDownload
                ? <button type="button" disabled={busy !== null} onClick={() => void download()} className={`${PRIMARY_CLASS} w-full bg-jade-700 text-white hover:bg-jade-800`}><Download className="h-3.5 w-3.5" aria-hidden="true" />{busy === "download" ? "Đang chuẩn bị..." : downloadLabel}</button>
                : accessUrl
                  ? <a href={accessUrl} target="_blank" rel="noreferrer noopener" className={`${PRIMARY_CLASS} w-full bg-jade-700 text-white hover:bg-jade-800`}><ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />Truy cập ngay</a>
                  : item.capabilities.canContact
                    ? <a href={storeContactHref(item.slug)} className={`${PRIMARY_CLASS} w-full bg-brand-600 text-white hover:bg-brand-700`}><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />{priced ? "Liên hệ để mua" : "Chat Zalo ngay"}</a>
                    : item.capabilities.requiresUpgrade && item.itemType !== "SERVICE"
                      ? <a href={storeUpgradeHref(item.slug)} onClick={(event) => void upgrade(event)} aria-disabled={busy !== null} className={`${PRIMARY_CLASS} w-full bg-gold-500 text-gold-900 hover:bg-gold-400`}><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />Nâng cấp Pro</a>
                      : null}
            </>
          ) : (
            <Link href={storeLoginHref(href)} className={`${PRIMARY_CLASS} w-full bg-brand-600 text-white hover:bg-brand-700`}><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{guestActionLabel}</Link>
          )}
          <Link href={href} prefetch={false} className={SECONDARY_CLASS}>Xem chi tiết</Link>
        </div>
      </div>
      {error ? <p role="status" aria-live="polite" className="border-t border-soft px-3 py-2 text-xs text-red-700">{error}</p> : null}
    </article>
  );
}
