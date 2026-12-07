"use client";

import React from "react";
import { createPortal } from "react-dom";
import type { ImportConflictEntry, ImportPlan, ImportRawRow } from "@soanday/domain";
import { X } from "../ui/icons.js";

/** Mã lỗi máy chủ → câu tiếng Việt giáo viên đọc được. */
const ERROR_MESSAGES: Record<string, string> = {
  missing_file: "Bạn chưa chọn file.",
  file_too_large: "File quá lớn. Tối đa 1 MB.",
  unsupported_type: "Chỉ nhận file .xlsx. Hãy dùng mẫu Excel của hệ thống.",
  missing_columns: "File thiếu cột bắt buộc. Cần đủ ba cột: Thứ, Tiết, Tên tiết.",
  too_many_rows: "File có quá 500 dòng. Hãy tách nhỏ rồi nhập lại.",
  unreadable_file: "Không đọc được file. Hãy kiểm tra lại đúng là file .xlsx.",
  empty_workbook: "File không có dữ liệu nào.",
  term_not_found: "Không tìm thấy học kỳ này.",
  invalid_input: "Dữ liệu gửi lên không hợp lệ. Vui lòng chọn lại file.",
};

const FALLBACK_ERROR = "Không nhập được thời khoá biểu. Vui lòng thử lại.";

async function messageFor(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  const code = body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : "";
  return ERROR_MESSAGES[code] ?? FALLBACK_ERROR;
}

interface CommitResult { created: number; overwritten: number; skipped: number; errors: number }

/**
 * Một ô có thể đang chứa nhiều tiết. Nêu hết tên, vì giáo viên tích "Đè lên"
 * là đang đồng ý xoá tất cả những tiết đó chứ không riêng tiết đầu tiên.
 */
function conflictLabel(entries: ImportConflictEntry[]): string {
  const names = entries.map((entry) => entry.title).join(", ");
  return entries.length > 1 ? `Đã có ${entries.length} tiết: ${names}` : `Đã có tiết: ${names}`;
}

/** Ô của một dòng lỗi lấy thẳng từ file, vì planner không dựng được `resolved` cho nó. */
function rawOf(rows: ImportRawRow[], rowNumber: number): ImportRawRow | undefined {
  return rows.find((row) => row.rowNumber === rowNumber);
}

/**
 * Nhập thời khoá biểu từ file Excel, ba bước trong một hộp thoại: chọn file →
 * xem trước từng dòng → kết quả.
 *
 * Bước ghi gửi lại **dòng thô** chứ không gửi kế hoạch: máy chủ tự chạy lại
 * cùng một hàm thuần với dữ liệu đọc mới (xem app/api/timetable/import/commit).
 * Nhờ vậy bảng xem trước và thứ được ghi thật không thể lệch nhau, và hộp
 * thoại này không phải giữ trạng thái gì cho máy chủ.
 */
