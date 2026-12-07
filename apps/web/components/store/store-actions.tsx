"use client";

import React from "react";
import { CheckCircle2, Download, ExternalLink, Eye, MessageSquare, Sparkles } from "../ui/icons.js";
import type { StoreItemDetailDto } from "../../lib/store/types.js";
import { formatStorePriceVnd, isPricedStoreItem, safeStoreAccessUrl, safeStorePhone } from "../../lib/store/public-presentation.js";
import { storeLoginHref } from "../../lib/store/urls.js";
import { storeContactHref, storeUpgradeHref, useStoreItemActions } from "./use-store-item-actions.js";
import { useStorefrontAuth } from "./storefront-context.js";

type StoreActionsProps = {
  item: StoreItemDetailDto;
  onPreviewOpen?: (url: string) => void;
};

export function StoreActions({ item, onPreviewOpen }: StoreActionsProps) {
  const { busy, error, openPreview, download, upgrade } = useStoreItemActions(item.slug);
  const { signedIn } = useStorefrontAuth();
  const canPreview = (item.itemType === "TEMPLATE" || item.itemType === "RESOURCE") && item.capabilities.canPreview;
  const canDownload = item.capabilities.canDownload;
  // Some products are a place to go, not a file to keep. The server decides who
  // may go there; this only renders the address it was given.
  const accessUrl = item.capabilities.canOpenExternal ? safeStoreAccessUrl(item.externalAccessUrl) : null;
  const requiresUpgrade = item.itemType !== "SERVICE" && item.capabilities.requiresUpgrade;
  // Contact is no longer a service-only action: a priced item of any type is
  // bought through the seller, so the server decides who may contact.
  const canContact = item.capabilities.canContact;
  const contactPhone = safeStorePhone(item.contact?.phone);
  const isPriced = isPricedStoreItem(item);
  const purchaseUnreachable = isPriced && !canContact && !contactPhone;

  // Chỉ nói những điều máy chủ đã quyết cho chính món này. Nền tảng không thay
  // người bán hứa "vĩnh viễn", "hỗ trợ 24/7" hay "đã kiểm duyệt": giờ hỗ trợ thật
  // do người bán tự khai ở thẻ "Thông tin liên hệ".
  const assurances = [
    canDownload ? "Tải trực tiếp trên 1GIAOVIEN" : null,
    accessUrl ? "Mở ngay trên trình duyệt, không cần tải về" : null,
    requiresUpgrade ? "Đã bao gồm trong gói Pro" : null,
    isPriced && (canContact || contactPhone) ? "Người bán gửi tệp sau khi xác nhận thanh toán" : null,
  ].filter((assurance): assurance is string => assurance !== null);

  const guestActionLabel = isPriced || canContact ? "Đăng nhập để liên hệ người bán"
    : requiresUpgrade ? "Đăng nhập để nâng cấp Pro"
      : canDownload ? "Đăng nhập để tải về"
        : canPreview ? "Đăng nhập để xem trước"
          : "Đăng nhập để sử dụng";

  const busyMessage = busy === "preview" ? "Đang mở bản xem trước..."
      : busy === "download" ? "Đang chuẩn bị tệp tải về..."
        : busy === "upgrade" ? "Đang mở trang nâng cấp..." : null;

  return (
    <section aria-label="Thao tác tiện ích" className="rounded-2xl border border-soft bg-canvas-50 p-5 sm:p-6 shadow-card">
      <h2 className="font-display text-base font-bold text-ink-900">{isPriced ? "Mua tiện ích" : "Sử dụng tiện ích"}</h2>
      {isPriced ? (
        <div className="mt-3">
          <div className="text-2xl font-bold tracking-tight text-brand-700 sm:text-3xl">
            {formatStorePriceVnd(item.priceAmount)}
          </div>
          <p className="mt-1.5 text-xs leading-5 text-ink-500">Liên hệ người bán để mua và nhận tệp.</p>
        </div>
      ) : null}
      {signedIn ? (
        <div className="mt-5 flex flex-col gap-2.5">
          {canPreview ? <button type="button" disabled={busy !== null} onClick={() => void openPreview(onPreviewOpen)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-brand-200 px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"><Eye className="h-4 w-4" aria-hidden="true" />Xem trước</button> : null}
          {canDownload ? <button type="button" disabled={busy !== null} onClick={() => void download()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-jade-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-jade-800 disabled:cursor-wait disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"><Download className="h-4 w-4" aria-hidden="true" />Tải về</button> : null}
          {accessUrl ? <a href={accessUrl} target="_blank" rel="noreferrer noopener" className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-jade-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-jade-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"><ExternalLink className="h-4 w-4" aria-hidden="true" />Truy cập ngay</a> : null}
          {requiresUpgrade ? <a href={storeUpgradeHref(item.slug)} onClick={(event) => void upgrade(event)} aria-disabled={busy !== null} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gold-500 px-4 py-3 text-sm font-semibold text-gold-900 shadow-sm hover:bg-gold-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"><Eye className="h-4 w-4" aria-hidden="true" />Nâng cấp Pro</a> : null}
          {canContact ? <a href={storeContactHref(item.slug)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors"><MessageSquare className="h-4 w-4" aria-hidden="true" />{isPriced ? "Liên hệ để mua" : "Liên hệ qua Zalo"}</a> : null}
          {contactPhone ? <a href={`tel:${contactPhone}`} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-brand-200 px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors">{isPriced ? `Gọi ${contactPhone} để mua` : `Gọi ${contactPhone}`}</a> : null}
          {purchaseUnreachable ? <p className="rounded-xl border border-gold-200 bg-cream-50 px-3.5 py-3 text-sm leading-6 text-ink-700">Người bán chưa cung cấp kênh liên hệ cho sản phẩm này. Vui lòng liên hệ bộ phận hỗ trợ 1GIAOVIEN để được mua.</p> : null}
        </div>
      ) : (
        <div className="mt-5">
          <a href={storeLoginHref(`/store/${item.slug}`)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors">
            <Sparkles className="h-4 w-4" aria-hidden="true" />{guestActionLabel}
          </a>
          <p className="mt-2 text-xs leading-5 text-ink-500">Kho tiện ích xem được khi chưa đăng nhập; các thao tác tải, dùng thử, liên hệ và nâng cấp cần tài khoản 1giaovien.</p>
        </div>
      )}
      {busyMessage ? <p role="status" aria-live="polite" className="mt-3 text-sm text-ink-500">{busyMessage}</p> : null}
      {error ? <p role="status" aria-live="polite" className="mt-3 text-sm text-red-700">{error}</p> : null}
      {assurances.length ? (
        <ul className="mt-5 space-y-2.5 border-t border-canvas-200 pt-4 text-xs text-ink-700">
          {assurances.map((assurance) => (
            <li key={assurance} className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-jade-700" aria-hidden="true" />
              <span>{assurance}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
