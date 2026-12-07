import { z } from "zod";
import { normalizePhone } from "./student-import.js";

export interface GuardianProfileInput {
  id?: string;
  fullName: string;
  relationship: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  preferredChannel: string | null;
  isPrimary: boolean;
  isEmergency: boolean;
}

export interface StudentProfileInput {
  fullName: string;
  studentCode: string | null;
  gender: "male" | "female" | "other" | null;
  dateOfBirth: string | null;
  email: string | null;
  phone: string | null;
  nickname: string | null;
  identifyingFeatures: string | null;
  contactAddress: string | null;
  ethnicity: string | null;
  birthPlace: string | null;
  permanentAddress: string | null;
  fatherName: string | null;
  fatherOccupation: string | null;
  motherName: string | null;
  motherOccupation: string | null;
  healthNote: string | null;
  policyGroup: PolicyGroup | null;
  youthUnionStatus: YouthUnionStatus | null;
  groupId: string | null;
  guardians: GuardianProfileInput[];
}

/** Diện chính sách ghi trong sổ chủ nhiệm. */
export const POLICY_GROUPS = ["none", "poor", "near_poor", "disability", "martyr_child", "other"] as const;
export type PolicyGroup = (typeof POLICY_GROUPS)[number];

/** Tình trạng Đội viên / Đoàn viên. */
export const YOUTH_UNION_STATUSES = ["none", "doi_vien", "doan_vien"] as const;
export type YouthUnionStatus = (typeof YOUTH_UNION_STATUSES)[number];

const optionalText = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? null : value,
  z.string().trim().nullable().optional().transform((value) => value ?? null),
);

const requiredText = z.string().trim().min(1);
const optionalPhone = optionalText.transform((value) => value === null ? null : normalizePhone(value));
const optionalEmail = optionalText.refine(
  (value) => value === null || z.string().email().safeParse(value).success,
  "Invalid email",
);
const optionalGender = z.preprocess(
  (value) => typeof value === "string" ? value.trim() || null : value,
  z.enum(["male", "female", "other"]).nullable().optional(),
).transform((value) => value ?? null);
const optionalDate = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? null : value,
  z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
).transform((value) => value ?? null);
const optionalPolicyGroup = z.preprocess(
  (value) => typeof value === "string" ? value.trim() || null : value,
  z.enum(POLICY_GROUPS).nullable().optional(),
).transform((value) => value ?? null);
const optionalYouthUnion = z.preprocess(
  (value) => typeof value === "string" ? value.trim() || null : value,
  z.enum(YOUTH_UNION_STATUSES).nullable().optional(),
).transform((value) => value ?? null);
const optionalUuid = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? null : value,
  z.string().trim().uuid().nullable().optional(),
).transform((value) => value ?? null);
const optionalGuardianId = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().uuid().optional(),
);

const guardianSchema = z.object({
  id: optionalGuardianId,
  full_name: requiredText,
  relationship: optionalText,
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText,
  preferred_channel: optionalText,
  is_primary: z.boolean().optional().default(false),
  is_emergency: z.boolean().optional().default(false),
}).strict().transform((guardian): GuardianProfileInput => ({
  ...(guardian.id === undefined ? {} : { id: guardian.id }),
  fullName: guardian.full_name,
  relationship: guardian.relationship,
  phone: guardian.phone,
  email: guardian.email,
  address: guardian.address,
  preferredChannel: guardian.preferred_channel,
  isPrimary: guardian.is_primary,
  isEmergency: guardian.is_emergency,
}));

const studentProfileSchema = z.object({
  full_name: requiredText,
  student_code: optionalText,
  gender: optionalGender,
  date_of_birth: optionalDate,
  email: optionalEmail,
  phone: optionalPhone,
  nickname: optionalText,
  identifying_features: optionalText,
  contact_address: optionalText,
  ethnicity: optionalText,
  birth_place: optionalText,
  permanent_address: optionalText,
  father_name: optionalText,
  father_occupation: optionalText,
  mother_name: optionalText,
  mother_occupation: optionalText,
  health_note: optionalText,
  policy_group: optionalPolicyGroup,
  youth_union_status: optionalYouthUnion,
  group_id: optionalUuid,
  guardians: z.array(guardianSchema).default([]),
}).strict().superRefine((input, context) => {
  if (input.guardians.filter((guardian) => guardian.isPrimary).length > 1) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["guardians"],
      message: "Only one guardian can be primary",
    });
  }
}).transform((student): StudentProfileInput => ({
  fullName: student.full_name,
  studentCode: student.student_code,
  gender: student.gender,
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
  groupId: student.group_id,
  guardians: student.guardians,
}));

export function parseStudentProfileInput(value: unknown): StudentProfileInput {
  return studentProfileSchema.parse(value);
}
