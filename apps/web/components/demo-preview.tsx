"use client";

import React, { useEffect, useState } from "react";
import { MaterialLibrary } from "./materials/material-library.js";
import { SettingsPage } from "./settings/settings-page.js";
import { AppQueryProvider } from "./query-provider.js";
import { TemplateList } from "./templates/template-list.js";
import { DerivativePage } from "./toolkit/derivative-page.js";
import { DEMO_VIEW_BY_ROUTE, DEMO_VIEW_EVENT, isDemoView, type DemoView } from "../lib/teaching-tools/demo-views.js";

const VIEWS = Object.values(DEMO_VIEW_BY_ROUTE);

export function DemoPreview() {
  const [view, setView] = useState<DemoView>("templates");

  useEffect(() => {
    const syncRequestedView = () => {
      const requestedView = new URLSearchParams(window.location.search).get("view");
      setView(isDemoView(requestedView) ? requestedView : "templates");
    };
    const handleDemoViewEvent = (event: Event) => {
      const nextView = (event as CustomEvent<DemoView>).detail;
      if (isDemoView(nextView)) setView(nextView);
    };
    syncRequestedView();
    window.addEventListener("popstate", syncRequestedView);
    window.addEventListener(DEMO_VIEW_EVENT, handleDemoViewEvent);
    return () => {
      window.removeEventListener("popstate", syncRequestedView);
      window.removeEventListener(DEMO_VIEW_EVENT, handleDemoViewEvent);
    };
  }, []);

  function selectView(nextView: DemoView) {
    setView(nextView);
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextView);
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new CustomEvent(DEMO_VIEW_EVENT, { detail: nextView }));
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <div className="rounded-2xl border border-brand-100 bg-brand-50 px-5 py-4 md:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand-600">1giaovien · bản xem thử</p>
            <h1 className="mt-1 text-xl font-semibold text-ink-900 md:text-2xl">Bộ công cụ soạn bài</h1>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-ink-700">Dùng thanh chuyển màn hình bên dưới để xem mockup đã dựng. Đây là dữ liệu minh họa, không tạo giáo án hay tải file thật.</p>
          </div>
          <span className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 shadow-sm">Demo UI-only</span>
        </div>
      </div>

      <nav aria-label="Các màn hình mockup" className="flex gap-2 overflow-x-auto pb-1">
        {VIEWS.map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectView(item.id)}
              className={`shrink-0 rounded-full px-3.5 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${active ? "bg-brand-500 text-white" : "border border-canvas-300 bg-canvas-50 text-ink-700 hover:border-brand-200 hover:bg-brand-50"}`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {view === "templates" ? <TemplateList items={[]} subjectNames={{}} /> : null}
      {view === "quiz" ? <DerivativePage kind="quiz" lessons={[]} /> : null}
      {view === "worksheet" ? <DerivativePage kind="worksheet" lessons={[]} /> : null}
      {view === "materials" ? <MaterialLibrary initialItems={[]} demoMode /> : null}
      {view === "settings" ? <AppQueryProvider userId="demo-preview"><SettingsPage /></AppQueryProvider> : null}
    </div>
  );
}
