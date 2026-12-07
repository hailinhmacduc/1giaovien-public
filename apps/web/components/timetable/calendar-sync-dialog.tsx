"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Check, Copy, RefreshCw, X } from "../ui/icons.js";

export interface TimetableFeedToken {
  token: string;
  url: string;
  createdAt: string;
  lastFetchedAt: string | null;
}

async function fetchFeedToken(): Promise<TimetableFeedToken | null> {
  const response = await fetch("/api/timetable/feed-token");
  if (!response.ok) throw new Error("feed_token_fetch_failed");
  const data = await response.json();
  return data && data.token ? (data as TimetableFeedToken) : null;
}

async function createFeedToken(): Promise<TimetableFeedToken> {
  const response = await fetch("/api/timetable/feed-token", { method: "POST" });
  if (!response.ok) throw new Error("feed_token_create_failed");
  return (await response.json()) as TimetableFeedToken;
}

/**
 * Shared by the "Đồng bộ với Google Calendar" row (SyncCard) and the "Đồng
 * bộ Lịch cá nhân" quick action — both open the exact same dialog, because
 * they are the same feature seen from two places.
 *
 * `feedToken` is lifted to TimetableScreen so the two entry points can both
 * reflect the "Đã kết nối" state without duplicating fetches: `undefined`
 * means "not fetched yet", so this dialog fetches it once on mount; `null`
 * means "fetched, teacher has none yet"; anything else is the active token.
 */
