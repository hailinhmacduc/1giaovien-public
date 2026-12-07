"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../ui/button.js";
import { X } from "../ui/icons.js";

export interface HomeroomGroupOption {
  id: string;
  name: string;
}

export interface StudentFormProfile {
  id?: string;
  fullName?: string;
  studentCode?: string | null;
  gender?: "male" | "female" | "other" | null;
  dateOfBirth?: string | null;
  email?: string | null;
  phone?: string | null;
  nickname?: string | null;
  identifyingFeatures?: string | null;
  contactAddress?: string | null;
  ethnicity?: string | null;
  birthPlace?: string | null;
  permanentAddress?: string | null;
  fatherName?: string | null;
  fatherOccupation?: string | null;
  motherName?: string | null;
  motherOccupation?: string | null;
  healthNote?: string | null;
  policyGroup?: string | null;
  youthUnionStatus?: string | null;
  groupId?: string | null;
  guardians?: GuardianDraft[];
}

interface GuardianDraft {
  id?: string;
  fullName: string;
  relationship: string;
  phone: string;
  email: string;
  address: string;
  preferredChannel: string;
  isPrimary: boolean;
  isEmergency?: boolean;
}

interface StudentDraft {
  fullName: string;
  studentCode: string;
  gender: string;
  dateOfBirth: string;
  email: string;
  phone: string;
  nickname: string;
  identifyingFeatures: string;
  contactAddress: string;
  ethnicity: string;
  birthPlace: string;
  permanentAddress: string;
  fatherName: string;
  fatherOccupation: string;
  motherName: string;
  motherOccupation: string;
  healthNote: string;
  policyGroup: string;
  youthUnionStatus: string;
  groupId: string;
  guardians: GuardianDraft[];
}

