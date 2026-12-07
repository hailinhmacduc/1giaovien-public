/**
 * Student import parsing + validation for the class-setup wizard and the
 * students screen (docs/04 Screen 10, docs/09 Import). Pure and deterministic:
 * it turns raw CSV text (or already-parsed rows) into a preview with a
 * per-row status and a list of blocking issues. Nothing is inserted here — the
 * caller commits valid rows in one transaction (RPC) only after the user
 * confirms. Partial silent inserts are never produced.
 */

import { parse } from "csv-parse/sync";

export interface RawStudentRow {
  full_name?: string;
  student_code?: string;
  gender?: string;
  date_of_birth?: string;
  email?: string;
  phone?: string;
  group?: string;
  guardian_name?: string;
  guardian_phone?: string;
}

export interface ParsedStudentRow {
  rowNumber: number;
  fullName: string;
  studentCode: string | null;
  gender: "male" | "female" | "other" | null;
  dateOfBirth: string | null;
  email: string | null;
  phone: string | null;
  group: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
  errors: string[];
  valid: boolean;
}

export interface StudentImportResult {
  rows: ParsedStudentRow[];
  validCount: number;
  invalidCount: number;
  hasBlockingErrors: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Column aliases so Vietnamese CSV headers map onto our fields. */
const HEADER_ALIASES: Record<string, keyof RawStudentRow> = {
  "họ tên": "full_name",
  "họ và tên": "full_name",
  "full_name": "full_name",
  "name": "full_name",
  "mã hs": "student_code",
  "mã học sinh": "student_code",
  "student_code": "student_code",
  "code": "student_code",
  "giới tính": "gender",
  "gender": "gender",
  "ngày sinh": "date_of_birth",
  "date_of_birth": "date_of_birth",
  "dob": "date_of_birth",
  "email": "email",
  "sđt": "phone",
  "điện thoại": "phone",
  "phone": "phone",
  "tổ": "group",
  "group": "group",
  "phụ huynh": "guardian_name",
  "guardian_name": "guardian_name",
  "sđt phụ huynh": "guardian_phone",
  "guardian_phone": "guardian_phone",
};

export function normalizeGender(raw: string | undefined): "male" | "female" | "other" | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (["nam", "male", "m", "boy"].includes(v)) return "male";
  if (["nữ", "nu", "female", "f", "girl"].includes(v)) return "female";
  if (["khác", "khac", "other", "o"].includes(v)) return "other";
  return null;
}

/** Vietnamese phone normalization: strip spaces/dots, keep leading + or 0. */
export function normalizePhone(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\s.\-()]/g, "");
  if (cleaned === "") return null;
  return cleaned;
}

function isValidPhone(phone: string): boolean {
  return /^(\+?\d{9,15})$/.test(phone);
}

/** Parse CSV text into RawStudentRow[] using header aliases (case-insensitive). */
export function parseStudentCsv(csvText: string): RawStudentRow[] {
  const records = parse(csvText, {
    columns: (header: string[]) =>
      header.map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? h.trim().toLowerCase()),
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  }) as Record<string, string>[];
  return records as RawStudentRow[];
}

/**
 * Validate raw rows against existing student codes (within the org scope).
 * Duplicate codes inside the file and against `existingCodes` are both flagged.
 */
export function validateStudentRows(
  raw: RawStudentRow[],
  existingCodes: Set<string> = new Set(),
): StudentImportResult {
  const rows: ParsedStudentRow[] = [];
  const codeSeen = new Map<string, number>();

  raw.forEach((r, index) => {
    const rowNumber = index + 1;
    const errors: string[] = [];

    const fullName = (r.full_name ?? "").trim();
    if (fullName === "") errors.push("Thiếu họ tên");

    const studentCode = (r.student_code ?? "").trim() || null;
    if (studentCode) {
      if (codeSeen.has(studentCode)) {
        errors.push(`Trùng mã HS với dòng ${codeSeen.get(studentCode)}`);
      } else {
        codeSeen.set(studentCode, rowNumber);
      }
      if (existingCodes.has(studentCode)) errors.push("Mã HS đã tồn tại trong hệ thống");
    }

    const gender = normalizeGender(r.gender);
    if (r.gender && r.gender.trim() !== "" && gender === null) errors.push(`Giới tính không hợp lệ: ${r.gender}`);

    const email = (r.email ?? "").trim() || null;
    if (email && !EMAIL_RE.test(email)) errors.push("Email không hợp lệ");

    const phone = normalizePhone(r.phone);
    if (phone && !isValidPhone(phone)) errors.push("SĐT không hợp lệ");

    const guardianPhone = normalizePhone(r.guardian_phone);
    if (guardianPhone && !isValidPhone(guardianPhone)) errors.push("SĐT phụ huynh không hợp lệ");

    const dob = (r.date_of_birth ?? "").trim() || null;

    rows.push({
      rowNumber,
      fullName,
      studentCode,
      gender,
      dateOfBirth: dob,
      email,
      phone,
      group: (r.group ?? "").trim() || null,
      guardianName: (r.guardian_name ?? "").trim() || null,
      guardianPhone,
      errors,
      valid: errors.length === 0,
    });
  });

  const validCount = rows.filter((r) => r.valid).length;
  return {
    rows,
    validCount,
    invalidCount: rows.length - validCount,
    hasBlockingErrors: validCount === 0 && rows.length > 0,
  };
}
