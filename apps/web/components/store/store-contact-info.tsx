import React from "react";
import { MessageSquare } from "../ui/icons.js";
import { safeStorePhone, safeStoreWebsiteUrl } from "../../lib/store/public-presentation.js";
import type { StorePublicContactDto } from "../../lib/store/types.js";
import { isAllowedZaloUrl } from "../../lib/store/urls.js";

export function StoreContactInfo({ contact }: { contact: StorePublicContactDto }) {
  const zaloUrl = isAllowedZaloUrl(contact.destinationUrl) ? contact.destinationUrl : null;
  const phone = safeStorePhone(contact.phone);
  const websiteUrl = safeStoreWebsiteUrl(contact.websiteUrl);
  const rows = [
    contact.priceLabel ? ["Giá & hình thức mua", contact.priceLabel] : null,
    contact.turnaroundLabel ? ["Thời gian phản hồi", contact.turnaroundLabel] : null,
    contact.supportHours ? ["Giờ hỗ trợ", contact.supportHours] : null,
  ].filter((row): row is [string, string] => Boolean(row));
  if (!zaloUrl && !phone && !websiteUrl && rows.length === 0) return null;

  return (
    <section className="rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card sm:p-7">
      <h2 className="font-display text-xl font-bold text-ink-900 flex items-center gap-2">
        <MessageSquare className="h-5 w-5 text-brand-600" aria-hidden="true" />
        Thông tin liên hệ
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-700">
        Thầy cô quan tâm đến tiện ích hoặc cần hỗ trợ cài đặt, tư vấn chi tiết có thể kết nối với người bán qua các kênh sau:
      </p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        {zaloUrl ? (
          <a href={zaloUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 font-semibold text-white shadow-sm hover:bg-brand-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {contact.buttonLabel ?? "Liên hệ qua Zalo"}
          </a>
        ) : null}
        {phone ? (
          <a href={`tel:${phone}`} className="inline-flex items-center rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 font-semibold text-brand-700 hover:bg-brand-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            Gọi {phone}
          </a>
        ) : null}
        {websiteUrl ? (
          <a href={websiteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-xl border border-canvas-200 bg-canvas-100 px-4 py-2.5 font-semibold text-ink-700 hover:bg-canvas-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            Trang web sản phẩm
          </a>
        ) : null}
      </div>
      {rows.length ? (
        <dl className="mt-5 grid gap-3 border-t border-canvas-200 pt-4 text-sm sm:grid-cols-3">
          {rows.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-canvas-200 bg-canvas-100 p-3">
              <dt className="text-xs text-ink-500 font-medium">{label}</dt>
              <dd className="mt-1 font-semibold text-ink-900">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
