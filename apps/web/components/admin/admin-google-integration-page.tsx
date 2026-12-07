"use client";

import React, { useState } from "react";
import { Card } from "../ui/card.js";
import { AdminSurfaceFrame } from "./admin-surface-frame.js";
import { CUSTOM_CODE_MAX_LENGTH } from "../../lib/analytics/google-config-rules.js";
import type { GoogleIntegrationView } from "../../lib/admin/google-integration-service.js";

/**
 * Mã lỗi của máy chủ dịch sang câu người vận hành hiểu và làm được.
 * Không có mục `site_verification_invalid`: thẻ xác minh không có định dạng
 * riêng để kiểm nên máy chủ không bao giờ ném mã này (xem
 * google-integration-service.ts — site_verification dùng normalizeText thẳng).
 */
const ERROR_MESSAGES: Record<string, string> = {
  measurement_id_invalid: "Mã Google Analytics không đúng định dạng. Phải bắt đầu bằng G- , ví dụ G-ABC12345.",
  gtm_container_id_invalid: "Mã Google Tag Manager không đúng định dạng. Phải bắt đầu bằng GTM- , ví dụ GTM-ABC1234.",
  facebook_pixel_id_invalid: "Mã Facebook Pixel phải là dãy số (thường 15-16 chữ số). Chỉ dán riêng mã, đừng dán cả đoạn mã nhúng.",
  custom_code_top_too_long: `Mã chèn đầu trang dài quá ${CUSTOM_CODE_MAX_LENGTH.toLocaleString("vi-VN")} ký tự.`,
  custom_code_bottom_too_long: `Mã chèn cuối trang dài quá ${CUSTOM_CODE_MAX_LENGTH.toLocaleString("vi-VN")} ký tự.`,
  settings_write_failed: "Không ghi được cấu hình. Thử lại sau.",
  settings_unavailable: "Không đọc được cấu hình lúc này. Thử lại sau.",
  unauthorized: "Phiên đăng nhập đã hết hạn.",
  forbidden: "Chỉ quản trị viên cấp cao mới sửa được cấu hình này.",
};

const SOURCE_LABELS: Record<GoogleIntegrationView["source"], string> = {
  database: "Hệ thống đang dùng cấu hình lưu trong hệ thống (nhập ở màn hình này).",
  environment: "Hệ thống đang dùng biến môi trường trên máy chủ. Lưu ở đây xong sẽ thay thế chúng.",
  none: "Chưa có mã nào được gắn. Điền vào đây là hệ thống tự gắn lên trang.",
};

function Field({ label, hint, value, onChange, placeholder }: { label: string; hint: string; value: string; onChange: (next: string) => void; placeholder: string }): JSX.Element {
  return (
    <label className="block">
      <span className="text-sm font-medium text-ink-800">{label}</span>
      <input
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
      />
      <span className="mt-1 block text-xs text-ink-500">{hint}</span>
    </label>
  );
}

function CodeField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange: (next: string) => void }): JSX.Element {
  const length = value.trim().length;
  const tooLong = length > CUSTOM_CODE_MAX_LENGTH;
  return (
    <label className="block">
      <span className="text-sm font-medium text-ink-800">{label}</span>
      <textarea
        aria-label={label}
        rows={6}
        value={value}
        spellCheck={false}
        placeholder="<script>...</script>"
        onChange={(event) => onChange(event.target.value)}
        className="mt-2 w-full rounded-xl border border-soft bg-canvas-50 px-3 py-2.5 font-mono text-xs text-ink-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
      />
      <span className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-ink-500">
        <span>{hint}</span>
        <span className={tooLong ? "font-medium text-rose-700" : undefined}>
          {length.toLocaleString("vi-VN")}/{CUSTOM_CODE_MAX_LENGTH.toLocaleString("vi-VN")} ký tự
        </span>
      </span>
    </label>
  );
}

