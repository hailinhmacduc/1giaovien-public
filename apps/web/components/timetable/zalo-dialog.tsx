"use client";

import React from "react";
import { TimetableSheet } from "./sheet-shell.js";
import { Check, Copy, MessageSquare, RefreshCw, Send, Trash2 } from "../ui/icons.js";

export interface ZaloStatus {
  linked: boolean;
  botName: string;
  /** Địa chỉ mở thẳng cuộc trò chuyện với bot; máy chủ cấp, không ghi cứng ở client. */
  botChatUrl: string;
  digestEnabled: boolean;
  /** "HH:MM" giờ Việt Nam. */
  digestSendAt: string;
  pendingCode?: string;
  pendingExpiresAt?: string;
}

/**
 * Hộp thoại kết nối Zalo và chọn giờ nhận bản tin.
 *
 * Zalo KHÔNG có API tra `chat_id`: bot chỉ nhắn được cho người đã nhắn cho nó
 * trước. Nên toàn bộ màn "chưa kết nối" ở đây tồn tại vì đúng một lý do —
 * đưa cho giáo viên một mã để họ GÕ TAY vào Zalo, rồi ngồi chờ tiến trình nền
 * khớp mã. Không có đường tắt nào khác.
 */

/**
 * Nhịp dò trạng thái. Đủ nhanh để giáo viên vừa nhắn xong quay lại là thấy
 * "Đã kết nối" mà không phải tự tải lại trang, đủ chậm để một tab bỏ quên
 * không thành một trận bão request.
 */
const STATUS_POLL_MS = 5_000;

/** Máy khách chỉ gửi giờ khi người dùng đã gõ đủ "HH:MM" — xem `handleTimeChange`. */
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

const TEST_SEND_MESSAGES: Record<string, string> = {
  chua_ket_noi: "Chưa kết nối Zalo nên chưa gửi được. Bạn hãy kết nối lại.",
  chua_cau_hinh: "Máy chủ chưa cấu hình bot Zalo. Bạn hãy báo quản trị viên giúp nhé.",
  gui_that_bai: "Zalo từ chối tin nhắn. Bạn hãy thử lại sau ít phút.",
};

async function fetchZaloStatus(url: string): Promise<ZaloStatus> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("zalo_status_failed");
  return (await response.json()) as ZaloStatus;
}

async function createLinkCode(): Promise<{ code: string; expiresAt: string }> {
  const response = await fetch("/api/timetable/zalo/link-code", { method: "POST" });
  if (!response.ok) throw new Error("zalo_link_code_failed");
  return (await response.json()) as { code: string; expiresAt: string };
}

