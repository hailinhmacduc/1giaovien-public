"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PRESCHOOL_ILLUSTRATIONS } from "@soanday/ai-contracts/src/preschool-illustrations.js";
import type { PexelsPhotoRef, PlanVisual } from "@soanday/ai-contracts/src/preschool.js";
import { foldVietnamese, illustrationSrc, PRESCHOOL_ILLUSTRATION_CATEGORIES } from "../../lib/preschool/illustrations.js";
import { Loader2, Search, X } from "../ui/icons.js";

type SearchPhoto = { id: number; alt: string; photographer: string; thumbUrl: string };

function photoError(status: number) {
  if (status === 429) return "Cô đã dùng hết 60 lượt tìm ảnh hôm nay. Mai cô thử lại nhé.";
  if (status === 503) return "Tính năng ảnh thật chưa được bật. Cô vẫn có thể chọn trong bộ tranh.";
  return "Chưa lấy được ảnh lúc này, cô thử lại sau nhé.";
}

export function VisualPicker({
  title,
  current,
  defaultQuery,
  onPick,
  onClose,
}: {
  title: string;
  current: PlanVisual;
  defaultQuery: string;
  onPick: (visual: PlanVisual) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"library" | "photos">("library");
  const [category, setCategory] = useState("all");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState(defaultQuery.slice(0, 80));
  const [photos, setPhotos] = useState<SearchPhoto[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const library = useMemo(() => {
    const needle = foldVietnamese(filter);
    return PRESCHOOL_ILLUSTRATIONS.filter((item) =>
      (category === "all" || item.category === category) && (!needle || foldVietnamese(item.label).includes(needle)));
  }, [category, filter]);

  async function search() {
    const q = query.trim();
    if (!q) {
      setMessage("Cô nhập từ khóa để tìm ảnh nhé.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/preschool/photos/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      if (!response.ok) {
        setPhotos(null);
        setMessage(photoError(response.status));
        return;
      }
      const payload = await response.json() as { photos: SearchPhoto[] };
      setPhotos(payload.photos);
      if (payload.photos.length === 0) setMessage("Không có ảnh phù hợp, cô thử từ khóa khác (tiếng Anh thường cho nhiều kết quả hơn).");
    } catch {
      setMessage(photoError(0));
    } finally {
      setBusy(false);
    }
  }

  async function choosePhoto(photo: SearchPhoto) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/preschool/photos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ photoId: photo.id }),
      });
      if (!response.ok) {
        setMessage(photoError(response.status));
        return;
      }
      const payload = await response.json() as { photo: PexelsPhotoRef };
      onPick(payload.photo);
    } catch {
      setMessage(photoError(0));
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="ps-editor ps-visual-picker"
      aria-labelledby="ps-visual-picker-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="ps-editor-head">
        <h2 id="ps-visual-picker-title">{title}</h2>
        <button type="button" className="ps-icon-button" aria-label="Đóng chọn tranh" onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="ps-editor-body">
        <div role="tablist" aria-label="Nguồn tranh" className="ps-visual-tabs">
          <button type="button" role="tab" aria-selected={tab === "library"} onClick={() => setTab("library")}>Bộ tranh</button>
          <button type="button" role="tab" aria-selected={tab === "photos"} onClick={() => setTab("photos")}>Ảnh thật</button>
        </div>
        {tab === "library" ? (
          <section role="tabpanel" aria-label="Bộ tranh" className="ps-visual-panel">
            <div className="ps-form-grid">
              <label>
                Tìm tranh
                <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="VD: con mèo, rửa tay" />
              </label>
              <label>
                Nhóm
                <select value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="all">Tất cả</option>
                  {Object.entries(PRESCHOOL_ILLUSTRATION_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            <div className="ps-visual-grid">
              {library.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="ps-visual-option"
                  aria-label={item.label}
                  aria-pressed={current === item.key}
                  onClick={() => onPick(item.key)}
                >
                  <img src={illustrationSrc(item.key)} alt="" decoding="async" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
            {library.length === 0 ? <p className="ps-ai-hint">Không có tranh phù hợp, cô thử từ khóa khác hoặc tab Ảnh thật.</p> : null}
          </section>
        ) : (
          <section role="tabpanel" aria-label="Ảnh thật" className="ps-visual-panel">
            <form
              className="ps-visual-search"
              onSubmit={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void search();
              }}
            >
              <label>
                Từ khóa ảnh
                <input value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} placeholder="VD: children washing hands" />
              </label>
              <button type="submit" className="ps-primary" aria-label="Tìm ảnh" disabled={busy}>
                {busy ? <Loader2 className="ps-spin" size={16} /> : <Search size={16} />} <span>Tìm ảnh</span>
              </button>
            </form>
            <p className="ps-ai-hint">Ảnh miễn phí từ Pexels; tên tác giả được ghi dưới ảnh.</p>
            {photos && photos.length > 0 ? (
              <div className="ps-visual-grid ps-visual-photos">
                {photos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    className="ps-visual-option"
                    aria-label={`Chọn ảnh của ${photo.photographer}`}
                    disabled={busy}
                    onClick={() => void choosePhoto(photo)}
                  >
                    <img src={photo.thumbUrl} alt={photo.alt} loading="lazy" decoding="async" />
                    <span>{photo.photographer}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        )}
        {message ? <p role="alert" className="ps-visual-message">{message}</p> : null}
      </div>
      <footer className="ps-editor-foot">
        <button type="button" className="ps-secondary" onClick={() => onPick(null)}>Bỏ tranh</button>
        <button type="button" className="ps-secondary" onClick={onClose}>Đóng</button>
      </footer>
    </dialog>,
    document.body,
  );
}
