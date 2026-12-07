"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React from "react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AGE_GROUPS, type AgeGroup } from "../../lib/preschool/workspace.js";
import { ArrowRight, GraduationCap, PlusCircle, Users, X } from "../ui/icons.js";

type PreschoolClass = {
  id: string;
  name: string;
  ageGroup: AgeGroup;
  schoolYear: string;
  room: string | null;
  status: "active" | "archived";
  childCount: number;
};

async function readClasses(): Promise<{ items: PreschoolClass[] }> {
  const response = await fetch("/api/preschool/classes", { cache: "no-store" });
  if (!response.ok) throw new Error("Không tải được danh sách lớp.");
  return response.json() as Promise<{ items: PreschoolClass[] }>;
}

function ageLabel(age: AgeGroup) {
  return AGE_GROUPS.find((item) => item.code === age)?.label ?? age;
}

function defaultSchoolYear() {
  const year = new Date().getFullYear();
  return `${year}-${year + 1}`;
}

export function PreschoolClasses({ teacherName, ages }: { teacherName?: string; ages?: AgeGroup[] }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    ageGroup: ages?.[0] ?? "4-5",
    schoolYear: defaultSchoolYear(),
    room: "",
    notes: "",
  });
  const classes = useQuery({ queryKey: ["preschool", "classes"], queryFn: readClasses });
  const items = classes.data?.items ?? [];

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/preschool/classes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!response.ok) throw new Error("Không lưu được lớp. Kiểm tra lại thông tin nhé.");
      const created = (await response.json()) as { id: string };
      await queryClient.invalidateQueries({ queryKey: ["preschool", "classes"] });
      router.push(`/preschool/classes/${created.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được lớp.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ps-workspace ps-class-workspace">
      <div className="ps-page-heading">
        <div>
          <p className="ps-eyebrow">KHÔNG GIAN MẦM NON</p>
          <h1>Lớp của tôi</h1>
          <p className="ps-muted">Quản lý lớp, theo dõi trẻ và ghi lại những điều cô quan sát mỗi ngày.</p>
        </div>
        <button className="ps-primary" type="button" onClick={() => setShowForm(true)}>
          <PlusCircle size={18} /> Tạo lớp mới
        </button>
      </div>

      {showForm ? (
        <form className="ps-panel ps-class-form" onSubmit={submit}>
          <div className="ps-section-heading">
            <div>
              <h2>Tạo lớp Mầm non</h2>
              <p>Thông tin này giúp cô lọc nội dung và theo dõi lớp thuận tiện hơn.</p>
            </div>
            <button className="ps-icon-button" type="button" aria-label="Đóng form tạo lớp" onClick={() => setShowForm(false)}><X size={18} /></button>
          </div>
          <div className="ps-form-grid">
            <label><span>Tên lớp</span><input aria-label="Tên lớp" required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ví dụ: Lớp Lá 1" /></label>
            <label><span>Độ tuổi</span><select value={form.ageGroup} onChange={(event) => setForm({ ...form, ageGroup: event.target.value as AgeGroup })}>{AGE_GROUPS.map((item) => <option value={item.code} key={item.code}>{item.label}</option>)}</select></label>
            <label><span>Năm học</span><input aria-label="Năm học" required value={form.schoolYear} onChange={(event) => setForm({ ...form, schoolYear: event.target.value })} placeholder="2026-2027" /></label>
            <label><span>Phòng/lớp học</span><input value={form.room} onChange={(event) => setForm({ ...form, room: event.target.value })} placeholder="Ví dụ: Phòng A1" /></label>
            <label className="ps-form-full"><span>Ghi chú chung</span><textarea rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} placeholder="Nề nếp, lưu ý an toàn hoặc điều cô muốn nhớ…" /></label>
          </div>
          {error ? <p className="ps-error" role="alert">{error}</p> : null}
          <div className="ps-form-actions"><button className="ps-secondary" type="button" onClick={() => setShowForm(false)}>Hủy</button><button className="ps-primary" disabled={saving}>{saving ? "Đang lưu…" : "Lưu lớp"}</button></div>
        </form>
      ) : null}

      {classes.isLoading ? <p className="ps-panel ps-empty" role="status">Đang tải danh sách lớp…</p> : null}
      {classes.isError ? <div className="ps-panel ps-empty"><p className="ps-error" role="alert">Không tải được danh sách lớp.</p><button className="ps-secondary" onClick={() => void classes.refetch()}>Thử tải lại</button></div> : null}
      {!classes.isLoading && !classes.isError && items.length === 0 ? (
        <section className="ps-panel ps-empty ps-class-empty">
          <span className="ps-quick-icon mint"><GraduationCap size={30} /></span>
          <h2>Chưa có lớp nào</h2>
          <p>Tạo lớp đầu tiên để thêm danh sách trẻ và bắt đầu điểm danh mỗi ngày.</p>
          <button className="ps-primary" onClick={() => setShowForm(true)}><PlusCircle size={18} /> Tạo lớp mới</button>
        </section>
      ) : null}
      {items.length ? (
        <div className="ps-class-grid">
          {items.map((item) => (
            <Link href={`/preschool/classes/${item.id}`} className={`ps-class-card ${item.status === "archived" ? "archived" : ""}`} key={item.id}>
              <div className="ps-class-card-head"><span className="ps-quick-icon mint"><GraduationCap size={23} /></span><span className="ps-class-status">{item.status === "archived" ? "Đã lưu trữ" : "Đang hoạt động"}</span></div>
              <h2>{item.name}</h2>
              <p>{ageLabel(item.ageGroup)} · {item.schoolYear}</p>
              <div className="ps-class-card-meta"><span><Users size={16} /> {item.childCount} bé</span><span>{item.room || "Chưa có phòng"}</span><ArrowRight size={17} /></div>
            </Link>
          ))}
        </div>
      ) : null}
      <p className="ps-class-footnote">Xin chào {teacherName || "cô giáo"} · Dữ liệu lớp chỉ hiển thị trong không gian của cô.</p>
    </div>
  );
}
