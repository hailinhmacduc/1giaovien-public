"use client";

import React, { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { PUBLIC_PAUSE_MESSAGE, PUBLIC_PAUSE_QUERY } from "../../lib/public-access.js";

export function PublicPauseNotice({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has(PUBLIC_PAUSE_QUERY)) {
      dialog.current?.showModal();
    }
  }, []);

  function openForAppLink(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest("a") : null;
    if (!link || link.origin !== window.location.origin) return;
    if (link.pathname !== "/login") return;

    event.preventDefault();
    dialog.current?.showModal();
  }

  function clearNoticeQuery() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(PUBLIC_PAUSE_QUERY)) return;
    url.searchParams.delete(PUBLIC_PAUSE_QUERY);
    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <div onClickCapture={openForAppLink}>
      {children}
      <dialog
        ref={dialog}
        className="public-pause-dialog"
        aria-labelledby="public-pause-title"
        aria-describedby="public-pause-message"
        onClose={clearNoticeQuery}
      >
        <h2 id="public-pause-title">Thông báo</h2>
        <p id="public-pause-message">{PUBLIC_PAUSE_MESSAGE} <span>Trân trọng.</span></p>
        <form method="dialog">
          <button type="submit" className="btn btn-brand" autoFocus>Đóng</button>
        </form>
      </dialog>
    </div>
  );
}
