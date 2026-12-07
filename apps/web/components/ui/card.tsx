import React, { type HTMLAttributes } from "react";
import { DongSonDrum } from "./culture.js";

/**
 * Surface primitive: rounded panel with a warm gold-soft border + subtle shadow
 * on the crisp white card surface (blue-gold Đông Sơn theme).
 *
 * Set `decor` to tuck a faint trống-đồng corner into the bottom-right corner
 * for special/AI panels — opt-in so ordinary cards (which may host menus that
 * overflow their bounds) are never clipped.
 */
export function Card({
  className = "",
  decor = false,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { decor?: boolean }) {
  if (decor) {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card ${className}`}
        {...props}
      >
        <DongSonDrum
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 h-56 w-56 text-[rgba(224,166,66,0.18)]"
        />
        <div className="relative">{children}</div>
      </div>
    );
  }
  return (
    <div className={`rounded-2xl border border-soft bg-canvas-50 p-5 shadow-card ${className}`} {...props}>
      {children}
    </div>
  );
}
