"use client";

import React, { useCallback, type ComponentProps, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { warmAppRoute } from "../lib/client-data/navigation-warmup.js";
import { finishNavigationIntent, startNavigationIntent, useNavigationPending } from "./navigation-progress.js";

type NavigationLinkProps = Omit<ComponentProps<typeof Link>, "href" | "children"> & {
  href: string;
  active: boolean;
  children: ReactNode;
};

function isPrimaryNavigationClick(event: ReactMouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented
    && event.button === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey;
}

/**
 * A sidebar link that warms the destination only after direct user intent.
 * Default Link viewport prefetching stays disabled to avoid waking every app
 * feature and its data while the sidebar is merely visible.
 */
export function NavigationLink({ href, active, onClick, onMouseEnter, onFocus, onTouchStart, children, ...props }: NavigationLinkProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const pending = useNavigationPending(href);

  const warm = useCallback(() => {
    warmAppRoute({ href, router, queryClient });
  }, [href, queryClient, router]);

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      aria-busy={pending || undefined}
      // Trang đích phải lấy dữ liệu từ máy chủ nên không thể tức thì; thứ CÓ
      // THỂ tức thì là phản hồi. Trước đây cú bấm chỉ đặt `aria-busy` — không
      // đổi gì nhìn thấy được — nên suốt khoảng chờ, mục vừa bấm trông y như
      // chưa bấm và cảm giác là "máy không nhận". Thuộc tính này cho nó sáng
      // lên ngay; xem `[data-nav-pending]` trong globals.css.
      data-nav-pending={pending || undefined}
      onMouseEnter={(event) => {
        warm();
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        warm();
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        warm();
        onTouchStart?.(event);
      }}
      onClick={(event) => {
        onClick?.(event);
        if (isPrimaryNavigationClick(event)) {
          if (active) finishNavigationIntent();
          else startNavigationIntent(href);
        }
      }}
    >
      {children}
    </Link>
  );
}
