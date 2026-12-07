"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "../ui/card.js";
import { Button } from "../ui/button.js";
import { Download } from "../ui/icons.js";
import { fundViewToCsv, type FundView } from "../../lib/homeroom/fund.js";

const money = new Intl.NumberFormat("vi-VN");

/**
 * Thu quỹ lớp: ma trận học sinh × khoản thu.
 *
 * Ô nhập là số tiền **đã nộp** cho khoản đó, ghi lại là thay thế chứ không cộng
 * dồn — GVCN sửa nhầm một lần rồi gõ lại thì con số phải đúng, không nhân đôi.
 */
export function FundBoard({ classId, initial }: { classId: string; initial: FundView }) {
  const router = useRouter();
  const [view, setView] = useState<FundView>(initial);
  // Thêm/xoá khoản thu xong gọi router.refresh(): server render lại và `initial`
  // đổi, nhưng useState chỉ nhận giá trị khởi tạo lần đầu — không đồng bộ lại
  // thì khoản thu vừa thêm không hiện ra.
  useEffect(() => { setView(initial); }, [initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itemDraft, setItemDraft] = useState({ name: "", amount: "", due_date: "" });

  async function addItem() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/homeroom/fund/${classId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "item", name: itemDraft.name, amount: Number(itemDraft.amount || 0), due_date: itemDraft.due_date || null }),
      });
      if (!response.ok) throw new Error("failed");
      setItemDraft({ name: "", amount: "", due_date: "" });
      router.refresh();
    } catch {
      setError("Không thêm được khoản thu. Kiểm tra lại tên và số tiền.");
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(itemId: string) {
    setBusy(true);
    try {
      await fetch(`/api/homeroom/fund/${classId}?id=${itemId}`, { method: "DELETE" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function pay(itemId: string, studentId: string, raw: string) {
    const amount = Number(raw || 0);
    if (!Number.isFinite(amount) || amount < 0) return;
    // Chỉ ghi khi số tiền thực sự đổi. GVCN hay Tab dọc cột để đi giữa các em;
    // nếu ô nào rời khỏi cũng ghi thì cả lớp bị tạo dòng "đã nộp 0đ" kèm ngày
    // nộp và người ghi — sổ quỹ đầy giao dịch giả dù tổng tiền vẫn đúng.
    const current = view.rows.find((row) => row.student_id === studentId)?.paid[itemId] ?? 0;
    if (current === amount) return;
    const previous = view;
    setView((current) => recompute({
      ...current,
      rows: current.rows.map((row) => (row.student_id === studentId ? { ...row, paid: { ...row.paid, [itemId]: amount } } : row)),
    }));
    try {
      const response = await fetch(`/api/homeroom/fund/${classId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "pay", item_id: itemId, student_id: studentId, paid_amount: amount }),
      });
      if (!response.ok) throw new Error("failed");
    } catch {
      setView(previous);
      setError("Không lưu được khoản nộp. Vui lòng thử lại.");
    }
  }

  function exportCsv() {
    const url = URL.createObjectURL(new Blob([fundViewToCsv(view)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `thu-quy_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const inputClass = "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm";
  const unpaidCount = view.rows.filter((row) => row.outstanding > 0).length;

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-ink-900">Thêm khoản thu</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Tên khoản thu</span>
            <input value={itemDraft.name} onChange={(e) => setItemDraft({ ...itemDraft, name: e.target.value })} placeholder="Quỹ lớp học kỳ 1" className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Số tiền (đ)</span>
            <input type="number" min={0} value={itemDraft.amount} onChange={(e) => setItemDraft({ ...itemDraft, amount: e.target.value })} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-ink-700">Hạn nộp</span>
            <input type="date" value={itemDraft.due_date} onChange={(e) => setItemDraft({ ...itemDraft, due_date: e.target.value })} className={inputClass} />
          </label>
          <Button onClick={addItem} disabled={busy || !itemDraft.name.trim()}>Thêm</Button>
          <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" aria-hidden="true" /> Xuất CSV</Button>
        </div>
        {error ? <p role="alert" className="text-sm text-rose-600">{error}</p> : null}
      </Card>

      <Card>
        <div className="flex flex-wrap gap-4 text-sm">
          <span>Dự kiến thu: <strong>{money.format(view.totalExpected)} đ</strong></span>
          <span>Đã thu: <strong className="text-emerald-700">{money.format(view.totalCollected)} đ</strong></span>
          <span>Còn thiếu: <strong className="text-rose-700">{money.format(Math.max(0, view.totalExpected - view.totalCollected))} đ</strong></span>
          <span>Chưa nộp đủ: <strong>{unpaidCount}</strong> học sinh</span>
        </div>
      </Card>

      <div className="overflow-x-auto rounded-lg border border-canvas-300">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-100 text-left text-xs uppercase text-ink-500">
            <tr>
              <th className="px-3 py-2">Học sinh</th>
              {view.items.map((item) => (
                <th key={item.id} className="px-3 py-2">
                  <div>{item.name}</div>
                  <div className="font-normal normal-case text-ink-400">
                    {money.format(item.amount)} đ{item.due_date ? ` · hạn ${item.due_date.split("-").reverse().join("/")}` : ""}
                  </div>
                  <button type="button" onClick={() => removeItem(item.id)} className="mt-1 font-normal normal-case text-rose-600 hover:underline">Xoá</button>
                </th>
              ))}
              <th className="px-3 py-2">Đã nộp</th>
              <th className="px-3 py-2">Còn thiếu</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-canvas-200">
            {view.rows.map((row) => (
              <tr key={row.student_id}>
                <td className="px-3 py-2">
                  <div className="font-medium text-ink-900">{row.full_name}</div>
                  {row.student_code ? <div className="text-xs text-ink-400">{row.student_code}</div> : null}
                </td>
                {view.items.map((item) => (
                  <td key={item.id} className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      aria-label={`${item.name} của ${row.full_name}`}
                      defaultValue={row.paid[item.id] ?? 0}
                      onBlur={(event) => pay(item.id, row.student_id, event.target.value)}
                      className="w-28 rounded-md border border-canvas-300 px-2 py-1 text-sm"
                    />
                  </td>
                ))}
                <td className="px-3 py-2 font-medium">{money.format(row.totalPaid)}</td>
                <td className={`px-3 py-2 font-medium ${row.outstanding > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                  {row.outstanding > 0 ? money.format(row.outstanding) : "Đủ"}
                </td>
              </tr>
            ))}
            {view.rows.length === 0 ? (
              <tr><td colSpan={view.items.length + 3} className="px-3 py-6 text-center text-ink-400">Lớp chưa có học sinh nào.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Tính lại tổng sau khi sửa một ô, để con số ở đầu trang khớp ngay. */
function recompute(view: FundView): FundView {
  const totalDue = view.items.reduce((sum, item) => sum + item.amount, 0);
  const rows = view.rows.map((row) => {
    const totalPaid = view.items.reduce((sum, item) => sum + (row.paid[item.id] ?? 0), 0);
    return { ...row, totalDue, totalPaid, outstanding: Math.max(0, totalDue - totalPaid) };
  });
  return {
    ...view,
    rows,
    totalExpected: totalDue * rows.length,
    totalCollected: rows.reduce((sum, row) => sum + row.totalPaid, 0),
  };
}