export function ImportDialog({ termId, onClose }: { termId: string; onClose: () => void }) {
  const [file, setFile] = React.useState<File | null>(null);
  const [plan, setPlan] = React.useState<ImportPlan | null>(null);
  const [rawRows, setRawRows] = React.useState<ImportRawRow[]>([]);
  const [overwrite, setOverwrite] = React.useState<number[]>([]);
  const [result, setResult] = React.useState<CommitResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const conflictRowNumbers = React.useMemo(
    () => (plan?.rows ?? []).filter((row) => row.status === "conflict").map((row) => row.rowNumber),
    [plan],
  );

  const handlePreview = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("termId", termId);
      const response = await fetch("/api/timetable/import/preview", { method: "POST", body: form });
      if (!response.ok) { setError(await messageFor(response)); return; }
      const body = await response.json() as { plan: ImportPlan; rows: ImportRawRow[] };
      setPlan(body.plan);
      setRawRows(body.rows);
      // Mặc định không đè lên tiết nào — đè là hành động phá huỷ, phải do giáo
      // viên tự tích chọn từng dòng.
      setOverwrite([]);
    } catch {
      setError(FALLBACK_ERROR);
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/timetable/import/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ termId, rows: rawRows, overwriteRowNumbers: overwrite }),
      });
      // Giữ nguyên bảng xem trước và các ô đã tích: giáo viên bấm lại được
      // ngay mà không phải chọn file và tích lại từ đầu.
      if (!response.ok) { setError(await messageFor(response)); return; }
      setResult(await response.json() as CommitResult);
    } catch {
      setError(FALLBACK_ERROR);
    } finally {
      setBusy(false);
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
    <div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Nhập thời khoá biểu từ Excel"
         className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 outline-none sm:items-center sm:p-4">
      <div className="timetable-sheet flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-card sm:max-h-[90vh] sm:max-w-3xl sm:rounded-2xl sm:pb-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-900">Nhập thời khoá biểu từ Excel</h2>
            <p className="mt-0.5 text-sm text-ink-500">
              Điền một tuần mẫu vào file Excel; mỗi dòng sẽ lặp lại hằng tuần suốt học kỳ này.
            </p>
          </div>
          <button type="button" aria-label="Đóng" onClick={onClose}
                  className="rounded-lg p-1.5 text-ink-500 transition hover:bg-canvas-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {error ? (
          <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        ) : null}

        {result ? (
          <div className="mt-4">
            <p className="text-sm text-ink-900">
              Đã thêm {result.created} tiết, đè {result.overwritten} tiết, bỏ qua {result.skipped} dòng.
            </p>
            {result.errors > 0 ? (
              <p className="mt-1 text-sm text-ink-500">{result.errors} dòng lỗi không nhập được.</p>
            ) : null}
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={onClose}
                      className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600">
                Xong
              </button>
            </div>
          </div>
        ) : plan ? (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink-900">
                {plan.summary.total} dòng: {plan.summary.newCount} thêm mới, {plan.summary.conflictCount} trùng, {plan.summary.errorCount} lỗi
              </p>
              {conflictRowNumbers.length > 0 ? (
                <div className="flex gap-2">
                  <button type="button" onClick={() => setOverwrite(conflictRowNumbers)}
                          className="rounded-lg border border-soft px-3 py-1.5 text-xs font-medium text-ink-700 transition hover:bg-canvas-100">
                    Chọn đè tất cả
                  </button>
                  <button type="button" onClick={() => setOverwrite([])}
                          className="rounded-lg border border-soft px-3 py-1.5 text-xs font-medium text-ink-700 transition hover:bg-canvas-100">
                    Bỏ chọn tất cả
                  </button>
                </div>
              ) : null}
            </div>

            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-soft">
              <table className="w-full min-w-[44rem] border-collapse text-sm">
                <thead className="bg-canvas-50">
                  <tr className="text-left text-xs font-semibold text-ink-700">
                    <th className="px-3 py-2">Dòng</th>
                    <th className="px-3 py-2">Thứ</th>
                    <th className="px-3 py-2">Tiết</th>
                    <th className="px-3 py-2">Tên tiết</th>
                    <th className="px-3 py-2">Lớp</th>
                    <th className="px-3 py-2">Phòng</th>
                    <th className="px-3 py-2">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.rows.map((row) => {
                    const raw = rawOf(rawRows, row.rowNumber);
                    return (
                      <tr key={row.rowNumber} className="border-t border-soft align-top">
                        <td className="px-3 py-2 text-ink-500">{row.rowNumber}</td>
                        <td className="px-3 py-2 text-ink-900">{row.resolved?.dayLabel ?? raw?.day ?? ""}</td>
                        <td className="px-3 py-2 text-ink-900">{row.resolved?.periodLabel ?? raw?.period ?? ""}</td>
                        <td className="px-3 py-2 text-ink-900">{row.resolved?.title ?? raw?.title ?? ""}</td>
                        <td className="px-3 py-2 text-ink-700">{row.resolved?.classLabel ?? raw?.classLabel ?? ""}</td>
                        <td className="px-3 py-2 text-ink-700">{row.resolved?.room ?? raw?.room ?? ""}</td>
                        <td className="px-3 py-2">
                          {row.status === "new" ? (
                            <span className="text-emerald-700">Thêm mới</span>
                          ) : row.status === "conflict" ? (
                            <div className="space-y-1">
                              <span className="block text-amber-700">{conflictLabel(row.conflictsWith)}</span>
                              <label className="inline-flex items-center gap-1.5 text-xs text-ink-700">
                                <input
                                  type="checkbox"
                                  aria-label={`Đè lên dòng ${row.rowNumber}`}
                                  checked={overwrite.includes(row.rowNumber)}
                                  onChange={(event) => setOverwrite((current) => (
                                    event.target.checked
                                      ? [...current, row.rowNumber].sort((a, b) => a - b)
                                      : current.filter((value) => value !== row.rowNumber)
                                  ))}
                                  className="h-3.5 w-3.5"
                                />
                                Đè lên
                              </label>
                            </div>
                          ) : (
                            <ul className="space-y-0.5 text-red-700">
                              {row.errors.map((message) => <li key={message}>{message}</li>)}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={onClose}
                      className="rounded-lg px-4 py-2 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 disabled:opacity-60">
                Huỷ
              </button>
              <button type="button" disabled={busy} onClick={() => void handleCommit()}
                      className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600 disabled:opacity-60">
                {busy ? "Đang nhập…" : "Nhập vào thời khoá biểu"}
              </button>
            </div>
          </>
        ) : (
          <div className="mt-4">
            <p className="text-sm text-ink-700">
              Tải mẫu về, điền lịch một tuần rồi tải lên. Hệ thống sẽ cho bạn xem trước từng dòng
              trước khi ghi vào thời khoá biểu.
            </p>
            <a
              href={`/api/timetable/import/template?term=${termId}`}
              download
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 underline hover:text-brand-800"
            >
              Tải mẫu Excel
            </a>

            <div className="mt-4">
              <label htmlFor="timetable-import-file" className="mb-1 block text-xs font-semibold text-ink-700">
                Chọn file Excel
              </label>
              <input
                id="timetable-import-file"
                type="file"
                accept=".xlsx"
                onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); }}
                className="block w-full rounded-lg border border-soft px-3 py-2 text-sm text-ink-900"
              />
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={busy} onClick={onClose}
                      className="rounded-lg px-4 py-2 text-sm font-medium text-ink-500 transition hover:bg-canvas-100 disabled:opacity-60">
                Huỷ
              </button>
              <button type="button" disabled={busy || !file} onClick={() => void handlePreview()}
                      className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-600 disabled:opacity-60">
                {busy ? "Đang đọc…" : "Xem trước"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document === "undefined" ? overlay : createPortal(overlay, document.body);
}
