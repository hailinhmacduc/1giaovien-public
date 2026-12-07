"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { LessonFormV1 } from "@soanday/ai-contracts/src/lesson-form.js";
import { AlertCircle, CheckCircle2, Eye, FileText, Loader2, Pencil, Trash2, Upload } from "../ui/icons.js";
import { ConfirmDialog } from "../ui/modal.js";
import { LessonFormPreview, type LessonFormDetailDto } from "./lesson-form-preview.js";

export interface SampleFormSelection {
  id: string;
  name: string;
}

type Summary = Omit<LessonFormDetailDto, "structure">;

const POLL_MS = 2_000;

/** Teacher-facing text for every error code the upload/analysis can end with. */
export function sampleFormErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case "legacy_doc":
      return "File .doc đời cũ chưa hỗ trợ. Mở file bằng Word, chọn Lưu thành (.docx) rồi tải lại.";
    case "unsupported_type":
      return "Chỉ nhận file Word (.docx) hoặc PDF.";
    case "file_too_large":
      return "File vượt quá 20MB.";
    case "empty_file":
    case "empty_document":
      return "Không tìm thấy nội dung trong file mẫu.";
    case "invalid_filename":
      return "Tên file không hợp lệ. Hãy đổi tên file rồi tải lại.";
    case "daily_limit_reached":
      return "Bạn đã phân tích 10 giáo án mẫu trong 24 giờ qua. Vui lòng thử lại sau.";
    case "subscription_required":
      return "Tính năng cần tài khoản đang còn hạn sử dụng.";
    case "scanned_pdf":
      return "PDF này là ảnh scan nên hệ thống không đọc được chữ. Hãy dùng file Word hoặc PDF xuất trực tiếp từ Word.";
    case "file_too_complex":
      return "File quá lớn hoặc quá phức tạp để phân tích. Hãy bỏ bớt hình ảnh rồi thử lại.";
    case "unsupported_file":
      return "Không đọc được file. Hãy kiểm tra file mở được bằng Word.";
    case "invalid_structure":
      return "Khung đã lưu bị lỗi. Hãy tải lại giáo án mẫu.";
    case "ai_unavailable":
    case "analysis_timeout":
      return "Hệ thống phân tích đang bận. Vui lòng tải lại file sau ít phút.";
    default:
      return "Không phân tích được giáo án mẫu. Vui lòng thử lại.";
  }
}

/**
 * "Theo form giáo án mẫu" panel of step 1: the teacher's saved forms, an
 * upload button, live analysis status and the preview/edit dialog. Selecting
 * a ready form reports `{ id, name }` to the wizard.
 */
