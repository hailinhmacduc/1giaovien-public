import { z } from "zod";
import { ageGroupSchema, teachingLevelSchema, workspaceSchema, availableWorkspaces, type AgeGroup, type TeachingLevel, type TeachingWorkspace } from "../preschool/workspace.js";

const genderSchema = z.enum(["male", "female", "other"]);
const levelSchema = teachingLevelSchema;
const usernameSchema = z.string().trim().toLowerCase().min(3).max(32).regex(/^[a-z][a-z0-9._-]{2,31}$/u);
const teacherNameSchema = z.string().trim().min(1).max(120);

/** "Nguyễn Văn Đức" → "nguyen.van.duc": the closest username the teacher probably meant. */
function suggestUsername(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/gu, "").replace(/đ/gu, "d").replace(/\s+/gu, ".").replace(/[^a-z0-9._-]/gu, "");
}

/**
 * Explains, in Vietnamese, why `usernameSchema` rejects a value; null when it is valid.
 * Kept next to the schema so the onboarding form never shows a generic error for a
 * rule the server enforces.
 */
export function describeUsernameProblem(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) return "Vui lòng nhập tên đăng nhập.";
  const hasSpace = /\s/u.test(value);
  const hasAccent = /[^\x00-\x7f]/u.test(value);
  if (hasSpace || hasAccent) {
    const suggestion = suggestUsername(value);
    const rule = hasSpace && hasAccent ? "viết liền, không dấu" : hasSpace ? "viết liền, không có dấu cách" : "viết không dấu tiếng Việt";
    return `Tên đăng nhập phải ${rule}${suggestion.length >= 3 ? `, ví dụ “${suggestion}”` : ""}.`;
  }
  const invalidChars = [...new Set(value.replace(/[a-z0-9._-]/gu, ""))];
  if (invalidChars.length > 0) {
    return `Tên đăng nhập không được chứa ký tự ${invalidChars.map((char) => `“${char}”`).join(", ")}. Chỉ dùng chữ thường a–z, số, dấu chấm (.), gạch ngang (-) hoặc gạch dưới (_).`;
  }
  if (!/^[a-z]/u.test(value)) return "Tên đăng nhập phải bắt đầu bằng một chữ cái (a–z), không bắt đầu bằng số hay ký hiệu.";
  if (value.length < 3) return "Tên đăng nhập cần ít nhất 3 ký tự.";
  if (value.length > 32) return `Tên đăng nhập tối đa 32 ký tự (hiện có ${value.length}).`;
  return usernameSchema.safeParse(value).success ? null : "Tên đăng nhập chưa hợp lệ. Chỉ dùng chữ thường a–z, số, dấu chấm, gạch ngang hoặc gạch dưới.";
}

export function describeTeacherNameProblem(raw: string): string | null {
  const value = raw.trim();
  if (!value) return "Vui lòng nhập tên giáo viên.";
  if (value.length > 120) return `Tên giáo viên tối đa 120 ký tự (hiện có ${value.length}).`;
  return null;
}

export function describePasswordProblem(password: string): string | null {
  if (!password) return "Vui lòng tạo mật khẩu để đăng nhập bằng email.";
  if (password.length < 8) return `Mật khẩu cần ít nhất 8 ký tự (hiện có ${password.length}).`;
  if (password.length > 72) return `Mật khẩu tối đa 72 ký tự (hiện có ${password.length}).`;
  return null;
}
const passwordSchema = z.string().min(8).max(72);

const profileSchema = z.object({
  displayName: z.string().transform((value) => value.trim()).pipe(z.string().min(1).max(120)),
  gender: genderSchema.nullable().optional(),
  levels: z.array(levelSchema).max(4).optional(),
  ageGroups: z.array(ageGroupSchema).max(4).optional(),
  defaultWorkspace: workspaceSchema.optional(),
}).strict();

const preferenceSchema = z.object({
  defaultGradeId: z.number().int().min(1).max(12).nullable().optional(),
  defaultSubjectId: z.string().uuid().nullable().optional(),
  defaultDurationMinutes: z.number().int().min(1).max(600).optional(),
  remindLesson: z.boolean().optional(),
  curriculumUpdates: z.boolean().optional(),
  materialSuggestions: z.boolean().optional(),
  theme: z.enum(["light", "system"]).optional(),
}).strict();

const patchSchema = z.object({
  profile: profileSchema.optional(),
  preferences: preferenceSchema.optional(),
}).strict().superRefine((value, context) => {
  if (!value.profile && !value.preferences) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "at least one settings field is required" });
  }
});

export interface SettingsPatch {
  profile?: { displayName: string; gender?: "male" | "female" | "other" | null; levels?: TeachingLevel[]; ageGroups?: AgeGroup[]; defaultWorkspace?: TeachingWorkspace };
  preferences?: {
    defaultGradeId?: number | null;
    defaultSubjectId?: string | null;
    defaultDurationMinutes?: number;
    remindLesson?: boolean;
    curriculumUpdates?: boolean;
    materialSuggestions?: boolean;
    theme?: "light" | "system";
  };
}

export type ParseSettingsPatchResult =
  | { ok: true; value: SettingsPatch }
  | { ok: false; errors: string[] };

export function parseSettingsPatch(input: unknown): ParseSettingsPatchResult {
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  }
  return { ok: true, value: parsed.data };
}

const profileSetupSchema = z.object({
  username: usernameSchema,
  teacherName: teacherNameSchema,
  levels: z.array(levelSchema).min(1).max(4),
  ageGroups: z.array(ageGroupSchema).max(4).default([]),
  defaultWorkspace: workspaceSchema.optional(),
  // Email signups already have a password. Google accounts may provide one
  // here to enable the email/password login path during onboarding.
  password: passwordSchema.optional(),
}).strict().superRefine((value, context) => {
  if (value.levels.includes("preschool") && value.ageGroups.length === 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["ageGroups"], message: "Vui lòng chọn độ tuổi đang dạy." });
  }
  if (value.defaultWorkspace && !availableWorkspaces(value.levels).includes(value.defaultWorkspace)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["defaultWorkspace"], message: "Không gian không phù hợp với cấp dạy." });
  }
});

export interface ProfileSetupInput {
  username: string;
  teacherName: string;
  levels: TeachingLevel[];
  ageGroups: AgeGroup[];
  defaultWorkspace?: TeachingWorkspace;
  password?: string;
}

export type ParseProfileSetupInputResult =
  | { ok: true; value: ProfileSetupInput }
  | { ok: false; errors: string[] };

export function parseProfileSetupInput(input: unknown): ParseProfileSetupInputResult {
  const parsed = profileSetupSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join("/")}: ${issue.message}`) };
  }
  return { ok: true, value: parsed.data };
}
