"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, FileText, Loader2, Pencil, Search, Trash2, Upload } from "../ui/icons.js";
import { DEMO_MATERIALS } from "../demo-content.js";
import { Card } from "../ui/card.js";
import {
  MaterialForm,
  type MaterialGradeOption,
  type MaterialSubjectOption,
} from "./material-form.js";
import { MaterialPreview } from "./material-preview.js";

export type { MaterialGradeOption, MaterialSubjectOption } from "./material-form.js";

export interface MaterialStorageInfo {
  plan: "LITE" | "STANDARD" | "PRO" | "TEAM" | null;
  limitBytes: number;
  usedBytes: number;
  remainingBytes: number;
  maxFileBytes: number;
}

export interface MaterialListItem {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  grade_id: number | null;
  subject_id: string | null;
  error_code: string | null;
  created_at: string;
  updated_at: string;
  isDemo?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const PLAN_NAMES: Record<string, string> = { LITE: "Lite", STANDARD: "Standard", PRO: "Pro", TEAM: "Team" };

function planLabel(plan: MaterialStorageInfo["plan"]): string {
  return plan ? PLAN_NAMES[plan] ?? plan : "chưa kích hoạt";
}

const RECOVERY_PENDING_ERRORS = new Set(["enqueue_pending", "retry_enqueue_pending", "cleanup_pending"]);
function statusLabel(status: MaterialListItem["status"], errorCode: string | null): string {
  if (status === "failed" && RECOVERY_PENDING_ERRORS.has(errorCode ?? "")) return "Đang hoàn tất lưu";
  switch (status) {
    case "ready": return "Đã lưu";
    case "processing": return "Đang hoàn tất lưu";
    case "failed":
      if (errorCode === "upload_failed") return "Tải lên thất bại";
      return "Không lưu được";
    default: return "Đang hoàn tất lưu";
  }
}

function statusClass(status: MaterialListItem["status"], errorCode: string | null): string {
  if (status === "failed" && RECOVERY_PENDING_ERRORS.has(errorCode ?? "")) return "bg-amber-50 text-amber-700";
  switch (status) {
    case "ready": return "bg-emerald-50 text-emerald-700";
    case "processing": return "bg-amber-50 text-amber-700";
    case "failed": return "bg-red-50 text-red-700";
    default: return "bg-canvas-100 text-ink-500";
  }
}

function subjectLabel(item: MaterialListItem, subjectNames: Record<string, string>): string {
  const grade = item.grade_id === null || item.grade_id === 0 ? null : `Lớp ${item.grade_id}`;
  const demoSubjects: Record<string, string> = {
    "demo-toan": "Toán",
    "demo-tieng-viet": "Tiếng Việt",
    "demo-khtn": "Khoa học tự nhiên",
  };
  const subject = item.subject_id ? demoSubjects[item.subject_id] ?? subjectNames[item.subject_id] ?? null : null;
  if (grade && subject) return `${grade} · ${subject}`;
  return grade ?? subject ?? "Dùng chung";
}

export function MaterialLibrary({
  initialItems,
  grades = [],
  subjects = [],
  demoMode = false,
  storage: initialStorage = null,
  onItemsChanged,
  onStorageChanged,
}: {
  initialItems: MaterialListItem[];
  grades?: MaterialGradeOption[];
  subjects?: MaterialSubjectOption[];
  demoMode?: boolean;
  storage?: MaterialStorageInfo | null;
  onItemsChanged?: (items: MaterialListItem[]) => void;
  onStorageChanged?: (storage: MaterialStorageInfo) => void;
}) {
  const [items, setItems] = useState<MaterialListItem[]>(demoMode ? DEMO_MATERIALS : initialItems);
  const [storage, setStorage] = useState<MaterialStorageInfo | null>(initialStorage);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<MaterialListItem | null>(null);
  const [previewing, setPreviewing] = useState<MaterialListItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<MaterialListItem["status"] | "all">("all");
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadKeysRef = useRef(new Map<string, string>());
  const isDemoMode = demoMode;
  const storageBlocked = !demoMode && storage !== null && storage.limitBytes <= 0;
  const storagePercent = storage && storage.limitBytes > 0
    ? Math.min(100, Math.round((storage.usedBytes / storage.limitBytes) * 100))
    : 0;
  const syncItems = useCallback((next: MaterialListItem[]) => {
    setItems(next);
    onItemsChanged?.(next);
  }, [onItemsChanged]);
  const subjectNames = useMemo(() => Object.fromEntries(subjects.map((subject) => [subject.id, subject.name_vi])), [subjects]);
  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("vi-VN");
    return items.filter((item) => {
      const matchesQuery = !normalizedQuery || `${item.filename} ${subjectLabel(item, subjectNames)}`.toLocaleLowerCase("vi-VN").includes(normalizedQuery);
      return matchesQuery && (statusFilter === "all" || item.status === statusFilter);
    });
  }, [items, query, statusFilter, subjectNames]);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/materials", { cache: "no-store" });
    if (!response.ok) throw new Error("refresh failed");
    const body = (await response.json()) as { items?: MaterialListItem[]; storage?: MaterialStorageInfo };
    syncItems(body.items ?? []);
    if (body.storage) {
      setStorage(body.storage);
      onStorageChanged?.(body.storage);
    }
  }, [onStorageChanged, syncItems]);

  useEffect(() => {
    if (!isDemoMode) setItems(initialItems);
  }, [initialItems, isDemoMode]);

  useEffect(() => {
    if (!isDemoMode) setStorage(initialStorage);
  }, [initialStorage, isDemoMode]);

  async function upload(file: File) {
    if (storage && storage.limitBytes <= 0) {
      setMessage(null);
      setError(`Gói ${planLabel(storage.plan)} chưa bao gồm kho lưu trữ học liệu. Hãy nâng cấp để tải tài liệu lên.`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    if (storage && file.size > storage.remainingBytes) {
      setMessage(null);
      setError(`Không đủ dung lượng: còn ${formatBytes(storage.remainingBytes)} trong ${formatBytes(storage.limitBytes)}, tài liệu này nặng ${formatBytes(file.size)}. Hãy xóa bớt tài liệu cũ hoặc nâng cấp gói.`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    const uploadFingerprint = `${file.name}\u0000${file.type}\u0000${file.size}\u0000${file.lastModified}`;
    const idempotencyKey = uploadKeysRef.current.get(uploadFingerprint) ?? crypto.randomUUID();
    uploadKeysRef.current.set(uploadFingerprint, idempotencyKey);
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/materials", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: form,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (body?.error === "storage_not_in_plan" || body?.error === "storage_quota_exceeded") {
          setStorage((current) => current ? { ...current, plan: body.plan ?? current.plan, limitBytes: Number(body.limitBytes ?? current.limitBytes), usedBytes: Number(body.usedBytes ?? current.usedBytes), remainingBytes: Number(body.remainingBytes ?? current.remainingBytes) } : current);
          setError(body.error === "storage_not_in_plan"
            ? `Gói ${planLabel(body.plan ?? null)} chưa bao gồm kho lưu trữ học liệu. Hãy nâng cấp để tải tài liệu lên.`
            : `Không đủ dung lượng: còn ${formatBytes(Number(body.remainingBytes ?? 0))} trong ${formatBytes(Number(body.limitBytes ?? 0))}. Hãy xóa bớt tài liệu cũ hoặc nâng cấp gói.`);
          return;
        }
        throw new Error(typeof body?.error === "string" ? body.error : "upload_failed");
      }
      await refresh();
      uploadKeysRef.current.delete(uploadFingerprint);
      setMessage("Đã lưu tài liệu. Bạn có thể mở xem ngay.");
    } catch (uploadError) {
      setError(uploadError instanceof Error && uploadError.message === "file_too_large"
        ? "Tài liệu vượt quá giới hạn 20 MB."
        : "Không tải được tài liệu. Vui lòng kiểm tra định dạng PDF, Word (.docx), Excel (.xls/.xlsx), TXT/CSV và thử lại.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove(id: string) {
    setError(null);
    const target = items.find((item) => item.id === id);
    if (target?.isDemo) {
      syncItems(items.filter((item) => item.id !== id));
      setMessage("Đã ẩn tài liệu minh họa khỏi danh sách trên thiết bị này.");
      return;
    }
    try {
      const response = await fetch(`/api/materials/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("delete failed");
      setItems((current) => current.filter((item) => item.id !== id));
      const freed = Number(target?.size_bytes ?? 0);
      setStorage((current) => {
        if (!current || freed <= 0) return current;
        const usedBytes = Math.max(0, current.usedBytes - freed);
        const next = { ...current, usedBytes, remainingBytes: Math.max(0, current.limitBytes - usedBytes) };
        onStorageChanged?.(next);
        return next;
      });
    } catch {
      setError("Không xóa được tài liệu. Vui lòng thử lại.");
    }
  }

  function handleDemoDownload() {
    setMessage("Đây là tài liệu minh họa — file tải xuống sẽ khả dụng sau khi bạn tải học liệu thật.");
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold text-ink-900">Thêm học liệu</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">Tải PDF, Word (.docx), Excel (.xls/.xlsx), TXT hoặc CSV riêng tư, tối đa 20 MB mỗi file. File được lưu nguyên bản để bạn xem trước hoặc tải xuống bất cứ lúc nào.</p>
          </div>
          {isDemoMode ? <button type="button" onClick={() => setMessage("Bản demo không tải file hoặc ghi dữ liệu.")} className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"><Upload className="h-4 w-4" aria-hidden="true" />Xem luồng tải lên</button> : <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            {uploading ? "Đang tải..." : "Tải tài liệu"}
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.docx,.xlsx,.xls,.txt,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/plain,text/csv"
              disabled={uploading || storageBlocked}
              className="sr-only"
              aria-label="Chọn file học liệu"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
          </label>}
        </div>
        {isDemoMode ? <div className="flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700"><FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span><strong>Kho học liệu minh họa</strong> · Bạn có thể khám phá bố cục trước khi tải tài liệu thật.</span></div> : null}
        {storageBlocked ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
            <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Gói <strong>{planLabel(storage?.plan ?? null)}</strong> chưa bao gồm kho lưu trữ học liệu.</span>
            <a href="/pricing" className="font-semibold underline underline-offset-2">Nâng cấp để có 200 MB (Pro)</a>
          </div>
        ) : null}
        {!isDemoMode && storage && storage.limitBytes > 0 ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium text-ink-700">Dung lượng đã dùng</span>
              <span className="text-ink-500">{formatBytes(storage.usedBytes)} / {formatBytes(storage.limitBytes)} · gói {planLabel(storage.plan)}</span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-canvas-200"
              role="progressbar"
              aria-label="Dung lượng kho học liệu đã dùng"
              aria-valuenow={storagePercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className={`h-full rounded-full ${storagePercent >= 90 ? "bg-red-500" : storagePercent >= 75 ? "bg-amber-500" : "bg-brand-500"}`} style={{ width: `${storagePercent}%` }} />
            </div>
            <p className="text-xs text-ink-500">Còn trống {formatBytes(storage.remainingBytes)}. Xóa tài liệu cũ để lấy lại dung lượng.</p>
          </div>
        ) : null}
      </Card>

      {message ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700" role="status">{message}</p> : null}
      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-ink-900">Tài liệu của bạn</p>
            <p className="mt-1 text-sm text-ink-500">{filteredItems.length} tài liệu hiển thị · chỉ lưu trữ riêng tư và xem bản gốc</p>
          </div>
          {isDemoMode ? <span className="rounded-full bg-canvas-100 px-3 py-1 text-xs font-semibold text-ink-500">Mẫu minh họa</span> : null}
        </div>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_190px]">
          <label className="relative block">
            <span className="sr-only">Tìm kiếm học liệu</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm theo tên hoặc môn học…" aria-label="Tìm kiếm học liệu" className="h-10 w-full rounded-lg border border-canvas-300 bg-canvas-50 pl-9 pr-3 text-sm text-ink-900 outline-none placeholder:text-ink-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </label>
          <label>
            <span className="sr-only">Lọc trạng thái</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as MaterialListItem["status"] | "all")} aria-label="Lọc trạng thái" className="h-10 w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 text-sm text-ink-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              <option value="all">Tất cả trạng thái</option>
              <option value="ready">Đã lưu</option>
              <option value="processing">Đang hoàn tất lưu</option>
              <option value="pending">Đang hoàn tất lưu</option>
              <option value="failed">Không lưu được</option>
            </select>
          </label>
        </div>

        {filteredItems.length === 0 ? (
          <div className="py-8 text-center text-sm text-ink-500">
            <FileText className="mx-auto mb-2 h-8 w-8 text-ink-300" aria-hidden="true" />
            <p className="font-medium text-ink-700">Không có tài liệu phù hợp</p>
            <p className="mt-1">Hãy thử đổi từ khóa hoặc trạng thái.</p>
          </div>
        ) : (
          <ul className="divide-y divide-canvas-200">
            {filteredItems.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><FileText className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-medium text-ink-900">{item.filename}</p>
                      {item.isDemo ? <span className="rounded-full bg-canvas-100 px-2 py-0.5 text-[11px] font-medium text-ink-500">Demo</span> : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                      <span>{formatBytes(Number(item.size_bytes))}</span><span aria-hidden="true">·</span><span>{subjectLabel(item, subjectNames)}</span>
                      <span className={`rounded-full px-2 py-0.5 font-medium ${statusClass(item.status, item.error_code)}`}>{statusLabel(item.status, item.error_code)}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 pl-13">
                  {!item.isDemo ? <button type="button" onClick={() => setPreviewing(item)} aria-label={`Xem trước ${item.filename}`} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Eye className="h-4 w-4" aria-hidden="true" /> Xem trước</button> : null}
                  {item.status === "ready" ? item.isDemo ? (
                    <button type="button" onClick={handleDemoDownload} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Download className="h-4 w-4" aria-hidden="true" /> Xem demo</button>
                  ) : (
                    <a href={`/api/materials/${encodeURIComponent(item.id)}/download?download=1`} className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50"><Download className="h-4 w-4" aria-hidden="true" /> Tải xuống</a>
                  ) : null}
                  {!item.isDemo ? <button type="button" onClick={() => setEditing(item)} aria-label={`Chỉnh sửa ${item.filename}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Pencil className="h-4 w-4" aria-hidden="true" /></button> : null}
                  <button type="button" onClick={() => void remove(item.id)} aria-label={`Xóa ${item.filename}`} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-canvas-300 text-ink-500 hover:bg-canvas-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing ? <MaterialForm item={editing} grades={grades} subjects={subjects} onCancel={() => setEditing(null)} onSaved={(updated) => {
        syncItems(items.map((item) => item.id === editing.id ? { ...item, ...updated } as MaterialListItem : item));
        setEditing(null);
        setMessage("Đã cập nhật thông tin học liệu.");
      }} /> : null}
      {previewing ? <MaterialPreview item={previewing} onClose={() => setPreviewing(null)} /> : null}
    </div>
  );
}