export function SampleFormPicker({
  selectedId,
  onSelect,
  onEdit,
  busyId = null,
}: {
  selectedId: string | null;
  /** "Dùng giáo án này làm khung mẫu": lấy cấu trúc cho một bài mới. */
  onSelect: (selection: SampleFormSelection | null) => void;
  /** "Sửa giáo án": mở đúng giáo án đã tải lên, giữ nguyên nội dung. */
  onEdit?: (selection: SampleFormSelection) => void;
  /** Form whose lesson is being created — shows a spinner and blocks double clicks. */
  busyId?: string | null;
}) {
  const [items, setItems] = useState<Summary[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<(LessonFormDetailDto & { structure: LessonFormV1 }) | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Summary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  /** The form just uploaded: auto-select and open its preview once analysis finishes. */
  const awaitingRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/lesson-forms")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body: { items?: Summary[] }) => {
        if (!cancelled) setItems(body.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setError("Không tải được danh sách form đã lưu.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openPreview = useCallback(async (id: string) => {
    setError(null);
    const response = await fetch(`/api/lesson-forms/${id}`).catch(() => null);
    const body = response ? ((await response.json().catch(() => ({}))) as { item?: LessonFormDetailDto }) : {};
    if (!mountedRef.current) return;
    if (!body.item?.structure) {
      setError(sampleFormErrorMessage(body.item?.errorCode));
      return;
    }
    setPreview(body.item as LessonFormDetailDto & { structure: LessonFormV1 });
  }, []);

  // Poll every form still being analyzed.
  const analyzingIds = items.filter((item) => item.status === "analyzing").map((item) => item.id).join(",");
  useEffect(() => {
    if (!analyzingIds) return;
    const timer = window.setTimeout(async () => {
      const ids = analyzingIds.split(",");
      const results = await Promise.all(ids.map(async (id) => {
        const response = await fetch(`/api/lesson-forms/${id}`).catch(() => null);
        if (!response) return null;
        const body = (await response.json().catch(() => ({}))) as { item?: LessonFormDetailDto };
        return body.item ?? null;
      }));
      if (!mountedRef.current) return;
      setItems((current) => current.map((item) => {
        const next = results.find((result) => result?.id === item.id);
        if (!next) return item;
        const { structure: _structure, ...summary } = next;
        return summary;
      }));
      for (const result of results) {
        if (!result || result.id !== awaitingRef.current || result.status === "analyzing") continue;
        awaitingRef.current = null;
        if (result.status === "ready" && result.structure) {
          onSelectRef.current({ id: result.id, name: result.name });
        } else {
          setError(sampleFormErrorMessage(result.errorCode));
        }
      }
    }, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [analyzingIds, items]);

  async function handleFile(file: File) {
    setError(null);
    if (/\.doc$/i.test(file.name)) {
      setError(sampleFormErrorMessage("legacy_doc"));
      return;
    }
    if (!/\.(docx|pdf)$/i.test(file.name)) {
      setError(sampleFormErrorMessage("unsupported_type"));
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError(sampleFormErrorMessage("file_too_large"));
      return;
    }
    setUploading(true);
    try {
      const data = new FormData();
      data.set("file", file);
      const response = await fetch("/api/lesson-forms", { method: "POST", body: data });
      const body = (await response.json().catch(() => ({}))) as { item?: Summary; error?: string };
      if (!response.ok || !body.item) {
        setError(sampleFormErrorMessage(body.error));
        return;
      }
      const item = body.item;
      setItems((current) => [item, ...current.filter((entry) => entry.id !== item.id)]);
      if (item.status === "failed") setError(sampleFormErrorMessage(item.errorCode));
      else awaitingRef.current = item.id;
    } catch {
      setError("Không tải được file lên. Vui lòng thử lại.");
    } finally {
      if (mountedRef.current) setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/lesson-forms/${pendingDelete.id}`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error(String(response.status));
      setItems((current) => current.filter((item) => item.id !== pendingDelete.id));
      if (selectedIdRef.current === pendingDelete.id) onSelectRef.current(null);
      setPendingDelete(null);
    } catch {
      setError("Không xoá được form. Vui lòng thử lại.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="max-w-xl text-xs text-ink-500">
          Tải lên giáo án mẫu (Word .docx hoặc PDF có chữ, tối đa 20MB). Hệ thống bóc tách các mục, bảng, hoạt động cùng nội dung
          của mẫu rồi mở màn soạn để bạn sửa trực tiếp.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleFile(file);
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
          {uploading ? "Đang tải lên…" : "Tải giáo án mẫu"}
        </button>
      </div>

      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-ink-500">Đang tải form đã lưu…</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-canvas-300 px-3 py-4 text-center text-sm text-ink-500">
          Bạn chưa có form nào. Bấm “Tải giáo án mẫu” để bắt đầu.
        </p>
      ) : (
        <ul aria-label="Form của tôi" className="flex flex-col gap-2">
          {items.map((item) => {
            const selected = item.id === selectedId;
            const ready = item.status === "ready";
            const busy = busyId === item.id;
            return (
              <li key={item.id}>
                <div
                  className={`flex flex-col gap-2 rounded-xl border px-3 py-2.5 transition sm:flex-row sm:items-center sm:gap-3 ${
                    selected ? "border-brand-400 bg-brand-50 ring-1 ring-brand-300" : "border-canvas-300 bg-canvas-50"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${selected ? "bg-brand-500 text-white" : "bg-canvas-100 text-ink-500"}`}>
                      {item.status === "analyzing" || busy
                        ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        : selected ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0">
                      <span className="line-clamp-2 break-words text-sm font-semibold text-ink-900">{item.name}</span>
                      <span className="mt-0.5 line-clamp-2 break-words text-xs text-ink-500">
                        {item.status === "analyzing"
                          ? "Đang bóc tách cấu trúc và nội dung giáo án mẫu… (thường 20–60 giây)"
                          : item.status === "failed"
                            ? sampleFormErrorMessage(item.errorCode)
                            : busy
                              ? "Đang mở màn soạn…"
                              : item.sourceFileName}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pl-11 sm:pl-0">
                    {ready && onEdit ? (
                      <button
                        type="button"
                        onClick={() => onEdit({ id: item.id, name: item.name })}
                        disabled={Boolean(busyId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Sửa giáo án
                      </button>
                    ) : null}
                    {ready ? (
                      <button
                        type="button"
                        onClick={() => onSelect({ id: item.id, name: item.name })}
                        disabled={Boolean(busyId)}
                        className={
                          onEdit
                            ? "inline-flex items-center gap-1.5 rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60"
                            : "inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
                        }
                      >
                        Dùng giáo án này làm khung mẫu
                      </button>
                    ) : null}
                    {ready ? (
                      <button
                        type="button"
                        onClick={() => void openPreview(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
                      >
                        <Eye className="h-4 w-4" aria-hidden="true" />
                        Xem & sửa khung
                      </button>
                    ) : null}
                    {item.status !== "analyzing" && !busy ? (
                      <button
                        type="button"
                        onClick={() => setPendingDelete(item)}
                        aria-label={`Xoá form ${item.name}`}
                        className="rounded-md p-1 text-ink-400 transition hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {preview ? (
        <LessonFormPreview
          form={preview}
          onClose={() => setPreview(null)}
          onSaved={(saved) => {
            const { structure: _structure, ...summary } = saved;
            setItems((current) => current.map((item) => (item.id === saved.id ? summary : item)));
            setPreview(null);
          }}
        />
      ) : null}

      {pendingDelete ? (
        <ConfirmDialog
          title="Xoá form này?"
          message={`Form “${pendingDelete.name}” sẽ bị xoá khỏi danh sách. Các giáo án đã soạn theo form này vẫn giữ nguyên.`}
          confirmLabel="Xoá form"
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      ) : null}
    </div>
  );
}
