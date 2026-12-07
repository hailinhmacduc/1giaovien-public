"use client";

import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./button.js";
import { X, AlertTriangle } from "./icons.js";

/**
 * Shared in-app dialog shell. Replaces the browser's native
 * `prompt()` / `confirm()` chrome (which cannot be styled and renders as an
 * OS-level alert bar) with the product's own card language: portal to
 * `document.body`, dimmed backdrop, Esc to close, and focus moved into the
 * panel on open so keyboard users land inside the dialog.
 */
export function Modal({
  title,
  description,
  icon,
  onClose,
  footer,
  children,
  size = "md",
  onSubmit,
}: {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children?: ReactNode;
  size?: "sm" | "md" | "lg";
  onSubmit?: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!mounted) return;
    // Autofocus the first field (or the confirm button) so the dialog behaves
    // like the native prompt it replaces: type immediately, Enter to submit.
    const focusable = panelRef.current?.querySelector<HTMLElement>(
      "input:not([type=hidden]), select, textarea, button[data-autofocus]",
    );
    (focusable ?? panelRef.current)?.focus();
  }, [mounted]);

  if (!mounted) return null;

  const width = size === "sm" ? "max-w-md" : size === "lg" ? "max-w-3xl" : "max-w-lg";
  const panel = (
    <div
      ref={panelRef}
      tabIndex={-1}
      className={`relative z-10 w-full ${width} overflow-hidden rounded-2xl bg-canvas-50 shadow-2xl outline-none ring-1 ring-ink-900/5`}
    >
      <div className="flex items-start gap-3 border-b border-canvas-200 px-5 py-4">
        {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-ink-900">{title}</h2>
          {description ? <p className="mt-1 text-sm text-ink-500">{description}</p> : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="-mr-1 rounded-lg p-1 text-ink-400 transition hover:bg-canvas-100 hover:text-ink-700"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {children ? <div className={size === "lg" ? "max-h-[70vh] overflow-y-auto px-5 py-4" : "px-5 py-4"}>{children}</div> : null}
      {footer ? (
        <div className="flex justify-end gap-2 border-t border-canvas-200 bg-canvas-100/60 px-5 py-3">{footer}</div>
      ) : null}
    </div>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button type="button" className="absolute inset-0 bg-ink-900/40 backdrop-blur-sm" aria-label="Đóng" onClick={onClose} />
      {onSubmit ? (
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {panel}
        </form>
      ) : (
        panel
      )}
    </div>,
    document.body,
  );
}

/** Yes/no dialog used in place of `window.confirm`. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Xác nhận",
  cancelLabel = "Huỷ",
  tone = "danger",
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      description={message}
      size="sm"
      onClose={onCancel}
      icon={
        tone === "danger" ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-100">
            <AlertTriangle className="h-5 w-5 text-rose-600" aria-hidden="true" />
          </span>
        ) : null
      }
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>{cancelLabel}</Button>
          <Button variant={tone === "danger" ? "danger" : "primary"} onClick={onConfirm} disabled={busy} data-autofocus>
            {busy ? "Đang xử lý…" : confirmLabel}
          </Button>
        </>
      }
    />
  );
}

/** Label + control pair matching the dialog's field styling. */
export function ModalField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-ink-700">{label}</span>
      {children}
      {hint ? <span className="text-xs text-ink-400">{hint}</span> : null}
    </label>
  );
}

export const modalInputClass =
  "w-full rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 transition focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";
