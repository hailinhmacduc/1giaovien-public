// @vitest-environment jsdom
import React from "react";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TeacherTodo } from "@soanday/domain";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a>,
}));

// Component cũ này dựa vào JSX runtime tự động của Next (không import React), còn vitest
// dùng runtime cổ điển — thay bằng bản giả để test tập trung vào phần giữa mới.
vi.mock("../components/dashboard/recent-lessons.js", () => ({ RecentLessons: () => <section aria-label="Giáo án gần đây" /> }));

import { TodoUiProvider, TodoRow } from "../components/todos/todo-ui.js";
import { QuickAdd } from "../components/todos/quick-add.js";
import { TodoScreen } from "../components/todos/todo-screen.js";
import { TodayCenter } from "../components/dashboard/today/today-center.js";
import type { DashboardSession, DashboardTodayData } from "../lib/dashboard/today-model.js";

const TODAY = "2026-09-15";

function todo(overrides: Partial<TeacherTodo> = {}): TeacherTodo {
  return {
    id: "t1", title: "In phiếu học tập", notes: null, status: "todo", priority: "high", category: "teaching",
    dueDate: TODAY, dueTime: "08:45", classLabel: "6A1", timetableEntryId: null, occursOn: null, subtasks: [],
    completedAt: null, createdAt: "2026-09-14T00:00:00Z", updatedAt: "2026-09-14T00:00:00Z", ...overrides,
  };
}

function session(overrides: Partial<DashboardSession> = {}): DashboardSession {
  return {
    key: "e1|2026-09-15", entryId: "e1", occursOn: TODAY, date: TODAY, startTime: "08:50", endTime: "09:35", periodId: "p3",
    periodLabel: "Tiết 3", sessionLabel: "Sáng", periodSpan: 1, kind: "lesson", title: "Toán", subjectLabel: "Toán",
    classLabel: "6A1", room: "A101", note: null, moved: false, ...overrides,
  };
}

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let responder: (call: Call) => unknown = () => ({});

