import { z } from "zod";

export const EDUCATION_LEVELS = [
  { code: "preschool", nameVi: "Mầm non" },
  { code: "primary", nameVi: "Tiểu học" },
  { code: "lower_secondary", nameVi: "THCS" },
  { code: "upper_secondary", nameVi: "THPT" },
] as const;
export type TeachingLevel = (typeof EDUCATION_LEVELS)[number]["code"];
export const AGE_GROUPS = [
  { code: "nursery", label: "Nhà trẻ (dưới 3 tuổi)" },
  { code: "3-4", label: "Mẫu giáo 3–4 tuổi" },
  { code: "4-5", label: "Mẫu giáo 4–5 tuổi" },
  { code: "5-6", label: "Mẫu giáo 5–6 tuổi" },
] as const;
export const ageGroupSchema = z.enum(["nursery", "3-4", "4-5", "5-6"]);
export type AgeGroup = z.infer<typeof ageGroupSchema>;
export type TeachingWorkspace = "general" | "preschool";
export const teachingLevelSchema = z.enum([
  "preschool",
  "primary",
  "lower_secondary",
  "upper_secondary",
]);
export const workspaceSchema = z.enum(["general", "preschool"]);

export function availableWorkspaces(
  levels: readonly string[],
): TeachingWorkspace[] {
  return levels.includes("preschool")
    ? levels.some((level) => level !== "preschool")
      ? ["preschool", "general"]
      : ["preschool"]
    : ["general"];
}
export function resolveWorkspace(
  levels: readonly string[],
  preferred?: string | null,
): TeachingWorkspace {
  const available = availableWorkspaces(levels);
  return available.includes(preferred as TeachingWorkspace)
    ? (preferred as TeachingWorkspace)
    : available[0]!;
}
export function workspaceHome(workspace: TeachingWorkspace) {
  return workspace === "preschool" ? "/preschool" : "/dashboard";
}
export function ageLabel(age: string) {
  return (
    AGE_GROUPS.find((group) => group.code === age)?.label ?? "Chọn độ tuổi"
  );
}
