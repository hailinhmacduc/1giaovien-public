"use client";

import Image from "next/image";
import Link from "next/link";
import React, { useState } from "react";
import { ArrowLeft, Download, Gamepad2, Info, Library, MessageSquare, Sparkles } from "../ui/icons.js";
import { formatStoreDownloadCount, storePriceLabel } from "../../lib/store/public-presentation.js";
import type { StoreCardDto, StoreItemDetailDto } from "../../lib/store/types.js";
import { StoreActions } from "./store-actions.js";
import { StoreCard } from "./store-card.js";
import { StoreContactInfo } from "./store-contact-info.js";
import { StoreDescription } from "./store-description.js";

function itemIcon(item: StoreItemDetailDto) {
  if (item.itemType === "MINI_APP") return Gamepad2;
  if (item.itemType === "SERVICE") return MessageSquare;
  return Library;
}

function itemTypeLabel(item: StoreItemDetailDto) {
  if (item.itemType === "MINI_APP") return "Mini App";
  if (item.itemType === "SERVICE") return "Dịch vụ";
  return item.itemType === "TEMPLATE" ? "Template" : "Tài nguyên";
}

export function StoreDetailPage({ item, relatedItems }: { item: StoreItemDetailDto; relatedItems: StoreCardDto[] }) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [chosenImage, setChosenImage] = useState<string | null>(null);
  const Icon = itemIcon(item);
  const hasMarkdown = Boolean(item.descriptionMarkdown?.trim());
  // The cover leads, the rest follow. Deriving the shown picture from the list
  // rather than storing an index means a different product resets it by itself.
  const images = [item.previewUrl, ...item.galleryUrls].filter((url): url is string => Boolean(url));
  const activeImage = chosenImage && images.includes(chosenImage) ? chosenImage : images[0] ?? null;

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-5 overflow-x-clip px-4 pt-6">
      <Link href="/store" prefetch={false} className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />Quay lại Kho tiện ích
      </Link>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
        <main className="min-w-0 space-y-5">
          {/* Ảnh là bằng chứng về sản phẩm, không phải trang bìa: nó đứng cạnh tên và
              giá như một gian hàng, thay vì chiếm trọn màn hình đầu tiên và đẩy mọi
              thứ cần đọc xuống dưới. */}
          <article className="rounded-2xl border border-soft bg-canvas-50 p-4 shadow-card sm:p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
              {activeImage ? (
                <div className="w-full shrink-0 sm:w-[260px]">
                  <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-canvas-100 sm:aspect-[4/3]">
                    <Image key={activeImage} data-testid="store-detail-main-image" src={activeImage} alt="" fill unoptimized priority className="object-cover" sizes="(min-width: 640px) 260px, 100vw" />
                  </div>
                  {images.length > 1 ? (
                    <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                      {images.map((url, index) => (
                        <button
                          key={url}
                          type="button"
                          aria-label={`Ảnh ${index + 1}`}
                          aria-pressed={url === activeImage}
                          onClick={() => setChosenImage(url)}
                          className={`relative h-12 w-14 shrink-0 overflow-hidden rounded-lg border bg-canvas-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${url === activeImage ? "border-brand-500 ring-1 ring-brand-200" : "border-canvas-200 hover:border-brand-300"}`}
                        >
                          <img src={url} alt="" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div className="flex min-w-0 flex-col">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-brand-700">
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {itemTypeLabel(item)}
                  </span>
                  {item.badgeLabel ? <span className="inline-flex items-center gap-1.5 rounded-full border border-gold-300 bg-gold-100 px-3 py-1 font-medium text-gold-900"><Sparkles className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />{item.badgeLabel}</span> : null}
                </div>
                <h1 className="mt-3 font-display text-xl font-bold tracking-tight text-ink-900 sm:text-2xl leading-snug">{item.title}</h1>
                <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-ink-700">{item.summary}</p>
                <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
                  <span className="text-xl font-bold text-brand-700">{storePriceLabel(item)}</span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-500">
                    <Download className="h-3.5 w-3.5 text-ink-500" aria-hidden="true" />
                    {formatStoreDownloadCount(item.downloadCount)} lượt tải
                  </span>
                </div>
                {item.tags.length ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {item.tags.map((tag) => (
                      <span key={tag} className="rounded-md border border-canvas-200 bg-canvas-100 px-2 py-0.5 text-xs font-medium text-ink-700">{tag}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </article>
          {previewUrl ? (
            <section aria-label="Bản xem trước" className="rounded-2xl border border-soft bg-canvas-50 p-4 shadow-card sm:p-5">
              <h2 className="font-display text-base font-bold text-ink-900">Bản xem trước</h2>
              <a href={previewUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-sm font-semibold text-brand-700 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">Mở bản xem trước</a>
            </section>
          ) : null}
          <section className="rounded-2xl border border-soft bg-canvas-50 p-4 shadow-card sm:p-5">
            <h2 className="font-display text-lg font-bold text-ink-900 flex items-center gap-2">
              <Info className="h-4 w-4 text-brand-600" aria-hidden="true" />
              Giới thiệu
            </h2>
            <div className="mt-3">
              <StoreDescription markdown={item.descriptionMarkdown} demoVideoUrl={item.demoVideoUrl} title={item.title} />
              {/* Người bán chưa viết mô tả: nói thẳng, không bịa lợi ích thay họ
                  và không in lại phần tóm tắt đã nằm ngay phía trên. */}
              {!hasMarkdown ? (
                <p className="text-sm leading-relaxed text-ink-500">
                  Người bán chưa thêm mô tả chi tiết cho tiện ích này. Thầy cô có thể liên hệ người bán để hỏi thêm trước khi quyết định.
                </p>
              ) : null}
            </div>
          </section>
          {item.contact ? <StoreContactInfo contact={item.contact} /> : null}
        </main>
        <aside className="space-y-5 lg:sticky lg:top-6 lg:self-start">
          <StoreActions item={item} onPreviewOpen={setPreviewUrl} />
        </aside>
      </div>
      {relatedItems.length ? (
        <section className="pt-2">
          <h2 className="font-display text-lg font-bold text-brand-800">Có thể bạn cũng quan tâm</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {relatedItems.map((related) => (
              <StoreCard key={related.id} item={related} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
