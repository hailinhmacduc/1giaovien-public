import type { SupabaseClient } from "@supabase/supabase-js";
import { compareVietnameseStudentName } from "@soanday/domain";
import { HomeroomValidationError } from "./errors.js";

/**
 * Thu quỹ lớp. Bảng đối chiếu là thứ GVCN cần nhất: ai đã nộp, ai còn thiếu bao
 * nhiêu, tổng thu được bao nhiêu — nên service trả sẵn ma trận học sinh × khoản
 * thu thay vì để giao diện tự ghép.
 *
 * PostgREST trả `numeric` dưới dạng chuỗi, nên mọi số tiền đều đi qua `Number()`
 * trước khi cộng; cộng chuỗi sẽ ra nối chuỗi chứ không ra tổng.
 */

export interface FundItem {
  id: string;
  name: string;
  amount: number;
  due_date: string | null;
  note: string | null;
}

export interface FundStudentRow {
  student_id: string;
  full_name: string;
  student_code: string | null;
  /** Số tiền đã nộp theo từng khoản thu. */
  paid: Record<string, number>;
  totalPaid: number;
  totalDue: number;
  /** Còn thiếu; 0 nghĩa là đã nộp đủ (nộp dư không tính thành âm). */
  outstanding: number;
}

export interface FundView {
  class_id: string;
  items: FundItem[];
  rows: FundStudentRow[];
  totalExpected: number;
  totalCollected: number;
}

function toAmount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function getFundView(db: SupabaseClient, classId: string): Promise<FundView> {
  const [{ data: itemRows, error: itemError }, { data: members, error: memberError }] = await Promise.all([
    db.from("homeroom_fund_items").select("id, name, amount, due_date, note").eq("class_id", classId).order("created_at"),
    db.from("homeroom_class_memberships")
      .select("student_id, homeroom_students(id, full_name, student_code)")
      .eq("class_id", classId).eq("status", "active"),
  ]);
  if (itemError) throw itemError;
  if (memberError) throw memberError;

  const items: FundItem[] = (itemRows ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    amount: toAmount(row.amount),
    due_date: (row.due_date as string | null) ?? null,
    note: (row.note as string | null) ?? null,
  }));

  const itemIds = items.map((item) => item.id);
  const { data: payments, error: paymentError } = itemIds.length
    ? await db.from("homeroom_fund_payments").select("item_id, student_id, paid_amount").in("item_id", itemIds)
    : { data: [], error: null };
  if (paymentError) throw paymentError;

  const paidByStudent = new Map<string, Map<string, number>>();
  for (const payment of payments ?? []) {
    const studentId = String(payment.student_id);
    if (!paidByStudent.has(studentId)) paidByStudent.set(studentId, new Map());
    paidByStudent.get(studentId)!.set(String(payment.item_id), toAmount(payment.paid_amount));
  }

  const totalDue = items.reduce((sum, item) => sum + item.amount, 0);
  const rows: FundStudentRow[] = (members ?? [])
    .map((member: Record<string, unknown>) => member.homeroom_students as { id: string; full_name: string; student_code: string | null } | null)
    .filter((student): student is { id: string; full_name: string; student_code: string | null } => Boolean(student))
    .map((student) => {
      const byItem = paidByStudent.get(student.id) ?? new Map<string, number>();
      const paid: Record<string, number> = {};
      let totalPaid = 0;
      for (const item of items) {
        const value = byItem.get(item.id) ?? 0;
        paid[item.id] = value;
        totalPaid += value;
      }
      return {
        student_id: student.id,
        full_name: student.full_name,
        student_code: student.student_code,
        paid,
        totalPaid,
        totalDue,
        outstanding: Math.max(0, totalDue - totalPaid),
      };
    })
    .sort((a, b) => compareVietnameseStudentName(a.full_name, b.full_name, a.student_code, b.student_code));

  return {
    class_id: classId,
    items,
    rows,
    totalExpected: totalDue * rows.length,
    totalCollected: rows.reduce((sum, row) => sum + row.totalPaid, 0),
  };
}

export interface FundItemInput {
  name: string;
  amount: number;
  due_date?: string | null;
  note?: string | null;
}

export async function createFundItem(db: SupabaseClient, classId: string, input: FundItemInput): Promise<string> {
  const issues: Array<{ field: string; message: string }> = [];
  if (!input.name?.trim()) issues.push({ field: "name", message: "Tên khoản thu không được để trống" });
  if (!(Number(input.amount) >= 0)) issues.push({ field: "amount", message: "Số tiền phải là số không âm" });
  if (input.due_date && !/^\d{4}-\d{2}-\d{2}$/.test(input.due_date)) issues.push({ field: "due_date", message: "Hạn nộp không hợp lệ" });
  if (issues.length > 0) throw new HomeroomValidationError(issues);

  const { data: { user } } = await db.auth.getUser();
  const { data, error } = await db.from("homeroom_fund_items").insert({
    class_id: classId,
    name: input.name.trim(),
    amount: Number(input.amount),
    due_date: input.due_date || null,
    note: input.note ?? null,
    created_by: user?.id ?? null,
  }).select("id").single();
  if (error) throw error;
  return String(data.id);
}

export async function deleteFundItem(db: SupabaseClient, itemId: string): Promise<void> {
  const { error } = await db.from("homeroom_fund_items").delete().eq("id", itemId);
  if (error) throw error;
}

/** Ghi số tiền một học sinh đã nộp cho một khoản. Ghi lại là thay thế, không cộng dồn. */
export async function recordFundPayment(
  db: SupabaseClient,
  itemId: string,
  studentId: string,
  paidAmount: number,
  note?: string | null,
): Promise<void> {
  const amount = Number(paidAmount);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new HomeroomValidationError([{ field: "paid_amount", message: "Số tiền nộp phải là số không âm" }]);
  }
  const { data: { user } } = await db.auth.getUser();
  const { error } = await db.from("homeroom_fund_payments").upsert({
    item_id: itemId,
    student_id: studentId,
    paid_amount: amount,
    paid_at: new Date().toISOString().slice(0, 10),
    note: note ?? null,
    recorded_by: user?.id ?? null,
  }, { onConflict: "item_id,student_id" });
  if (error) throw error;
}

/** Bảng đối chiếu dạng CSV (BOM sẵn để Excel tiếng Việt không vỡ font). */
export function fundViewToCsv(view: FundView): string {
  const header = ["TT", "Họ và tên", "Mã HS", ...view.items.map((item) => item.name), "Đã nộp", "Còn thiếu"];
  const lines = [header, ...view.rows.map((row, index) => [
    String(index + 1),
    row.full_name,
    row.student_code ?? "",
    ...view.items.map((item) => String(row.paid[item.id] ?? 0)),
    String(row.totalPaid),
    String(row.outstanding),
  ])];
  return "﻿" + lines.map((line) => line.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\n");
}
