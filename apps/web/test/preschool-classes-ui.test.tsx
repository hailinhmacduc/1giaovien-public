// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreschoolClasses } from "../components/preschool/preschool-classes.js";
import { PreschoolClassDetail } from "../components/preschool/preschool-class-detail.js";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount(children: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>);
}

describe("preschool class workspace", () => {
  it("shows class cards and creates a class from the visible form", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/preschool/classes" && !init?.method) {
        return Promise.resolve(new Response(JSON.stringify({ items: [{ id: "class-1", name: "Lớp Lá", ageGroup: "4-5", schoolYear: "2026-2027", room: "A1", status: "active", childCount: 2 }] }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ id: "class-2" }), { status: 201 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount(<PreschoolClasses teacherName="Cô An" ages={["4-5"]} />);

    expect(await screen.findByRole("link", { name: /Lớp Lá/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tạo lớp mới" }));
    fireEvent.change(screen.getByLabelText("Tên lớp"), { target: { value: "Lớp Chồi" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu lớp" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/preschool/classes", expect.objectContaining({ method: "POST" })));
  });

  it("renders a child roster with attendance controls and saves the day", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/children")) return Promise.resolve(new Response(JSON.stringify({ items: [{ id: "child-1", classId: "class-1", fullName: "Bé An", birthDate: "2022-03-01", gender: "female", guardianName: "Mẹ An", guardianPhone: "0901", allergyNotes: "Không dị ứng đã biết", status: "active" }] }), { status: 200 }));
      if (url.includes("/attendance")) return Promise.resolve(new Response(JSON.stringify({ date: "2026-09-13", records: [] }), { status: 200 }));
      if (init?.method === "POST") return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ id: "class-1", name: "Lớp Lá", ageGroup: "4-5", schoolYear: "2026-2027", room: "A1", status: "active", childCount: 1, notes: null }), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount(<PreschoolClassDetail classId="class-1" teacherName="Cô An" />);

    expect((await screen.findAllByText("Bé An")).length).toBeGreaterThan(0);
    expect(screen.getByText("Chưa điểm danh")).toBeTruthy();
    expect(screen.queryByText(/Lưu ý sức khỏe: Không dị ứng/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sửa hồ sơ Bé An" }));
    expect(screen.getByRole("dialog", { name: "Sửa hồ sơ trẻ" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    fireEvent.click(screen.getByRole("button", { name: "Đi muộn" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu điểm danh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("/attendance"), expect.objectContaining({ method: "POST" })));
  });

  it("uses the Vietnam calendar day and treats a late child as present", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-13T17:30:00.000Z"));
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/children")) return Promise.resolve(new Response(JSON.stringify({ items: [
        { id: "child-1", classId: "class-1", fullName: "Bé An", status: "active" },
        { id: "child-2", classId: "class-1", fullName: "Bé Bình", status: "active" },
      ] }), { status: 200 }));
      if (url.includes("/attendance")) return Promise.resolve(new Response(JSON.stringify({ date: "2026-09-14", records: [
        { childId: "child-1", status: "late", note: "Đến sau giờ đón trẻ" },
        { childId: "child-2", status: "excused_absent", note: null },
      ] }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ id: "class-1", name: "Lớp Lá", ageGroup: "4-5", schoolYear: "2026-2027", room: "A1", status: "active", childCount: 2, notes: null }), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      mount(<PreschoolClassDetail classId="class-1" teacherName="Cô An" />);

      expect(await screen.findByText("14/09/2026")).toBeTruthy();
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("date=2026-09-14"))).toBe(true);
      expect(screen.getByText("1/2")).toBeTruthy();
      expect(screen.getByText("Vắng hôm nay")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("filters the child cards to health and observation notes needing attention", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/children")) return Promise.resolve(new Response(JSON.stringify({ items: [
        { id: "child-1", classId: "class-1", fullName: "Bé An", birthDate: "2022-03-01", guardianName: "Mẹ An", allergyNotes: "Không dị ứng đã biết", observationNotes: "Hào hứng tham gia.", status: "active" },
        { id: "child-2", classId: "class-1", fullName: "Bé Bình", birthDate: "2022-05-02", guardianName: "Bố Bình", allergyNotes: "Không dị ứng", observationNotes: "Hỗ trợ thêm khi chuyển hoạt động.", status: "active" },
        { id: "child-3", classId: "class-1", fullName: "Bé Chi", birthDate: "2022-07-03", guardianName: "Mẹ Chi", status: "archived" },
      ] }), { status: 200 }));
      if (url.includes("/attendance")) return Promise.resolve(new Response(JSON.stringify({ date: "2026-09-14", records: [] }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ id: "class-1", name: "Lớp Lá", ageGroup: "4-5", schoolYear: "2026-2027", room: "A1", status: "active", childCount: 2, notes: null }), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    mount(<PreschoolClassDetail classId="class-1" teacherName="Cô An" />);

    expect(await screen.findByRole("button", { name: "Cần lưu ý (1)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cần lưu ý (1)" }));
    expect(screen.getByRole("article", { name: "Hồ sơ Bé Bình" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Hồ sơ Bé An" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Đã lưu trữ (1)" }));
    expect(screen.getByRole("article", { name: "Hồ sơ Bé Chi" })).toBeTruthy();
  });
});