beforeEach(() => {
  calls = [];
  responder = (call) => (call.method === "PATCH" ? { todo: todo({ status: (call.body as { status?: TeacherTodo["status"] }).status ?? "todo" }) } : {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return new Response(JSON.stringify(responder(call)), { status: call.method === "POST" ? 201 : 200 });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function withClient(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

describe("dòng việc", () => {
  it("tick xong gửi PATCH và cho hoàn tác về đúng trạng thái cũ", async () => {
    const item = todo({ status: "doing" });
    render(withClient(
      <TodoUiProvider today={TODAY} todos={[item]} entries={{}} sessions={[]}>
        <TodoRow todo={item} />
      </TodoUiProvider>,
    ));

    fireEvent.click(screen.getByRole("checkbox", { name: /Đánh dấu xong: In phiếu học tập/ }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "done" }));

    fireEvent.click(await screen.findByRole("button", { name: "Hoàn tác" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH").at(-1)?.body).toEqual({ status: "doing" }));
  });

  it("hiện chip hạn và chip buổi dạy đã gắn", () => {
    const item = todo({ timetableEntryId: "e1", occursOn: TODAY });
    render(withClient(
      <TodoUiProvider today={TODAY} todos={[item]} sessions={[]}
        entries={{ e1: { entryId: "e1", title: "Toán", classLabel: "6A1", kind: "lesson", room: "A101", startTime: "08:50", periodLabel: "Tiết 3" } }}>
        <TodoRow todo={item} />
      </TodoUiProvider>,
    ));
    expect(screen.getByText("Hôm nay 08:45")).toBeTruthy();
    expect(screen.getByText("Toán · 6A1 · T3 08:50")).toBeTruthy();
  });
});

describe("ô thêm việc nhanh", () => {
  it("gõ @ để chọn buổi dạy rồi Enter tạo việc gắn đúng buổi đó", async () => {
    responder = (call) => (call.method === "POST" ? { todo: todo({ id: "new" }) } : { todos: [] });
    render(withClient(
      <TodoUiProvider today={TODAY} todos={[]} entries={{}} sessions={[session(), session({ key: "e2|2026-09-16", entryId: "e2", occursOn: "2026-09-16", date: "2026-09-16", classLabel: "6A2" })]}>
        <QuickAdd inputId="qa" defaultDueDate={TODAY} />
      </TodoUiProvider>,
    ));

    const input = screen.getByLabelText("Tên việc mới");
    fireEvent.change(input, { target: { value: "Mang thước @6a2" } });
    const listbox = screen.getByRole("listbox", { name: "Gắn vào tiết dạy sắp tới" });
    expect(within(listbox).queryByText("Toán · 6A1")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect((input as HTMLInputElement).value).toBe("Mang thước");

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      title: "Mang thước", timetableEntryId: "e2", occursOn: "2026-09-16", dueDate: "2026-09-16", dueTime: "08:50",
      classLabel: "6A2", category: "teaching",
    }));
  });

  it("không có @ thì tạo việc hạn hôm nay", async () => {
    responder = (call) => (call.method === "POST" ? { todo: todo({ id: "new" }) } : { todos: [] });
    render(withClient(
      <TodoUiProvider today={TODAY} todos={[]} entries={{}} sessions={[session()]}>
        <QuickAdd inputId="qa" defaultDueDate={TODAY} />
      </TodoUiProvider>,
    ));
    const input = screen.getByLabelText("Tên việc mới");
    fireEvent.change(input, { target: { value: "Họp tổ chuyên môn" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ title: "Họp tổ chuyên môn", dueDate: TODAY }));
  });
});

describe("trang Việc cần làm", () => {
  const initial = {
    today: TODAY,
    todos: [
      todo({ id: "a", title: "Nộp kế hoạch tuần", dueDate: "2026-09-14", dueTime: null }),
      todo({ id: "b", title: "Chấm bài 6A2", status: "doing" }),
      todo({ id: "c", title: "Điểm danh", status: "done", completedAt: "2026-09-15T01:00:00Z" }),
    ],
    entries: {},
  };
  const week = { today: TODAY, weekStart: "2026-09-14", hasTimetable: true, sessions: [session()],
    periods: [{ id: "p3", position: 3, session: "morning" as const, label: "Tiết 3", startTime: "08:50", endTime: "09:35" }] };

  it("nhóm theo hạn, gập sẵn nhóm Đã xong, và đổi được sang bảng kéo thả / lưới TKB", () => {
    responder = () => initial;
    render(withClient(<TodoScreen initial={initial} upcomingSessions={[]} classOptions={["6A1"]} initialWeek={week} />));

    expect(screen.getByRole("button", { name: /Quá hạn 1/ })).toBeTruthy();
    expect(screen.getByText("Nộp kế hoạch tuần")).toBeTruthy();
    expect(screen.queryByText("Điểm danh")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Đã xong 1/ }));
    expect(screen.getByText("Điểm danh")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Bảng" }));
    expect(screen.getByRole("region", { name: "Đang làm" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Đang làm" })).getByText("Chấm bài 6A2")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Theo thời khoá biểu" }));
    expect(screen.getByRole("button", { name: /Toán lớp 6A1, 0 việc/ })).toBeTruthy();
  });

  it("mở bảng chi tiết khi bấm tên việc và lưu đổi ưu tiên", async () => {
    responder = (call) => (call.method === "PATCH" ? { todo: todo({ id: "a", priority: "low" }) } : initial);
    render(withClient(<TodoScreen initial={initial} upcomingSessions={[]} classOptions={[]} initialWeek={week} />));
    fireEvent.click(screen.getByRole("button", { name: "Nộp kế hoạch tuần" }));
    const dialog = screen.getByRole("dialog", { name: /Chi tiết việc/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Thấp" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")).toMatchObject({ url: "/api/todos/a", body: { priority: "low" } }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("dashboard mới", () => {
  function dashboard(overrides: Partial<DashboardTodayData> = {}): DashboardTodayData {
    return {
      today: TODAY, now: "08:38", weekStart: "2026-09-14", weekNumber: 38, hasTimetable: true, timetableError: false,
      todaySessions: [session({ key: "e0|2026-09-15", entryId: "e0", startTime: "07:00", endTime: "07:45", classLabel: "6A2" }), session()],
      tomorrowSessions: [], upcomingSessions: [session()],
      week: { days: [], totalPeriods: 18, cancelled: [] },
      teachingClasses: [{ label: "6A1", subjects: ["Toán"], periodsPerWeek: 5 }],
      todosError: false,
      todos: [todo({ id: "linked", title: "In phiếu", timetableEntryId: "e1", occursOn: TODAY })],
      topTodoIds: ["linked"],
      todoCounts: { overdue: 0, today: 1, upcoming: 2, nodate: 0, doneToday: 1, open: 3 },
      entries: {},
      homeroomError: false, homeroomClasses: [], homeroom: null,
      ...overrides,
    };
  }

  it("hiện tiết tiếp theo, việc của tiết đó và lời mời tạo lớp chủ nhiệm", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-15T01:38:00Z"));
    responder = () => dashboard();
    render(withClient(<TodayCenter greetingName="Khánh" gender="male" recentLessons={[]} recentLessonsError={false} />));

    const hero = await screen.findByRole("region", { name: "Hôm nay" });
    expect(within(hero).getByText("Chào Thầy Khánh!")).toBeTruthy();
    const next = within(hero).getByRole("article", { name: "Tiết tiếp theo" });
    expect(within(next).getByText("08:50 – 09:35")).toBeTruthy();
    expect(within(next).getByText("còn 12 phút")).toBeTruthy();
    expect(within(next).getByText("In phiếu")).toBeTruthy();

    const schedule = screen.getByRole("region", { name: "Lịch dạy" });
    expect(within(schedule).getByText("Đã dạy")).toBeTruthy();
    expect(within(schedule).getByText("Tiếp theo")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Lớp chủ nhiệm" }).textContent).toContain("Tạo lớp trong Sổ chủ nhiệm");
    vi.useRealTimers();
  });

  it("mời tạo thời khoá biểu khi giáo viên chưa có lịch", async () => {
    responder = () => dashboard({ hasTimetable: false, todaySessions: [], upcomingSessions: [], topTodoIds: [], todos: [] });
    render(withClient(<TodayCenter greetingName="Lan" gender="female" recentLessons={[]} recentLessonsError={false} />));
    const schedule = await screen.findByRole("region", { name: "Lịch dạy" });
    expect(within(schedule).getByRole("link", { name: /Tạo thời khoá biểu/ }).getAttribute("href")).toBe("/thoi-khoa-bieu");
  });
});

describe("màu Tailwind", () => {
  it("chỉ dùng nấc màu token Tailwind thực sự sinh ra CSS", () => {
    // brand/ink/canvas/gold/jade/cream là màu var(): thêm alpha (bg-brand-50/40) hoặc
    // nấc ngoài thang (bg-jade-50) KHÔNG sinh CSS nào mà build vẫn xanh.
    const shades: Record<string, number[]> = {
      brand: [50, 100, 200, 300, 400, 500, 600, 700, 800, 900],
      ink: [50, 100, 300, 500, 700, 900],
      canvas: [50, 100, 200, 300],
      gold: [100, 200, 300, 400, 500, 600, 700, 800, 900],
      jade: [600, 700, 800],
      cream: [50, 100, 200],
    };
    const utility = /(?<![\w-])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|accent|placeholder|decoration|shadow)-(brand|ink|canvas|gold|jade|cream)-(\d+)(\/\d+)?(?![\w-])/gu;

    let root = process.cwd();
    for (let depth = 0; depth < 6 && !existsSync(join(root, "components/todos")); depth += 1) {
      root = existsSync(join(root, "apps/web/components/todos")) ? join(root, "apps/web") : resolve(root, "..");
    }
    const targets = [join(root, "components/todos"), join(root, "components/dashboard/today"), join(root, "lib/todos/model.ts")];
    const files = targets.flatMap((target) => statSync(target).isDirectory()
      ? readdirSync(target).filter((file) => /\.tsx?$/.test(file)).map((file) => join(target, file))
      : [target]);
    expect(files.length).toBeGreaterThan(10);

    const offenders: string[] = [];
    for (const file of files) {
      for (const match of readFileSync(file, "utf8").matchAll(utility)) {
        if (match[3] || !shades[match[1]!]!.includes(Number(match[2]))) offenders.push(`${file}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