export function ZaloDialog({
  onLinkedChange, onClose, scope = "timetable",
}: {
  /** Báo lên màn hình chính để thẻ "Đồng bộ & Thông báo" đổi nhãn ngay. */
  onLinkedChange: (linked: boolean) => void;
  onClose: () => void;
  scope?: "timetable" | "preschool";
}) {
  const preschool = scope === "preschool";
  const apiBase = preschool ? "/api/preschool/zalo" : "/api/timetable/zalo";
  const [status, setStatus] = React.useState<ZaloStatus | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [savingPrefs, setSavingPrefs] = React.useState(false);
  const [testMessage, setTestMessage] = React.useState<string | null>(null);
  const [copyState, setCopyState] = React.useState<"idle" | "copied" | "failed">("idle");
  const [confirmingUnlink, setConfirmingUnlink] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const rootRef = React.useRef<HTMLDivElement>(null);

  // `onLinkedChange` đi qua ref chứ không vào mảng phụ thuộc: nơi gọi truyền
  // một hàm mũi tên viết thẳng trong JSX, nên nó là một tham chiếu MỚI sau mỗi
  // lần render. Đưa nó vào deps của effect khởi tạo bên dưới sẽ biến một lần
  // POST /link-code thành một vòng lặp vô tận.
  const onLinkedChangeRef = React.useRef(onLinkedChange);
  React.useEffect(() => { onLinkedChangeRef.current = onLinkedChange; });

  React.useEffect(() => {
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  /**
   * Nạp trạng thái, và nếu chưa kết nối mà cũng chưa có mã nào còn hạn thì xin
   * một mã mới.
   *
   * POST ở đây là có chủ đích: mở hộp thoại CHÍNH LÀ hành động "tôi muốn kết
   * nối", nên sinh mã lúc này không phải tác dụng phụ lén lút. React 18 Strict
   * Mode chạy effect hai lượt trong dev, nhưng lượt thứ hai vô hại — máy chủ
   * tái dùng mã đang còn hạn thay vì đúc mã mới (xem `issueLinkCode`).
   */
  const bootstrap = React.useCallback(async (): Promise<void> => {
    const next = await fetchZaloStatus(`${apiBase}/status`);
    if (next.linked || next.pendingCode) {
      setStatus(next);
      onLinkedChangeRef.current(next.linked);
      return;
    }
    const issued = await createLinkCode();
    setStatus({ ...next, pendingCode: issued.code, pendingExpiresAt: issued.expiresAt });
    onLinkedChangeRef.current(false);
  }, [apiBase]);

  // CỐ Ý không có cờ `useRef` "chỉ chạy một lần": React 18 Strict Mode mount →
  // cleanup → mount lại trên CÙNG một fiber, nên một cờ như vậy sống sót qua
  // lượt replay và kẹt `loading` ở true vĩnh viễn — đúng lỗi "Đang tải… mãi
  // mãi" đã xảy ra trong chính module này (xem calendar-sync-dialog.tsx).
  // `cancelled` là hàng rào đúng: nó chỉ chặn một lần ghi state muộn sau khi
  // đã unmount. `setLoading(false)` nằm CÙNG khối đồng bộ với các setState
  // khác, không phải trong một `.finally()` chạy ở microtask sau.
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await bootstrap();
        if (cancelled) return;
        setLoading(false);
      } catch {
        if (cancelled) return;
        setLoading(false);
        setError("Không tải được trạng thái kết nối Zalo. Vui lòng thử lại.");
      }
    })();
    return () => { cancelled = true; };
  }, [bootstrap]);

  /** Một lượt dò. Hỏng thì im lặng: mạng chập chờn là bình thường, 5 giây nữa lượt sau tự sửa. */
  const pollStatus = React.useCallback(async (): Promise<void> => {
    try {
      const next = await fetchZaloStatus(`${apiBase}/status`);
      setStatus(next);
      onLinkedChangeRef.current(next.linked);
    } catch {
      /* để lượt sau thử lại */
    }
  }, [apiBase]);

  const linked = status?.linked === true;

  // Dò 5 giây một lần trong lúc chờ giáo viên nhắn mã cho bot. Hai điều kiện
  // dừng nằm ngay trong mảng phụ thuộc, nên `clearInterval` trong cleanup là
  // thứ duy nhất phải chạy đúng: kết nối xong (`linked` thành true) thì React
  // dọn bộ đếm NGAY, và đóng hộp thoại cũng vậy — không rò rỉ bộ đếm nào.
  React.useEffect(() => {
    if (loading || linked) return;
    const timer = window.setInterval(() => {
      // Cùng một nhịp cũng đẩy đồng hồ đếm ngược của mã đi tiếp.
      setNow(Date.now());
      void pollStatus();
    }, STATUS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [loading, linked, pollStatus]);

  React.useEffect(() => {
    if (copyState !== "copied") return;
    const id = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(id);
  }, [copyState]);

  const expiresAtMs = status?.pendingExpiresAt ? Date.parse(status.pendingExpiresAt) : null;
  const codeExpired = expiresAtMs !== null && expiresAtMs <= now;
  const minutesLeft = expiresAtMs === null ? 0 : Math.max(0, Math.ceil((expiresAtMs - now) / 60_000));

  const handleNewCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const issued = await createLinkCode();
      setStatus((current) => (current === null
        ? current
        : { ...current, pendingCode: issued.code, pendingExpiresAt: issued.expiresAt }));
      setNow(Date.now());
      setCopyState("idle");
    } catch {
      setError("Không lấy được mã mới. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    const code = status?.pendingCode;
    if (!code) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(code);
      setCopyState("copied");
    } catch {
      // Không bao giờ báo thành công khi chưa chắc — mã vẫn hiện to ở trên để
      // giáo viên gõ tay, vốn cũng là cách họ sẽ dùng trên điện thoại.
      setCopyState("failed");
    }
  };

  const savePrefs = async (patch: { digestEnabled?: boolean; digestSendAt?: string }) => {
    setSavingPrefs(true);
    setError(null);
    setTestMessage(null);
    try {
      const response = await fetch(`${apiBase}/prefs`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("zalo_prefs_failed");
      const saved = (await response.json()) as { digestEnabled: boolean; digestSendAt: string };
      setStatus((current) => (current === null ? current : { ...current, ...saved }));
    } catch {
      // Lỗi hiện TRONG hộp thoại và hộp thoại ở nguyên đó: đóng lại thì giáo
      // viên không biết giờ vừa chọn đã lưu được hay chưa.
      setError("Không lưu được tuỳ chọn. Vui lòng thử lại.");
    } finally {
      setSavingPrefs(false);
    }
  };

  /**
   * `<input type="time">` phát sự kiện change ngay giữa lúc đang gõ, và khi
   * giá trị chưa đủ thì trình duyệt trả về chuỗi rỗng. Gửi những giá trị dở
   * dang đó lên là tự chuốc một chuỗi 400.
   */
  const handleTimeChange = (value: string) => {
    setStatus((current) => (current === null ? current : { ...current, digestSendAt: value }));
    if (HH_MM.test(value)) void savePrefs({ digestSendAt: value });
  };

  const handleTestSend = async () => {
    setBusy(true);
    setError(null);
    setTestMessage(null);
    try {
      const response = await fetch(`${apiBase}/test-send`, { method: "POST" });
      if (!response.ok) throw new Error("zalo_test_send_failed");
      const result = (await response.json()) as { sent: boolean; reason?: string };
      setTestMessage(result.sent
        ? "Đã gửi tin thử. Bạn mở Zalo để xem nhé."
        : TEST_SEND_MESSAGES[result.reason ?? ""] ?? "Chưa gửi được. Vui lòng thử lại.");
    } catch {
      setError("Không gửi được tin thử. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    setError(null);
    setTestMessage(null);
    try {
      const response = await fetch("/api/timetable/zalo/link", { method: "DELETE" });
      if (!response.ok) throw new Error("zalo_unlink_failed");
      setConfirmingUnlink(false);
      // Ngắt xong là quay về màn chưa kết nối, và màn đó cần một mã mới để
      // giáo viên nối lại ngay mà không phải đóng rồi mở lại hộp thoại.
      setLoading(true);
      await bootstrap();
      setLoading(false);
    } catch {
      setLoading(false);
      setError("Không ngắt kết nối được. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  };

  const botName = status?.botName ?? "Bot 1Giaovien";
  // Mặc định chỉ để giao diện không vỡ trong lúc đang tải; giá trị thật luôn
  // do máy chủ cấp, nên đổi bot chỉ cần đổi biến môi trường (xem zalo-send.ts).
  const botChatUrl = status?.botChatUrl ?? "https://zalo.me/1617404691869243361";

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
  return (
    <TimetableSheet rootRef={rootRef} onClose={onClose} ariaLabel={preschool ? "Nhận lịch Mầm non qua Zalo" : "Nhận thông báo qua Zalo"}
                    title={preschool ? "Nhận lịch Mầm non qua Zalo" : "Nhận thông báo qua Zalo"}
                    subtitle={preschool ? "Mỗi sáng nhận một tin gồm sự kiện và giáo án trong ngày." : "Mỗi sáng nhận một tin nhắn liệt kê lịch dạy cả ngày."}>
      <>
        {error ? (
          <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        ) : null}

        {loading ? (
          <p className="mt-4 text-sm text-ink-500">Đang tải…</p>
        ) : linked ? (
          <>
            <p className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
              <Check className="h-4 w-4" aria-hidden="true" /> Đã kết nối với Zalo
            </p>

            <button
              type="button"
              role="switch"
              aria-checked={status?.digestEnabled === true}
              disabled={savingPrefs}
              onClick={() => void savePrefs({ digestEnabled: !(status?.digestEnabled === true) })}
              className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl border border-soft bg-canvas-50 px-3.5 py-3 text-left transition hover:bg-canvas-100 disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink-900">{preschool ? "Bản tin sự kiện & giáo án hằng ngày" : "Bản tin lịch dạy hằng ngày"}</span>
                <span className="block text-xs text-ink-500">{preschool ? "Không có tiết học · chỉ những mục đã lên lịch" : "Một tin mỗi sáng, liệt kê cả ngày"}</span>
              </span>
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  status?.digestEnabled === true ? "bg-brand-500" : "bg-ink-300"
                }`}
                aria-hidden="true"
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                    status?.digestEnabled === true ? "translate-x-4" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>

            <div className="mt-4">
              <label htmlFor={`${scope}-zalo-send-at`} className="mb-1 block text-xs font-semibold text-ink-700">
                Giờ nhận bản tin
              </label>
              <div className="flex items-center gap-3">
                <input
                  id={`${scope}-zalo-send-at`}
                  type="time"
                  value={status?.digestSendAt ?? "06:00"}
                  onChange={(event) => handleTimeChange(event.target.value)}
                  className="rounded-lg border border-soft bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:ring-2 focus:ring-brand-500"
                />
                <span className="text-xs text-ink-500">
                  {savingPrefs ? "Đang lưu…" : "Giờ Việt Nam"}
                </span>
              </div>
            </div>

            {testMessage ? (
              <p role="status" className="mt-4 rounded-lg border border-soft bg-canvas-50 px-3 py-2 text-sm text-ink-700">
                {testMessage}
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-soft pt-4">
              <button type="button" disabled={busy} onClick={() => void handleTestSend()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600 disabled:opacity-60">
                <Send className="h-4 w-4" aria-hidden="true" /> Gửi thử ngay
              </button>
              {confirmingUnlink ? null : (
                <button type="button" disabled={busy} onClick={() => setConfirmingUnlink(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-ink-700 transition hover:bg-canvas-100 disabled:opacity-60">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Ngắt kết nối
                </button>
              )}
            </div>

            {confirmingUnlink ? (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
                <p className="text-sm text-red-700">
                  Sau khi ngắt, bạn sẽ không nhận bất kỳ bản tin 1giaovien nào qua Zalo nữa. Giờ nhận đã chọn vẫn được giữ lại
                  cho lần kết nối sau. Bạn có chắc chắn muốn ngắt kết nối?
                </p>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void handleUnlink()}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-rose-700 disabled:opacity-60">
                    {busy ? "Đang ngắt…" : "Xác nhận ngắt kết nối"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmingUnlink(false)}
                          className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 disabled:opacity-60">
                    Huỷ
                  </button>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="mt-4 rounded-xl border border-soft bg-canvas-50 p-4 text-center">
              <p className="text-xs font-semibold text-ink-700">Mã kết nối của bạn</p>
              <p className="mt-1 text-2xl font-bold tracking-widest text-ink-900">
                {status?.pendingCode ?? "—"}
              </p>
              <div className="mt-2 flex items-center justify-center gap-3">
                <button type="button" onClick={() => void handleCopy()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-soft bg-white px-3 py-1.5 text-sm font-medium text-ink-700 transition hover:bg-canvas-100">
                  {copyState === "copied" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copyState === "copied" ? "Đã sao chép" : "Sao chép mã"}
                </button>
                <span className="text-xs text-ink-500">
                  {codeExpired ? "Mã đã hết hạn" : `Còn hiệu lực ${minutesLeft} phút`}
                </span>
              </div>
              {copyState === "failed" ? (
                <p className="mt-1 text-xs text-red-600">Không tự sao chép được — bạn hãy gõ tay mã ở trên.</p>
              ) : null}
            </div>

            {/* Bước 1 là một NÚT chứ không phải câu chỉ dẫn "hãy tự đi tìm".
                Bảo giáo viên gõ tên bot vào ô tìm kiếm Zalo là bắt họ đoán —
                tên gần giống nhau rất nhiều, và nhắn nhầm một tài khoản khác thì
                mã kết nối vừa lộ ra ngoài vừa không bao giờ khớp.

                `rel="noopener noreferrer"`: mở tab mới bằng `target="_blank"`
                cho trang đích quyền chạm tới `window.opener` nếu không chặn. */}
            <ol className="mt-4 space-y-2 text-sm text-ink-700">
              <li>
                <span>1. Mở cuộc trò chuyện với </span>
                <span className="font-semibold text-ink-900">{botName}</span>
                <a
                  href={botChatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="zalo-bot-link"
                  className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  Mở {botName} trên Zalo
                </a>
              </li>
              <li>2. Nhắn cho bot đúng mã ở trên</li>
              <li>3. Chờ vài giây, màn hình này sẽ tự báo đã kết nối</li>
            </ol>

            {codeExpired ? (
              <button type="button" disabled={busy} onClick={() => void handleNewCode()}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600 disabled:opacity-60">
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> {busy ? "Đang lấy mã…" : "Lấy mã mới"}
              </button>
            ) : (
              <p className="mt-4 text-xs text-ink-500">Đang chờ tin nhắn của bạn…</p>
            )}
          </>
        )}
      </>
    </TimetableSheet>
  );
}