export function AdminGoogleIntegrationPage({ initial }: { initial: GoogleIntegrationView }): JSX.Element {
  const [view, setView] = useState(initial);
  const [measurementId, setMeasurementId] = useState(initial.measurementId ?? "");
  const [siteVerification, setSiteVerification] = useState(initial.siteVerification ?? "");
  const [gtmContainerId, setGtmContainerId] = useState(initial.gtmContainerId ?? "");
  const [facebookPixelId, setFacebookPixelId] = useState(initial.facebookPixelId ?? "");
  const [customCodeTop, setCustomCodeTop] = useState(initial.customCodeTop ?? "");
  const [customCodeBottom, setCustomCodeBottom] = useState(initial.customCodeBottom ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setSaving(true); setError(null); setSaved(false);
    try {
      const response = await fetch("/api/admin/google-integration", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ measurementId, siteVerification, gtmContainerId, facebookPixelId, customCodeTop, customCodeBottom }),
      });
      const body = await response.json() as { settings?: GoogleIntegrationView; error?: string };
      if (!response.ok || !body.settings) {
        setError(ERROR_MESSAGES[body.error ?? ""] ?? "Không lưu được cấu hình. Thử lại sau.");
        return;
      }
      setView(body.settings);
      setSaved(true);
    } catch {
      setError("Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminSurfaceFrame
      activeItem="tracking"
      title="Mã theo dõi"
      description="Dán mã của công cụ theo dõi vào đây, hệ thống tự gắn lên mọi trang. Lưu xong áp dụng ngay, không cần build lại. Số liệu xem thẳng trong GA4, Search Console hay Meta Events Manager."
    >
      <p className="text-sm text-ink-600">{SOURCE_LABELS[view.source]}</p>

      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-ink-900">Mã theo dõi</h2>
        <div className="mt-4 grid gap-5 sm:grid-cols-2">
          <Field label="Mã Google Analytics" hint="Dạng G-ABC12345, lấy ở GA4 → Data Streams." value={measurementId} onChange={setMeasurementId} placeholder="G-ABC12345" />
          <Field label="Thẻ xác minh Search Console" hint="Chuỗi trong thẻ meta google-site-verification." value={siteVerification} onChange={setSiteVerification} placeholder="abc123…" />
          <Field label="Mã Google Tag Manager" hint="Dạng GTM-XXXXXXX, lấy ở Tag Manager → Admin → ID container." value={gtmContainerId} onChange={setGtmContainerId} placeholder="GTM-XXXXXXX" />
          <Field label="Mã Facebook Pixel" hint="Dãy số, lấy ở Meta Events Manager → Data Sources." value={facebookPixelId} onChange={setFacebookPixelId} placeholder="123456789012345" />
        </div>
        {measurementId.trim() && gtmContainerId.trim() ? (
          <p role="status" className="mt-4 rounded-xl border border-soft bg-canvas-50 px-4 py-3 text-sm text-ink-700">
            Đã bật cả Google Analytics và Google Tag Manager. Nếu container Tag Manager cũng gửi số liệu GA4, lượt xem
            trang có thể bị đếm trùng. Mở GA4 → Realtime, tải lại một trang rồi xem con số nhảy 1 hay 2 là biết chắc.
          </p>
        ) : null}
        {facebookPixelId.trim() && gtmContainerId.trim() ? (
          <p role="status" className="mt-3 rounded-xl border border-soft bg-canvas-50 px-4 py-3 text-sm text-ink-700">
            Đã bật cả Facebook Pixel và Google Tag Manager. Nếu trong container Tag Manager cũng có sẵn một thẻ
            Facebook Pixel, lượt xem trang sẽ bị đếm trùng. Kiểm tra trong Tag Manager: nếu đã có thẻ Pixel ở đó thì
            để trống ô này.
          </p>
        ) : null}
      </Card>

      <Card className="mt-6">
        <h2 className="text-lg font-semibold text-ink-900">Mã tuỳ ý</h2>
        <p className="mt-1 text-sm text-ink-600">
          Dành cho công cụ chưa có ô riêng ở trên — TikTok Pixel, Hotjar, Clarity… Dán nguyên đoạn mã nhúng mà công cụ
          đưa cho anh, kể cả thẻ <code className="rounded bg-canvas-100 px-1 font-mono text-xs">&lt;script&gt;</code>.
        </p>
        <p role="note" className="mt-3 rounded-xl border border-soft bg-canvas-50 px-4 py-3 text-sm text-ink-700">
          Mã dán ở đây chạy trong trình duyệt của mọi khách, trên mọi trang trừ khu vực quản trị. Chỉ dán mã lấy từ
          nguồn tin cậy — một đoạn mã lạ có thể đọc nội dung trang và thao tác thay người dùng.
        </p>
        <div className="mt-4 grid gap-5">
          <CodeField
            label="Mã chèn đầu trang"
            hint="Dán ở đây đoạn mã công cụ bảo đặt trong <head>. Nó nằm ngay đầu <body> nên vẫn chạy sớm nhất có thể."
            value={customCodeTop}
            onChange={setCustomCodeTop}
          />
          <CodeField
            label="Mã chèn cuối trang"
            hint="Dành cho đoạn mã công cụ bảo đặt trước thẻ </body> — thường là widget chat hoặc thẻ <noscript>."
            value={customCodeBottom}
            onChange={setCustomCodeBottom}
          />
        </div>
      </Card>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {saving ? "Đang lưu…" : "Lưu cấu hình"}
        </button>
        {saved ? <span role="status" className="text-sm text-emerald-700">Đã lưu. Trang mới tải sẽ dùng mã này.</span> : null}
        {error ? <span role="alert" className="text-sm text-rose-700">{error}</span> : null}
        {view.updatedAt ? <span className="text-xs text-ink-500">Sửa lần cuối: {new Date(view.updatedAt).toLocaleString("vi-VN")}</span> : null}
      </div>
    </AdminSurfaceFrame>
  );
}
