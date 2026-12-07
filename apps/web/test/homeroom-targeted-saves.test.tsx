// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { JournalBoard } from "../components/homeroom/journal-board.js";
import { ParentsPanel } from "../components/homeroom/parents-panel.js";
import { StudentsTable } from "../components/homeroom/students-table.js";
import type { JournalEntry } from "../lib/homeroom/journal.js";

const navigation = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((r) => { resolve = r; });
  return { promise, resolve };
}
beforeEach(() => { vi.stubGlobal("React", React); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const entry: JournalEntry = { id: "j1", entry_date: "2026-09-07", period_no: 1, subject_id: null, subject_name: null, teacher_name: null, lesson_title: "Tên đã lưu", attendance_summary: null, discipline_rating: null, note: null };
const weekSummary = { from: "2026-09-01", to: "2026-09-07", ratedPeriods: 0, ratingCounts: { A: 0, B: 0, C: 0 }, averagePoints: null };
const journalProps = { classId: "c1", subjects: [], weekSummary, day: { class_id: "c1", date: entry.entry_date, entries: [] } };

it("journal shows the canonical saved row immediately and preserves a newer draft through stale route props", async () => {
  const pending = deferred();
  vi.stubGlobal("fetch", vi.fn(() => pending.promise));
  const view = render(<JournalBoard {...journalProps} />);
  fireEvent.change(screen.getByLabelText("Tên bài dạy"), { target: { value: "Bản gửi" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu tiết" }));
  fireEvent.change(screen.getByLabelText("Tên bài dạy"), { target: { value: "Nháp kế tiếp" } });
  await act(async () => pending.resolve(json({ ok: true, entry })));
  expect(screen.getByText("Tên đã lưu")).toBeTruthy();
  expect((screen.getByLabelText("Tên bài dạy") as HTMLInputElement).value).toBe("Nháp kế tiếp");
  view.rerender(<JournalBoard {...journalProps} day={{ ...journalProps.day, entries: [] }} />);
  expect(screen.getByText("Tên đã lưu")).toBeTruthy();
});

it("journal retains the draft and committed row when save fails", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({}, 500)));
  render(<JournalBoard {...journalProps} day={{ ...journalProps.day, entries: [entry] }} />);
  fireEvent.change(screen.getByLabelText("Tên bài dạy"), { target: { value: "Nháp chưa lưu" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu tiết" }));
  await screen.findByRole("alert");
  expect((screen.getByLabelText("Tên bài dạy") as HTMLInputElement).value).toBe("Nháp chưa lưu");
  expect(screen.getByText("Tên đã lưu")).toBeTruthy();
});

it("a late journal save for yesterday does not clear today's draft or inject yesterday's row", async () => {
  const pending = deferred();
  vi.stubGlobal("fetch", vi.fn(() => pending.promise));
  const view = render(<JournalBoard {...journalProps} />);
  fireEvent.click(screen.getByRole("button", { name: "Lưu tiết" }));
  view.rerender(<JournalBoard {...journalProps} day={{ ...journalProps.day, date: "2026-09-08" }} />);
  fireEvent.change(screen.getByLabelText("Tên bài dạy"), { target: { value: "Ngày mới" } });
  await act(async () => pending.resolve(json({ ok: true, entry })));
  expect(screen.queryByText("Tên đã lưu")).toBeNull();
  expect((screen.getByLabelText("Tên bài dạy") as HTMLInputElement).value).toBe("Ngày mới");
});

it("guardians update from the confirmed response before route refresh and retain failed edits", async () => {
  const guardian = { id: "g1", student_id: "s1", student_name: "Em A", full_name: "Mẹ A", relationship: "Mẹ", phone: "0901", email: null, preferred_channel: null, is_primary: true, is_emergency: false, verified_at: null };
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ guardian: { ...guardian, phone: "0902" } })).mockResolvedValueOnce(json({}, 500));
  vi.stubGlobal("fetch", fetchMock);
  const props = { classId: "c1", initialGuardians: [guardian], initialLogs: [], students: [{ id: "s1", full_name: "Em A", gender: null }], attendanceToday: { date: "2026-09-07", byStudent: {} } };
  const view = render(<ParentsPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Sửa" }));
  fireEvent.change(screen.getByPlaceholderText("Số điện thoại"), { target: { value: "0902" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  await screen.findByText("0902");
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<ParentsPanel {...props} initialGuardians={[{ ...guardian }]} />);
  expect(screen.getByText("0902")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sửa" }));
  fireEvent.change(screen.getByPlaceholderText("Số điện thoại"), { target: { value: "0903" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
  await screen.findByRole("alert");
  expect((screen.getByPlaceholderText("Số điện thoại") as HTMLInputElement).value).toBe("0903");
  expect(screen.getByText("0902")).toBeTruthy();
});

it("student creation displays canonical row and retries only the read after a committed create", async () => {
  const saved = { id: "s1", full_name: "Tên đã lưu", student_code: null, gender: null, status: "active", group_name: null, role_label: null, role_code: null, attendance_rate: null, grade_average: null, risk_level: null };
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ id: "s1" }, 201)).mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({ items: [saved] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<StudentsTable classId="c1" className="6A" students={[]} groups={[]} initialAddOpen />);
  fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Tên nhập" } });
  fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Phụ huynh" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: /Lưu học sinh|Tải lại hồ sơ/ }));
  await screen.findByText("Tên đã lưu");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it("a committed create explicitly locks saved profile fields while allowing a read-only retry", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ id: "s1" }, 201)).mockResolvedValueOnce(json({}, 500));
  vi.stubGlobal("fetch", fetchMock);
  render(<StudentsTable classId="c1" className="6A" students={[]} groups={[]} initialAddOpen />);
  fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Tên nhập" } });
  fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Phụ huynh" } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Họ và tên").matches(":disabled")).toBe(true);
  expect(screen.getByLabelText("Họ tên phụ huynh").matches(":disabled")).toBe(true);
  expect(screen.getByText(/Hồ sơ đã được tạo/)).toBeTruthy();
  expect(screen.getByLabelText("Ảnh học sinh").matches(":disabled")).toBe(false);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
});

it("student photo already uploaded is not uploaded again when only the roster read needs retry", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(json({ id: "s1" }, 201)).mockResolvedValueOnce(json({ photo_url: "https://example.test/photo.png" })).mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({ items: [{ id: "s1", full_name: "Đã lưu", student_code: null, gender: null, status: "active", group_name: null, role_label: null, role_code: null, attendance_rate: null, grade_average: null, risk_level: null }] }));
  vi.stubGlobal("fetch", fetchMock);
  render(<StudentsTable classId="c1" className="6A" students={[]} groups={[]} initialAddOpen />);
  fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Tên nhập" } });
  fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Phụ huynh" } });
  fireEvent.change(screen.getByLabelText("Ảnh học sinh"), { target: { files: [new File(["fixture"], "student.png", { type: "image/png" })] } });
  fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
  await screen.findByText("Đã lưu");
  expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photo"))).toHaveLength(1);
});
