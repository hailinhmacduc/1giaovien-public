"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import type { StudentProfile } from "../../lib/homeroom/students.js";
import { Button } from "../ui/button.js";
import { Card } from "../ui/card.js";
import { Chip } from "./chips.js";
import { StudentAvatar } from "./student-avatar.js";
import { StudentFormModal, type HomeroomGroupOption, type StudentFormProfile } from "./student-form-modal.js";

const GENDER_LABEL: Record<string, string> = { male: "Nam", female: "Nữ", other: "Khác" };

export function StudentProfileDetails({
  classId,
  className,
  groups,
  profile,
  photoUrl,
}: {
  classId: string;
  className: string;
  groups: HomeroomGroupOption[];
  profile: StudentProfile;
  photoUrl: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const student = profile.student;
  const gender = student.gender ? GENDER_LABEL[student.gender] ?? student.gender : "—";
  const initialProfile: StudentFormProfile = {
    id: student.id,
    fullName: student.full_name,
    studentCode: student.student_code,
    gender: student.gender === "male" || student.gender === "female" || student.gender === "other" ? student.gender : null,
    dateOfBirth: student.date_of_birth,
    email: student.email,
    phone: student.phone,
    nickname: student.nickname,
    identifyingFeatures: student.identifying_features,
    contactAddress: student.contact_address,
    ethnicity: student.ethnicity,
    birthPlace: student.birth_place,
    permanentAddress: student.permanent_address,
    fatherName: student.father_name,
    fatherOccupation: student.father_occupation,
    motherName: student.mother_name,
    motherOccupation: student.mother_occupation,
    healthNote: student.health_note,
    policyGroup: student.policy_group,
    youthUnionStatus: student.youth_union_status,
    groupId: profile.group_id,
    guardians: profile.guardians.map((guardian) => ({
      id: guardian.id,
      fullName: guardian.full_name,
      relationship: guardian.relationship ?? "",
      phone: guardian.phone ?? "",
      email: guardian.email ?? "",
      address: guardian.address ?? "",
      preferredChannel: guardian.preferred_channel ?? "",
      isPrimary: guardian.is_primary,
      isEmergency: guardian.is_emergency,
    })),
  };

  return (
    <>
      <Card className="flex flex-col gap-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-4">
            {photoUrl ? (
              <img src={photoUrl} alt={`Ảnh của ${student.full_name}`} className="h-16 w-16 shrink-0 rounded-full object-cover" />
            ) : (
              <StudentAvatar seed={student.id} name={student.full_name} gender={student.gender} size="xl" />
            )}
            <div>
              <h1 className="text-xl font-semibold text-ink-900">{student.full_name}</h1>
              <p className="mt-1 text-sm text-ink-500">{student.student_code ?? "Chưa có mã học sinh"}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {profile.group_name ? <Chip tone="info">{profile.group_name}</Chip> : null}
                {profile.role_label ? <Chip tone="violet">{profile.role_label}</Chip> : null}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditing(true)}>{photoUrl ? "Thay ảnh học sinh" : "Tải ảnh học sinh"}</Button>
            <Button type="button" onClick={() => setEditing(true)}>Cập nhật hồ sơ</Button>
          </div>
        </div>

        <section aria-labelledby="student-personal-information">
          <h2 id="student-personal-information" className="text-base font-semibold text-ink-900">Thông tin cá nhân</h2>
          <dl className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Mã học sinh" value={student.student_code} />
            <Detail label="Giới tính" value={gender} />
            <Detail label="Ngày sinh" value={formatDate(student.date_of_birth)} />
            <Detail label="Biệt danh / tên gọi" value={student.nickname} />
            <Detail label="Đặc điểm nhận dạng" value={student.identifying_features} />
            <Detail label="Địa chỉ liên hệ" value={student.contact_address} />
            <Detail label="Dân tộc" value={student.ethnicity} />
            <Detail label="Nơi sinh" value={student.birth_place} />
            <Detail label="Hộ khẩu thường trú" value={student.permanent_address} />
            <Detail label="Họ tên cha" value={student.father_name} />
            <Detail label="Nghề nghiệp cha" value={student.father_occupation} />
            <Detail label="Họ tên mẹ" value={student.mother_name} />
            <Detail label="Nghề nghiệp mẹ" value={student.mother_occupation} />
            <Detail label="Diện chính sách" value={POLICY_GROUP_LABELS[student.policy_group ?? ""] ?? null} />
            <Detail label="Đội / Đoàn" value={YOUTH_UNION_LABELS[student.youth_union_status ?? ""] ?? null} />
            <Detail label="Ghi chú sức khoẻ" value={student.health_note} />
            <Detail label="Email" value={student.email} />
            <Detail label="Số điện thoại" value={student.phone} />
            <Detail label="Lớp" value={className} />
            <Detail label="Tổ" value={profile.group_name} />
          </dl>
        </section>

        <section aria-labelledby="student-guardian-information">
          <h2 id="student-guardian-information" className="text-base font-semibold text-ink-900">Phụ huynh & liên hệ</h2>
          {profile.guardians.length > 0 ? (
            <ul className="mt-3 grid gap-3 lg:grid-cols-2">
              {profile.guardians.map((guardian) => (
                <li key={guardian.id} className="rounded-lg border border-canvas-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-medium text-ink-900">{guardian.full_name}</p>
                    {guardian.relationship ? <span className="text-ink-500">({guardian.relationship})</span> : null}
                    {guardian.is_primary ? <Chip tone="info">Liên hệ chính</Chip> : null}
                    {guardian.is_emergency ? <Chip tone="warning">Khẩn cấp</Chip> : null}
                  </div>
                  <dl className="mt-2 grid gap-1 text-ink-600">
                    <Contact label="Số điện thoại" value={guardian.phone} />
                    <Contact label="Email" value={guardian.email} />
                    <Contact label="Địa chỉ" value={guardian.address} />
                    <Contact label="Kênh liên hệ ưu tiên" value={guardian.preferred_channel} />
                  </dl>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-ink-500">Chưa có thông tin phụ huynh.</p>}
        </section>
      </Card>

      {editing ? (
        <StudentFormModal
          classId={classId}
          className={className}
          groups={groups}
          mode="edit"
          initialProfile={initialProfile}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); router.refresh(); }}
        />
      ) : null}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="rounded-lg border border-canvas-200 p-3">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="mt-1 font-medium text-ink-900">{value || "—"}</dd>
    </div>
  );
}

function Contact({ label, value }: { label: string; value: string | null }) {
  return value ? <div><dt className="inline text-ink-500">{label}: </dt><dd className="inline">{value}</dd></div> : null;
}

function formatDate(value: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

const POLICY_GROUP_LABELS: Record<string, string> = {
  none: "Không thuộc diện nào",
  poor: "Hộ nghèo",
  near_poor: "Hộ cận nghèo",
  disability: "Khuyết tật",
  martyr_child: "Con thương binh / liệt sĩ",
  other: "Diện khác",
};

const YOUTH_UNION_LABELS: Record<string, string> = {
  none: "Chưa tham gia",
  doi_vien: "Đội viên",
  doan_vien: "Đoàn viên",
};
