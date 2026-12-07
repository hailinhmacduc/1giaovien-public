// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentsTable } from "../components/homeroom/students-table.js";
import { StudentFormModal } from "../components/homeroom/student-form-modal.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeEach(() => {
  // Existing homeroom components use the classic JSX runtime in Vitest.
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("homeroom student intake", () => {
  it("opens the dialog when client navigation changes initialAddOpen to true", () => {
    // This catches useState-only initialization, where Next client navigation
    // changes the query-derived prop but leaves the intake dialog closed.
    const props = {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "11111111-1111-4111-8111-111111111111", name: "Tổ 1" }],
      students: [],
    };
    const view = render(React.createElement(StudentsTable, props));
    expect(screen.queryByRole("dialog", { name: "Thêm học sinh" })).toBeNull();

    view.rerender(React.createElement(StudentsTable, { ...props, initialAddOpen: true }));
    expect(screen.getByRole("dialog", { name: "Thêm học sinh" })).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Đóng" })[0]!);
    expect(screen.queryByRole("dialog", { name: "Thêm học sinh" })).toBeNull();
    view.rerender(React.createElement(StudentsTable, { ...props, initialAddOpen: true }));
    expect(screen.queryByRole("dialog", { name: "Thêm học sinh" })).toBeNull();
  });

  it("keeps an actionable empty roster inside the client table", () => {
    // This catches a regression where an empty server-only state leaves the
    // query-driven dialog unavailable, even though the local add control works.
    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "11111111-1111-4111-8111-111111111111", name: "Tổ 1" }],
      students: [],
    }));

    expect(screen.getByText("Lớp chưa có học sinh")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Thêm" }));
    expect(screen.getByRole("dialog", { name: "Thêm học sinh" })).toBeTruthy();
  });

  it("opens the complete add dialog from the query-driven initial state", () => {
    // This catches a regression where ?add=1 reaches the roster but does not
    // open the same detailed, usable intake surface as the local add action.
    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "11111111-1111-4111-8111-111111111111", name: "Tổ 1" }],
      students: [],
      initialAddOpen: true,
    } as never));

    expect(screen.getByRole("dialog", { name: "Thêm học sinh" })).toBeTruthy();
    expect(screen.getByLabelText("Họ và tên")).toBeTruthy();
    expect(screen.getByLabelText("Mã học sinh")).toBeTruthy();
    expect(screen.getByLabelText("Giới tính")).toBeTruthy();
    expect(screen.getByLabelText("Ngày sinh")).toBeTruthy();
    expect((screen.getByLabelText("Lớp") as HTMLInputElement).value).toBe("6A1");
    expect(screen.getByLabelText("Tổ")).toBeTruthy();
    expect(screen.getByLabelText("Biệt danh / tên gọi")).toBeTruthy();
    expect(screen.getByLabelText("Đặc điểm nhận dạng")).toBeTruthy();
    expect(screen.getByLabelText("Địa chỉ liên hệ")).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByLabelText("Số điện thoại")).toBeTruthy();
    expect(screen.getByLabelText("Ảnh học sinh")).toBeTruthy();
  });

  it("renders the intake dialog above animated page content with a blurred backdrop", () => {
    // This catches the transformed `.page-transition` ancestor making a
    // `fixed` dialog position itself within the long roster instead of the viewport.
    const pageTransition = document.createElement("div");
    pageTransition.className = "page-transition";
    document.body.append(pageTransition);

    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "create",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }), { container: pageTransition });

    const dialog = screen.getByRole("dialog", { name: "Thêm học sinh" });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.querySelector(":scope > button[aria-label='Đóng']")?.className).toContain("backdrop-blur-sm");

    pageTransition.remove();
  });

  it("renders the student drawer in a centered viewport layer above animated page content", async () => {
    // A fixed drawer nested under the animated page-transition wrapper is
    // positioned against the long roster instead of the viewport. Keep this
    // regression focused on the portal and bounded internal scroll contract.
    const pageTransition = document.createElement("div");
    pageTransition.className = "page-transition";
    document.body.append(pageTransition);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(null), { status: 404 })));

    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      students: [{
        id: "student-1",
        full_name: "Nguyễn Minh An",
        student_code: "HS-001",
        gender: "male",
        status: "active",
        group_name: "Tổ 1",
        role_label: null,
        attendance_rate: 1,
        grade_average: 8,
        risk_level: "low",
      }],
    } as never), { container: pageTransition });

    fireEvent.click(screen.getByRole("button", { name: /Nguyễn Minh An/ }));
    const drawer = await screen.findByRole("dialog", { name: "Hồ sơ Nguyễn Minh An" });
    expect(drawer.parentElement).toBe(document.body);
    expect(drawer.className).toContain("items-center");
    expect(drawer.querySelector("aside")?.className).toContain("student-drawer-panel");
    expect(drawer.querySelector("button[aria-label='Đóng']")?.className).toContain("student-drawer-backdrop");
    const panel = drawer.querySelector("aside");
    expect(panel?.className).toContain("max-h-[calc(100dvh-2rem)]");
    expect(panel?.className).toContain("overflow-hidden");
    expect(drawer.querySelector("[data-testid='student-drawer-scroll']")?.className).toContain("overflow-y-auto");

    pageTransition.remove();
  });

  it("keeps the gender select enabled with selectable option values", () => {
    // The browser intake regression must interact with the actual native
    // combobox, rather than relying on a label locator that can fail to
    // resolve a nested select in the dialog.
    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      students: [],
      initialAddOpen: true,
    } as never));

    const gender = screen.getByRole("combobox", { name: "Giới tính" }) as HTMLSelectElement;
    expect(gender.disabled).toBe(false);
    expect(Array.from(gender.options, (option) => option.value)).toEqual(["", "male", "female", "other"]);

    fireEvent.change(gender, { target: { value: "female" } });
    expect(gender.value).toBe("female");
  });

  it("exposes the group select as an accessible native combobox", () => {
    // The implicit label is valid for the native control; keep a rendered
    // regression so the E2E can target the combobox role directly.
    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "11111111-1111-4111-8111-111111111111", name: "Tổ 1" }],
      students: [],
      initialAddOpen: true,
    } as never));

    const group = screen.getByRole("combobox", { name: "Tổ" }) as HTMLSelectElement;
    expect(group.disabled).toBe(false);
    expect(Array.from(group.options, (option) => option.text)).toEqual(["—", "Tổ 1"]);

    fireEvent.change(group, { target: { value: "11111111-1111-4111-8111-111111111111" } });
    expect(group.value).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("adds guardians and posts normalized JSON before optional photo FormData", async () => {
    // This catches a regression where repeated guardians or a photo either get
    // discarded, or the photo request runs before the student id exists.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "student-1" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ photo_url: "https://example.test/student.png" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ id: "student-1", full_name: "Nguyễn Minh An", student_code: "HS-001", gender: null, status: "active", group_name: "Tổ 1", role_label: null, role_code: null, attendance_rate: null, grade_average: null, risk_level: null }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(StudentsTable, {
      classId: "class-1",
      className: "6A1",
      groups: [{ id: "11111111-1111-4111-8111-111111111111", name: "Tổ 1" }],
      students: [],
      initialAddOpen: true,
    } as never));

    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.change(screen.getByLabelText("Mã học sinh"), { target: { value: "HS-001" } });
    fireEvent.change(screen.getByLabelText("Tổ"), { target: { value: "11111111-1111-4111-8111-111111111111" } });
    fireEvent.change(screen.getByLabelText("Biệt danh / tên gọi"), { target: { value: "An" } });
    fireEvent.change(screen.getByLabelText("Đặc điểm nhận dạng"), { target: { value: "Đeo kính" } });
    fireEvent.change(screen.getByLabelText("Địa chỉ liên hệ"), { target: { value: "Hà Nội" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "an@example.test" } });
    fireEvent.change(screen.getByLabelText("Số điện thoại"), { target: { value: "0900000000" } });
    fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Nguyễn Văn B" } });
    fireEvent.click(screen.getByRole("button", { name: "Thêm phụ huynh" }));
    expect(screen.getAllByLabelText("Họ tên phụ huynh")).toHaveLength(2);
    fireEvent.change(screen.getAllByLabelText("Họ tên phụ huynh")[1]!, { target: { value: "Trần Thị C" } });
    fireEvent.change(screen.getAllByLabelText("Quan hệ")[0]!, { target: { value: "Cha" } });
    fireEvent.change(screen.getAllByLabelText("Quan hệ")[1]!, { target: { value: "Mẹ" } });
    const primaryInputs = screen.getAllByLabelText("Liên hệ chính") as HTMLInputElement[];
    expect(primaryInputs[0]!.checked).toBe(true);
    fireEvent.click(primaryInputs[1]!);
    fireEvent.change(screen.getByLabelText("Ảnh học sinh"), {
      target: { files: [new File(["fixture"], "student.png", { type: "image/png" })] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetchMock.mock.calls[0]!).toEqual([
      "/api/homeroom/students/class-1",
      expect.objectContaining({ method: "POST", headers: { "Content-Type": "application/json" } }),
    ]);
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({
      full_name: "Nguyễn Minh An",
      student_code: "HS-001",
      group_id: "11111111-1111-4111-8111-111111111111",
      nickname: "An",
      identifying_features: "Đeo kính",
      contact_address: "Hà Nội",
      guardians: [
        { full_name: "Nguyễn Văn B", relationship: "Cha", is_primary: false },
        { full_name: "Trần Thị C", relationship: "Mẹ", is_primary: true },
      ],
    });
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/homeroom/students/class-1/student-1/photo");
    expect(fetchMock.mock.calls[1]![1]).toEqual(expect.objectContaining({ method: "POST" }));
    expect((fetchMock.mock.calls[1]![1] as RequestInit).body).toBeInstanceOf(FormData);
  });

  it("removes an accidentally added blank guardian before saving", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "student-1" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "create",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Nguyễn Văn B" } });
    fireEvent.click(screen.getByRole("button", { name: "Thêm phụ huynh" }));
    expect(screen.getAllByLabelText("Họ tên phụ huynh")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Xóa phụ huynh 2" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Xóa phụ huynh 2" }));
    expect(screen.getAllByLabelText("Họ tên phụ huynh")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Xóa phụ huynh/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(payload.guardians).toEqual([
      expect.objectContaining({ full_name: "Nguyễn Văn B", is_primary: true }),
    ]);
  });

  it("saves a student with no parent instead of silently refusing on the blank guardian block", async () => {
    // The blank guardian block used to carry an HTML `required`, so a student
    // without a known parent could not be saved and the browser gave no clue why.
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "student-1" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "create",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    expect((screen.getByLabelText("Họ tên phụ huynh") as HTMLInputElement).required).toBe(false);
    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
    expect(payload.guardians).toEqual([]);
  });

  it("names the missing field when a guardian is only partly filled", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "create",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.change(screen.getByLabelText("Số điện thoại phụ huynh"), { target: { value: "0900000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Mỗi phụ huynh cần có họ tên");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's reason when a removed guardian cannot be deleted", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: "invalid_input",
      issues: [{ field: "guardians", message: "Phụ huynh đã có đơn xin nghỉ hoặc tin nhắn trong sổ nên không xoá được" }],
    }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "edit",
      initialProfile: {
        id: "student-1",
        fullName: "Nguyễn Minh An",
        guardians: [{ id: "g-1", fullName: "Nguyễn Văn B", relationship: "Cha", phone: "", email: "", address: "", preferredChannel: "", isPrimary: true }],
      },
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Phụ huynh đã có đơn xin nghỉ hoặc tin nhắn trong sổ nên không xoá được");
  });

  it("uses PATCH for an existing student profile", async () => {
    // This catches edit requests replacing a profile with PUT instead of using
    // the existing partial-update route contract.
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "edit",
      initialProfile: {
        id: "student-1",
        fullName: "Nguyễn Minh An",
        guardians: [{ fullName: "Nguyễn Văn B", relationship: "Cha", phone: "", email: "", address: "", preferredChannel: "", isPrimary: true }],
      },
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]).toEqual([
      "/api/homeroom/students/class-1/student-1",
      expect.objectContaining({ method: "PATCH" }),
    ]);
  });

  it("retries only the photo upload after creation has already succeeded", async () => {
    // This catches duplicate student creation when the first photo upload fails.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "student-1" }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_image" }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ photo_url: "https://example.test/student.png" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(React.createElement(StudentFormModal, {
      classId: "class-1",
      className: "6A1",
      groups: [],
      mode: "create",
      onClose: vi.fn(),
      onSaved: vi.fn(),
    }));

    fireEvent.change(screen.getByLabelText("Họ và tên"), { target: { value: "Nguyễn Minh An" } });
    fireEvent.change(screen.getByLabelText("Họ tên phụ huynh"), { target: { value: "Nguyễn Văn B" } });
    fireEvent.change(screen.getByLabelText("Ảnh học sinh"), {
      target: { files: [new File(["fixture"], "student.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("alert").textContent).toContain("Đã lưu hồ sơ");

    fireEvent.click(screen.getByRole("button", { name: "Lưu học sinh" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/homeroom/students/class-1",
      "/api/homeroom/students/class-1/student-1/photo",
      "/api/homeroom/students/class-1/student-1/photo",
    ]);
  });
});