export function StudentFormModal({
  classId,
  className,
  groups,
  mode,
  initialProfile,
  onClose,
  onSaved,
}: {
  classId: string;
  className: string;
  groups: HomeroomGroupOption[];
  mode: "create" | "edit";
  initialProfile?: StudentFormProfile;
  onClose: () => void;
  onSaved: (studentId: string) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<StudentDraft>(() => ({
    fullName: initialProfile?.fullName ?? "",
    studentCode: initialProfile?.studentCode ?? "",
    gender: initialProfile?.gender ?? "",
    dateOfBirth: initialProfile?.dateOfBirth ?? "",
    email: initialProfile?.email ?? "",
    phone: initialProfile?.phone ?? "",
    nickname: initialProfile?.nickname ?? "",
    identifyingFeatures: initialProfile?.identifyingFeatures ?? "",
    contactAddress: initialProfile?.contactAddress ?? "",
    ethnicity: initialProfile?.ethnicity ?? "",
    birthPlace: initialProfile?.birthPlace ?? "",
    permanentAddress: initialProfile?.permanentAddress ?? "",
    fatherName: initialProfile?.fatherName ?? "",
    fatherOccupation: initialProfile?.fatherOccupation ?? "",
    motherName: initialProfile?.motherName ?? "",
    motherOccupation: initialProfile?.motherOccupation ?? "",
    healthNote: initialProfile?.healthNote ?? "",
    policyGroup: initialProfile?.policyGroup ?? "",
    youthUnionStatus: initialProfile?.youthUnionStatus ?? "",
    groupId: initialProfile?.groupId ?? "",
    guardians: normalizeGuardians(initialProfile?.guardians),
  }));
  const [createdStudentId, setCreatedStudentId] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  function updateField(field: Exclude<keyof StudentDraft, "guardians">, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function updateGuardian(index: number, field: keyof GuardianDraft, value: string | boolean) {
    setDraft((current) => ({
      ...current,
      guardians: current.guardians.map((guardian, guardianIndex) => {
        if (field === "isPrimary" && value === true) return { ...guardian, isPrimary: guardianIndex === index };
        return guardianIndex === index ? { ...guardian, [field]: value } : guardian;
      }),
    }));
  }

  function removeGuardian(index: number) {
    setDraft((current) => {
      if (current.guardians.length <= 1) return current;
      const guardians = current.guardians.filter((_, guardianIndex) => guardianIndex !== index);
      const firstGuardian = guardians[0];
      if (firstGuardian && !guardians.some((guardian) => guardian.isPrimary)) {
        guardians[0] = { ...firstGuardian, isPrimary: true };
      }
      return { ...current, guardians };
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.fullName.trim()) {
      setError("Thiếu họ tên");
      return;
    }
    // The form always shows one guardian block, so a student without a known
    // parent leaves it blank. A blank new block is dropped instead of blocking
    // the save; one that is partly filled still needs a name.
    const guardians = draft.guardians.filter((guardian) => guardian.id || !isBlankGuardian(guardian));
    if (guardians.some((guardian) => !guardian.fullName.trim())) {
      setError("Mỗi phụ huynh cần có họ tên");
      return;
    }
    if (guardians.length > 0 && !guardians.some((guardian) => guardian.isPrimary)) {
      guardians[0] = { ...guardians[0]!, isPrimary: true };
    }

    setBusy(true);
    setError(null);
    const payload = {
      full_name: nullable(draft.fullName),
      student_code: nullable(draft.studentCode),
      gender: nullable(draft.gender),
      date_of_birth: nullable(draft.dateOfBirth),
      email: nullable(draft.email),
      phone: nullable(draft.phone),
      nickname: nullable(draft.nickname),
      identifying_features: nullable(draft.identifyingFeatures),
      contact_address: nullable(draft.contactAddress),
      ethnicity: nullable(draft.ethnicity),
      birth_place: nullable(draft.birthPlace),
      permanent_address: nullable(draft.permanentAddress),
      father_name: nullable(draft.fatherName),
      father_occupation: nullable(draft.fatherOccupation),
      mother_name: nullable(draft.motherName),
      mother_occupation: nullable(draft.motherOccupation),
      health_note: nullable(draft.healthNote),
      policy_group: nullable(draft.policyGroup),
      youth_union_status: nullable(draft.youthUnionStatus),
      group_id: nullable(draft.groupId),
      guardians: guardians.map((guardian) => ({
        ...(guardian.id ? { id: guardian.id } : {}),
        full_name: nullable(guardian.fullName),
        relationship: nullable(guardian.relationship),
        phone: nullable(guardian.phone),
        email: nullable(guardian.email),
        address: nullable(guardian.address),
        preferred_channel: nullable(guardian.preferredChannel),
        is_primary: guardian.isPrimary,
        is_emergency: guardian.isEmergency ?? false,
      })),
    };

    try {
      let studentId = mode === "edit" ? initialProfile?.id : createdStudentId;
      if (mode === "edit" || !studentId) {
        const endpoint = mode === "edit" && initialProfile?.id
          ? `/api/homeroom/students/${classId}/${initialProfile.id}`
          : `/api/homeroom/students/${classId}`;
        const response = await fetch(endpoint, {
          method: mode === "edit" ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error === "invalid_input" ? firstIssueMessage(result) ?? "Dữ liệu học sinh chưa hợp lệ" : "Không lưu được học sinh");
        studentId = mode === "edit" ? initialProfile?.id : result.id;
        if (mode === "create" && typeof studentId === "string") setCreatedStudentId(studentId);
      }
      if (photo && typeof studentId === "string") {
        const formData = new FormData();
        formData.append("photo", photo);
        const photoResponse = await fetch(`/api/homeroom/students/${classId}/${studentId}/photo`, { method: "POST", body: formData });
        if (!photoResponse.ok) throw new Error("Đã lưu hồ sơ nhưng không tải được ảnh học sinh");
        // A later roster-read failure must not upload the acknowledged photo again.
        setPhoto((current) => current === photo ? null : current);
      }
      if (typeof studentId !== "string") throw new Error("Không nhận được mã hồ sơ đã lưu");
      await onSaved(studentId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không lưu được học sinh");
      setBusy(false);
    }
  }

  if (!portalReady) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 sm:p-6" role="dialog" aria-modal="true" aria-label={mode === "edit" ? "Sửa học sinh" : "Thêm học sinh"}>
      <button className="absolute inset-0 bg-ink-900/40 backdrop-blur-sm" aria-label="Đóng" onClick={onClose} />
      <form className="relative z-10 flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-canvas-50 shadow-xl sm:max-h-[calc(100dvh-3rem)]" onSubmit={submit}>
        <div className="flex items-center justify-between border-b border-canvas-200 p-5">
          <h2 className="text-lg font-semibold text-ink-900">{mode === "edit" ? "Sửa học sinh" : "Thêm học sinh"}</h2>
          <button type="button" onClick={onClose} aria-label="Đóng"><X className="h-5 w-5 text-ink-500" /></button>
        </div>
        <div className="grid min-h-0 flex-1 overflow-y-auto p-5 sm:grid-cols-2 gap-3">
          {createdStudentId ? <p className="text-sm text-ink-600 sm:col-span-2" role="status">Hồ sơ đã được tạo. Thử lại chỉ tiếp tục tải ảnh hoặc tải lại danh sách; bạn có thể sửa hồ sơ sau khi đóng cửa sổ này.</p> : null}
          <fieldset className="contents" disabled={busy || Boolean(createdStudentId)}>
          <Field label="Họ và tên"><input value={draft.fullName} onChange={(event) => updateField("fullName", event.target.value)} required /></Field>
          <Field label="Mã học sinh"><input value={draft.studentCode} onChange={(event) => updateField("studentCode", event.target.value)} /></Field>
          <Field label="Giới tính"><select value={draft.gender} onChange={(event) => updateField("gender", event.target.value)}><option value="">—</option><option value="male">Nam</option><option value="female">Nữ</option><option value="other">Khác</option></select></Field>
          <Field label="Ngày sinh"><input type="date" value={draft.dateOfBirth} onChange={(event) => updateField("dateOfBirth", event.target.value)} /></Field>
          <Field label="Lớp"><input value={className} readOnly aria-readonly="true" /></Field>
          <Field label="Tổ"><select value={draft.groupId} onChange={(event) => updateField("groupId", event.target.value)}><option value="">—</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select></Field>
          <Field label="Biệt danh / tên gọi"><input value={draft.nickname} onChange={(event) => updateField("nickname", event.target.value)} /></Field>
          <Field label="Đặc điểm nhận dạng"><input value={draft.identifyingFeatures} onChange={(event) => updateField("identifyingFeatures", event.target.value)} /></Field>
          <Field label="Địa chỉ liên hệ"><input value={draft.contactAddress} onChange={(event) => updateField("contactAddress", event.target.value)} /></Field>
          <Field label="Dân tộc"><input value={draft.ethnicity} onChange={(event) => updateField("ethnicity", event.target.value)} /></Field>
          <Field label="Nơi sinh"><input value={draft.birthPlace} onChange={(event) => updateField("birthPlace", event.target.value)} /></Field>
          <Field label="Hộ khẩu thường trú"><input value={draft.permanentAddress} onChange={(event) => updateField("permanentAddress", event.target.value)} /></Field>
          <Field label="Họ tên cha"><input value={draft.fatherName} onChange={(event) => updateField("fatherName", event.target.value)} /></Field>
          <Field label="Nghề nghiệp cha"><input value={draft.fatherOccupation} onChange={(event) => updateField("fatherOccupation", event.target.value)} /></Field>
          <Field label="Họ tên mẹ"><input value={draft.motherName} onChange={(event) => updateField("motherName", event.target.value)} /></Field>
          <Field label="Nghề nghiệp mẹ"><input value={draft.motherOccupation} onChange={(event) => updateField("motherOccupation", event.target.value)} /></Field>
          <Field label="Ghi chú sức khoẻ"><input value={draft.healthNote} onChange={(event) => updateField("healthNote", event.target.value)} /></Field>
          <Field label="Diện chính sách">
            <select value={draft.policyGroup} onChange={(event) => updateField("policyGroup", event.target.value)}>
              <option value="">— Chọn —</option>
              <option value="none">Không thuộc diện nào</option>
              <option value="poor">Hộ nghèo</option>
              <option value="near_poor">Hộ cận nghèo</option>
              <option value="disability">Khuyết tật</option>
              <option value="martyr_child">Con thương binh / liệt sĩ</option>
              <option value="other">Diện khác</option>
            </select>
          </Field>
          <Field label="Đội / Đoàn">
            <select value={draft.youthUnionStatus} onChange={(event) => updateField("youthUnionStatus", event.target.value)}>
              <option value="">— Chọn —</option>
              <option value="none">Chưa tham gia</option>
              <option value="doi_vien">Đội viên</option>
              <option value="doan_vien">Đoàn viên</option>
            </select>
          </Field>
          <Field label="Email"><input type="email" value={draft.email} onChange={(event) => updateField("email", event.target.value)} /></Field>
          <Field label="Số điện thoại"><input type="tel" value={draft.phone} onChange={(event) => updateField("phone", event.target.value)} /></Field>
          </fieldset>
          <Field label="Ảnh học sinh"><input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} /></Field>
          <fieldset className="contents" disabled={busy || Boolean(createdStudentId)}>
          <section className="sm:col-span-2" aria-label="Thông tin phụ huynh">
            <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-semibold text-ink-900">Phụ huynh</h3><Button type="button" variant="secondary" onClick={() => setDraft((current) => ({ ...current, guardians: [...current.guardians, emptyGuardian(false)] }))}>Thêm phụ huynh</Button></div>
            <div className="flex flex-col gap-3">
              {draft.guardians.map((guardian, index) => (
                <fieldset key={guardian.id ?? index} className="relative grid grid-cols-1 gap-3 rounded-lg border border-canvas-200 p-3 sm:grid-cols-2">
                  <legend className="px-1 text-xs text-ink-500">Phụ huynh {index + 1}</legend>
                  {draft.guardians.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Xóa phụ huynh ${index + 1}`}
                      title={`Xóa phụ huynh ${index + 1}`}
                      className="absolute right-3 top-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      onClick={() => removeGuardian(index)}
                    >
                      <X className="h-3.5 w-3.5" />
                      Xóa
                    </button>
                  ) : null}
                  <Field label="Họ tên phụ huynh"><input value={guardian.fullName} onChange={(event) => updateGuardian(index, "fullName", event.target.value)} /></Field>
                  <Field label="Quan hệ"><input value={guardian.relationship} onChange={(event) => updateGuardian(index, "relationship", event.target.value)} /></Field>
                  <Field label="Số điện thoại phụ huynh"><input type="tel" value={guardian.phone} onChange={(event) => updateGuardian(index, "phone", event.target.value)} /></Field>
                  <Field label="Email phụ huynh"><input type="email" value={guardian.email} onChange={(event) => updateGuardian(index, "email", event.target.value)} /></Field>
                  <Field label="Địa chỉ phụ huynh"><input value={guardian.address} onChange={(event) => updateGuardian(index, "address", event.target.value)} /></Field>
                  <Field label="Kênh liên hệ ưu tiên"><input value={guardian.preferredChannel} onChange={(event) => updateGuardian(index, "preferredChannel", event.target.value)} /></Field>
                  <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" checked={guardian.isPrimary} onChange={(event) => updateGuardian(index, "isPrimary", event.target.checked)} /> Liên hệ chính</label>
                </fieldset>
              ))}
            </div>
          </section>
          </fieldset>
        </div>
        <div className="flex justify-end gap-2 border-t border-canvas-200 p-5">
          {error ? <p className="mr-auto text-sm text-rose-600" role="alert">{error}</p> : null}
          <Button type="button" variant="secondary" onClick={onClose}>Hủy</Button>
          <Button type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Lưu học sinh"}</Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function nullable(value: string) {
  const normalized = value.trim();
  return normalized || null;
}

function emptyGuardian(isPrimary = true): GuardianDraft {
  return { fullName: "", relationship: "", phone: "", email: "", address: "", preferredChannel: "", isPrimary, isEmergency: false };
}

function isBlankGuardian(guardian: GuardianDraft): boolean {
  return [guardian.fullName, guardian.relationship, guardian.phone, guardian.email, guardian.address, guardian.preferredChannel]
    .every((value) => !value?.trim());
}

function firstIssueMessage(result: unknown): string | undefined {
  const issues = (result as { issues?: Array<{ message?: unknown }> } | null)?.issues;
  const message = Array.isArray(issues) ? issues[0]?.message : undefined;
  return typeof message === "string" && message ? message : undefined;
}

function normalizeGuardians(guardians: GuardianDraft[] | undefined): GuardianDraft[] {
  if (!guardians?.length) return [emptyGuardian()];
  const primaryIndex = guardians.findIndex((guardian) => guardian.isPrimary);
  return guardians.map((guardian, index) => ({ ...guardian, isPrimary: index === (primaryIndex >= 0 ? primaryIndex : 0) }));
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ className?: string }> }) {
  return <label className="flex flex-col gap-1 text-sm text-ink-700"><span>{label}</span>{React.cloneElement(children, { className: "rounded-lg border border-canvas-300 bg-canvas-50 px-3 py-2 text-sm text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100" })}</label>;
}
