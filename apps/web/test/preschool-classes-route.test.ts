import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const access = vi.hoisted(() => vi.fn());
const service = vi.hoisted(() => ({
  listPreschoolClasses: vi.fn(),
  createPreschoolClass: vi.fn(),
  getPreschoolClass: vi.fn(),
  updatePreschoolClass: vi.fn(),
  archivePreschoolClass: vi.fn(),
  listPreschoolChildren: vi.fn(),
  createPreschoolChild: vi.fn(),
  updatePreschoolChild: vi.fn(),
  getPreschoolAttendance: vi.fn(),
  savePreschoolAttendance: vi.fn(),
}));
vi.mock("../lib/preschool/api.js", async (original) => ({
  ...(await original<typeof import("../lib/preschool/api.js")>()),
  preschoolAccess: access,
}));
vi.mock("../lib/preschool/classes.js", () => ({
  ...service,
  PreschoolClassValidationError: class extends Error {},
  PreschoolClassNotFoundError: class extends Error {},
}));

import { GET as listClasses, POST as createClass } from "../app/api/preschool/classes/route.js";
import { GET as getClass, PATCH as patchClass, DELETE as archiveClass } from "../app/api/preschool/classes/[classId]/route.js";
import { GET as listChildren, POST as createChild, PATCH as patchChild } from "../app/api/preschool/classes/[classId]/children/route.js";
import { GET as getAttendance, POST as saveAttendance } from "../app/api/preschool/classes/[classId]/attendance/route.js";

const classId = "class-1";
const request = (url: string, method = "GET", body?: unknown) => new Request(`http://localhost${url}`, {
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

beforeEach(() => {
  vi.resetAllMocks();
  access.mockResolvedValue({ db: { marker: "db" }, user: { id: "teacher-1" } });
});

describe("preschool class routes", () => {
  it.each([401, 403])("returns denied access before reading class data (%s)", async (status) => {
    access.mockResolvedValue({ response: NextResponse.json({ error: "denied" }, { status }) });
    expect((await listClasses()).status).toBe(status);
    expect((await createClass(request("/api/preschool/classes", "POST", {}))).status).toBe(status);
    expect(service.listPreschoolClasses).not.toHaveBeenCalled();
  });

  it("lists and creates classes through the authenticated preschool service", async () => {
    service.listPreschoolClasses.mockResolvedValue([{ id: classId, name: "Lớp Lá", childCount: 2 }]);
    service.createPreschoolClass.mockResolvedValue(classId);
    expect((await listClasses()).status).toBe(200);
    expect((await createClass(request("/api/preschool/classes", "POST", { name: "Lớp Lá" }))).status).toBe(201);
    expect(service.createPreschoolClass).toHaveBeenCalledWith({ marker: "db" }, "teacher-1", { name: "Lớp Lá" });
  });

  it("maps class updates and archives to the exact class id", async () => {
    service.getPreschoolClass.mockResolvedValue({ id: classId });
    service.updatePreschoolClass.mockResolvedValue(undefined);
    service.archivePreschoolClass.mockResolvedValue(undefined);
    expect((await getClass(request(`/api/preschool/classes/${classId}`), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect((await patchClass(request(`/api/preschool/classes/${classId}`, "PATCH", { name: "Lớp Chồi" }), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect((await archiveClass(request(`/api/preschool/classes/${classId}`, "DELETE"), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect(service.updatePreschoolClass).toHaveBeenCalledWith({ marker: "db" }, classId, { name: "Lớp Chồi" });
  });

  it("supports roster and attendance reads/writes without bypassing the class scope", async () => {
    service.listPreschoolChildren.mockResolvedValue([]);
    service.createPreschoolChild.mockResolvedValue("child-1");
    service.updatePreschoolChild.mockResolvedValue(undefined);
    service.getPreschoolAttendance.mockResolvedValue({ date: "2026-09-13", records: [] });
    service.savePreschoolAttendance.mockResolvedValue(undefined);
    expect((await listChildren(request(`/api/preschool/classes/${classId}/children`), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect((await createChild(request(`/api/preschool/classes/${classId}/children`, "POST", { fullName: "Bé An" }), { params: Promise.resolve({ classId }) })).status).toBe(201);
    expect((await patchChild(request(`/api/preschool/classes/${classId}/children`, "PATCH", { childId: "child-1", child: { fullName: "Bé An" } }), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect((await getAttendance(request(`/api/preschool/classes/${classId}/attendance?date=2026-09-13`), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect((await saveAttendance(request(`/api/preschool/classes/${classId}/attendance`, "POST", { date: "2026-09-13", records: [{ childId: "child-1", status: "present" }] }), { params: Promise.resolve({ classId }) })).status).toBe(200);
    expect(service.savePreschoolAttendance).toHaveBeenCalledWith({ marker: "db" }, "teacher-1", classId, "2026-09-13", [{ childId: "child-1", status: "present" }]);
  });
});
