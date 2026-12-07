"use client";

import Link from "next/link";
import React from "react";
import { useQuery } from "@tanstack/react-query";
import type { ClassListItem } from "../../lib/homeroom/classes.js";
import { queryKeys } from "../../lib/client-data/query-keys.js";
import { GraduationCap, Plus, Users } from "../ui/icons.js";
import { Card } from "../ui/card.js";
import { buttonClassName } from "../ui/button.js";
import { EmptyState } from "./empty-state.js";
import { Chip } from "./chips.js";
import { SampleClassButton } from "./sample-class-button.js";

async function fetchHomeroomClasses(): Promise<{ items: ClassListItem[] }> {
  const response = await fetch("/api/homeroom/classes", { cache: "no-store" });
  const body = await response.json().catch(() => ({})) as { items?: ClassListItem[] };
  if (!response.ok) throw new Error("homeroom_classes_request_failed");
  return { items: body.items ?? [] };
}

export function HomeroomClassList() {
  const classesQuery = useQuery({
    queryKey: queryKeys.homeroomClasses,
    queryFn: fetchHomeroomClasses,
    staleTime: 0,
    refetchOnMount: "always",
    meta: { persist: false },
  });
  const classes = classesQuery.data?.items ?? [];

  return <div className="mx-auto flex max-w-6xl flex-col gap-4">
    <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div><h1 className="text-xl font-semibold text-ink-900">Sổ chủ nhiệm</h1><p className="text-sm text-ink-500">Chọn lớp chủ nhiệm để quản lý, hoặc tạo lớp mới.</p></div>
      <div className="flex items-center gap-2">{classes.length > 0 ? <SampleClassButton /> : null}<Link href="/so-chu-nhiem/new" className={buttonClassName("primary")}><Plus className="h-4 w-4" aria-hidden="true" /> Tạo lớp mới</Link></div>
    </header>
    {classesQuery.isPending ? <Card><p className="py-8 text-center text-sm text-ink-500">Đang tải danh sách lớp…</p></Card>
      : classesQuery.isError && !classesQuery.data ? <Card><p role="alert" className="py-8 text-center text-sm font-semibold text-rose-700">Không tải được danh sách lớp. <button type="button" className="underline" onClick={() => void classesQuery.refetch()}>Thử lại</button></p></Card>
      : classes.length === 0 ? <EmptyState icon={<GraduationCap className="h-6 w-6" aria-hidden="true" />} title="Chưa có lớp chủ nhiệm nào" description="Tạo lớp đầu tiên để bắt đầu quản lý học sinh, điểm danh, điểm số và thi đua." action={<div className="flex flex-col items-center gap-3"><Link href="/so-chu-nhiem/new" className={buttonClassName("primary")}><Plus className="h-4 w-4" aria-hidden="true" /> Tạo lớp mới</Link><div className="flex flex-col items-center gap-1"><SampleClassButton /><span className="text-xs text-ink-400">Xem thử với dữ liệu mẫu (có thể sửa/lưu trữ sau)</span></div></div>} />
      : <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{classes.map((cls) => <Link key={cls.id} href={`/so-chu-nhiem/${cls.id}/tong-quan`} className="group"><Card className="h-full transition group-hover:border-brand-300 group-hover:shadow-md"><div className="flex items-start justify-between"><span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><GraduationCap className="h-5 w-5" aria-hidden="true" /></span>{cls.status === "archived" ? <Chip tone="neutral">Đã lưu trữ</Chip> : <Chip tone="success">Đang hoạt động</Chip>}</div><p className="mt-3 text-lg font-semibold text-ink-900">Lớp {cls.name}</p><p className="text-sm text-ink-500">Năm học {cls.school_year}</p><p className="mt-2 inline-flex items-center gap-1 text-sm text-ink-600"><Users className="h-4 w-4" aria-hidden="true" /> {cls.student_count} học sinh{cls.room ? ` · Phòng ${cls.room}` : ""}</p></Card></Link>)}</div>}
  </div>;
}
