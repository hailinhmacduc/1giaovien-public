"use client";
import React from "react";
import { ZaloMark } from "../ui/brand-icons.js";
import { ArrowRight } from "../ui/icons.js";
import { ZaloDialog, type ZaloStatus } from "../timetable/zalo-dialog.js";

export function PreschoolZaloPanel() {
  const [linked, setLinked] = React.useState<boolean | null>(null);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    void fetch("/api/preschool/zalo/status", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("status_failed");
        return response.json() as Promise<ZaloStatus>;
      })
      .then((status) => { if (active) setLinked(status.linked); })
      .catch(() => { if (active) setLinked(false); });
    return () => { active = false; };
  }, []);
  return <>
    <button type="button" className="ps-zalo-panel" onClick={() => setOpen(true)} aria-label="Nhận lịch Mầm non qua Zalo">
      <span className="ps-zalo-mark"><ZaloMark /></span>
      <span><strong>Nhận lịch Mầm non qua Zalo</strong><small>Mỗi sáng: sự kiện và giáo án đã lên lịch</small></span>
      <span className={`ps-zalo-status${linked ? " connected" : ""}`}>{linked === null ? "Đang kiểm tra…" : linked ? "Đã kết nối" : "Kết nối"}</span>
      <ArrowRight size={17} />
    </button>
    {open ? <ZaloDialog scope="preschool" onLinkedChange={setLinked} onClose={() => setOpen(false)} /> : null}
  </>;
}