export function CalendarSyncDialog({
  feedToken, onTokenChange, onClose,
}: {
  feedToken: TimetableFeedToken | null | undefined;
  onTokenChange: (token: TimetableFeedToken | null) => void;
  onClose: () => void;
}) {
  const [loading, setLoading] = React.useState(feedToken === undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copyState, setCopyState] = React.useState<"idle" | "copied" | "failed">("idle");
  const [confirmingRegenerate, setConfirmingRegenerate] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Fires whenever the caller does not already know the answer — a reopen
  // after the first fetch reuses `feedToken` as-is. Deliberately no
  // ref-backed once-guard here: React 18 Strict Mode (on by default in Next
  // 15 dev) mounts, cleans up, and mounts again on the SAME fiber, so a
  // `useRef` guard survives that replay and can wedge `loading` forever —
  // pass 1 starts the fetch and flips the guard, pass 2 then sees the guard
  // already tripped and does nothing while pass 1's own result is discarded
  // by `cancelled`. `cancelled` alone is the correct guard (it only ever
  // suppresses a stale write after unmount); Strict Mode firing this fetch
  // twice in dev is harmless because GET is read-only (see feed-token.ts) —
  // it mints nothing either time.
  //
  // `setLoading(false)` is called in the SAME synchronous callback as the
  // `cancelled` check and `onTokenChange`, not in a trailing `.finally()`.
  // `onTokenChange` changes the `feedToken` prop, which is this very
  // effect's own dependency — a `.finally()` queued as a separate microtask
  // would run AFTER React's resulting cleanup (triggered by that prop
  // change) has already flipped this closure's `cancelled` to true, so
  // `.finally()`'s own check would wrongly skip `setLoading(false)` and
  // leave the dialog stuck on "Đang tải…" forever despite `feedToken` now
  // holding a real answer. Doing both updates in one synchronous block
  // closes that window: nothing can run cleanup between the check and the
  // writes.
  React.useEffect(() => {
    if (feedToken !== undefined) return;
    let cancelled = false;
    setLoading(true);
    fetchFeedToken()
      .then((result) => {
        if (cancelled) return;
        setLoading(false);
        onTokenChange(result);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
        setError("Không tải được đường dẫn đồng bộ. Vui lòng thử lại.");
      });
    return () => { cancelled = true; };
  }, [feedToken, onTokenChange]);

  // Reverts the "Đã sao chép" confirmation a couple seconds after it shows.
  React.useEffect(() => {
    if (copyState !== "copied") return;
    const id = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(id);
  }, [copyState]);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      onTokenChange(await createFeedToken());
    } catch {
      setError("Không tạo được đường dẫn đồng bộ. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerate = async () => {
    setBusy(true);
    setError(null);
    try {
      onTokenChange(await createFeedToken());
      setConfirmingRegenerate(false);
      setCopyState("idle");
    } catch {
      setError("Không tạo lại được đường dẫn. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!feedToken) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(feedToken.url);
      setCopyState("copied");
    } catch {
      // Never claim success we have not confirmed — the URL stays selectable
      // in the input above so the teacher can still copy it by hand.
      setCopyState("failed");
    }
  };

  /**
   * Mọi trang trong `(app)` nằm trong `.page-transition`, mà class đó chạy
   * `animation: page-enter ... both` — fill-mode `both` giữ lại `transform:
   * translateY(0)` của khung hình cuối VĨNH VIỄN. Chỉ cần có `transform` là phần
   * tử đó thành khối chứa cho mọi con cháu `position: fixed`, nên `fixed inset-0`
   * KHÔNG còn neo theo màn hình mà neo theo nó.
 *
   * Đo thật trên màn cao 798px: lớp phủ ra 1183px bắt đầu từ -385px, ô đường dẫn
   * và nút Sao chép nằm ngoài tầm với, không cuộn tới được. Portal ra `body` là
   * cách repo này vẫn dùng để thoát (xem `ui/modal.tsx`, `materials/material-preview.tsx`).
   */
  const overlay = (
    <div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Đồng bộ thời khoá biểu"
         className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 outline-none sm:items-center sm:p-4">
      {/* Giới hạn chiều cao + tự cuộn. Không có hai class này thì hộp thoại
          dài hơn màn hình sẽ tràn lên PHÍA TRÊN và không cuộn được — đo thật
          trên màn 798px: hộp cao 1183px, đỉnh ở -385px, ô đường dẫn và nút
          Sao chép nằm ngoài tầm với. Tức là phần quan trọng nhất của hộp thoại
          biến mất, đúng lúc nội dung hướng dẫn dài ra. */}
      <div className="timetable-sheet max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-card sm:max-h-full sm:max-w-lg sm:rounded-2xl sm:pb-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-900">Đồng bộ thời khoá biểu</h2>
            <p className="mt-0.5 text-sm text-ink-500">Xem lịch dạy trên Google Calendar hoặc lịch điện thoại của bạn.</p>
          </div>
          <button type="button" aria-label="Đóng" onClick={onClose}
                  className="rounded-lg p-1.5 text-ink-500 transition hover:bg-canvas-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {error ? (
          <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        ) : null}

        {loading ? (
          <p className="mt-4 text-sm text-ink-500">Đang tải…</p>
        ) : feedToken ? (
          <>
            <div className="mt-4">
              <label htmlFor="timetable-feed-url" className="mb-1 block text-xs font-semibold text-ink-700">
                Đường dẫn đồng bộ
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="timetable-feed-url"
                  readOnly
                  value={feedToken.url}
                  onFocus={(event) => event.currentTarget.select()}
                  className="w-full min-w-0 rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm text-ink-900 outline-none"
                />
                <button type="button" onClick={handleCopy}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-soft px-3 py-2 text-sm font-medium text-ink-700 transition hover:bg-canvas-100">
                  {copyState === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copyState === "copied" ? "Đã sao chép" : "Sao chép"}
                </button>
              </div>
              {copyState === "failed" ? (
                <p className="mt-1 text-xs text-red-600">Không tự sao chép được — hãy bấm vào ô trên rồi sao chép thủ công.</p>
              ) : null}
            </div>

            {/* Hướng dẫn viết cho giáo viên không rành công nghệ: đánh số từng
                bước, gọi đúng tên nút họ nhìn thấy trên màn hình, và nói trước
                hai điều họ chắc chắn sẽ vấp — Google Calendar KHÔNG thêm được
                lịch từ đường dẫn trên điện thoại, và lịch không hiện ra ngay. */}
            <div className="mt-4 space-y-4 text-sm text-ink-700">
              <div>
                <p className="font-semibold text-ink-900">Trên Google Calendar</p>
                <p className="mt-0.5 text-xs text-ink-500">
                  Phải làm trên máy tính. Ứng dụng Google Lịch trên điện thoại không có mục này.
                </p>
                <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                  <li>Mở <span className="font-medium">calendar.google.com</span> trên máy tính.</li>
                  <li>Nhìn cột bên trái, tìm dòng <span className="font-medium">&quot;Lịch khác&quot;</span>, bấm dấu <span className="font-medium">+</span> bên cạnh.</li>
                  <li>Chọn <span className="font-medium">&quot;Từ URL&quot;</span>.</li>
                  <li>Dán đường dẫn ở trên vào ô, rồi bấm <span className="font-medium">&quot;Thêm lịch&quot;</span>.</li>
                </ol>
              </div>

              <div>
                <p className="font-semibold text-ink-900">Trên iPhone / iPad</p>
                <ol className="mt-1.5 list-decimal space-y-1 pl-5">
                  <li>Mở <span className="font-medium">Cài đặt</span>, tìm mục <span className="font-medium">Lịch</span> (máy đời mới nằm trong <span className="font-medium">Ứng dụng</span> → <span className="font-medium">Lịch</span>).</li>
                  <li>Chọn <span className="font-medium">Tài khoản</span> → <span className="font-medium">Thêm tài khoản</span> → <span className="font-medium">Khác</span>.</li>
                  <li>Chọn <span className="font-medium">&quot;Thêm lịch đăng ký&quot;</span>.</li>
                  <li>Dán đường dẫn ở trên, bấm <span className="font-medium">Tiếp</span>, rồi bấm <span className="font-medium">Lưu</span>.</li>
                </ol>
              </div>

              <p className="rounded-lg bg-canvas-100 px-3 py-2 text-xs text-ink-700">
                <span className="font-semibold">Lịch không hiện ra ngay là bình thường.</span> Google và Apple tự
                quyết bao lâu ghé lấy bản mới một lần, thường vài giờ. Bạn sửa thời khoá biểu xong, lịch sẽ tự cập
                nhật ở lần ghé kế tiếp — không cần làm gì thêm, và cũng không có cách nào bắt nó lấy ngay.
              </p>
            </div>

            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Ai có đường dẫn này đều xem được thời khoá biểu của bạn mà không cần đăng nhập — đừng đăng đường dẫn này ở nơi công khai.
            </p>

            <div className="mt-4 border-t border-soft pt-4">
              {confirmingRegenerate ? (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3">
                  <p className="text-sm text-red-700">
                    Mọi lịch đã đăng ký theo đường dẫn cũ sẽ ngừng cập nhật. Bạn có chắc chắn muốn tạo lại đường dẫn?
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={busy} onClick={handleRegenerate}
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-rose-700 disabled:opacity-60">
                      {busy ? "Đang tạo…" : "Xác nhận tạo lại đường dẫn"}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirmingRegenerate(false)}
                            className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 disabled:opacity-60">
                      Huỷ
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmingRegenerate(true)}
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-700 hover:text-ink-900">
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> Tạo lại đường dẫn
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="mt-4">
            <p className="text-sm text-ink-500">Chưa có đường dẫn đồng bộ cho thời khoá biểu của bạn.</p>
            <button type="button" disabled={busy} onClick={handleCreate}
                    className="mt-3 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600 disabled:opacity-60">
              {busy ? "Đang tạo…" : "Tạo đường dẫn đồng bộ"}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document === "undefined" ? overlay : createPortal(overlay, document.body);
}
