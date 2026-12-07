import {
  LessonTemplateQueryError,
  normalizeLessonTemplateQuery,
  type LessonTemplateQuery,
  type LessonTemplateQueryInput,
} from "@soanday/domain";

export type LessonTemplateSearchParams = URLSearchParams | Record<string, string | string[] | undefined>;

function singleValue(value: string | string[] | undefined, field: string): string | undefined {
  if (Array.isArray(value)) {
    if (value.length > 1) throw new LessonTemplateQueryError(field);
    return value[0];
  }
  return value;
}

function copyRecord(input: Record<string, string | string[] | undefined>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    output[key] = singleValue(value, key);
  }
  return output;
}

function getValue(input: LessonTemplateSearchParams, key: string): unknown {
  if (input instanceof URLSearchParams) return input.get(key) ?? undefined;
  return singleValue(input[key], key);
}

function durationValues(input: LessonTemplateSearchParams): { min?: string; max?: string } {
  const raw = getValue(input, "duration");
  if (raw === undefined || raw === null || raw === "") return {};
  if (typeof raw !== "string") throw new LessonTemplateQueryError("duration");
  const match = /^(\d{1,3})(?:-(\d{1,3}))?$/u.exec(raw.trim());
  if (!match) throw new LessonTemplateQueryError("duration");
  return { min: match[1], max: match[2] ?? match[1] };
}

function matchesEducationLevel(grade: number, level: string): boolean {
  if (level === "PRIMARY") return grade >= 1 && grade <= 5;
  if (level === "LOWER_SECONDARY") return grade >= 6 && grade <= 9;
  return grade >= 10 && grade <= 12;
}

/** Parse and validate URL state for the library page and browse endpoint. */
export function parseLessonTemplateQuery(searchParams: LessonTemplateSearchParams): LessonTemplateQuery {
  const input: LessonTemplateQueryInput = searchParams instanceof URLSearchParams
    ? searchParams
    : copyRecord(searchParams);
  const duration = durationValues(searchParams);
  if (!(input instanceof URLSearchParams)) {
    if (duration.min !== undefined) (input as Record<string, unknown>).duration_min = duration.min;
    if (duration.max !== undefined) (input as Record<string, unknown>).duration_max = duration.max;
    delete (input as Record<string, unknown>).duration;
  } else if (duration.min !== undefined) {
    const transformed = new URLSearchParams(input);
    transformed.delete("duration");
    transformed.set("duration_min", duration.min);
    transformed.set("duration_max", duration.max ?? duration.min);
    return validateTaxonomy(normalizeLessonTemplateQuery(transformed));
  }

  return validateTaxonomy(normalizeLessonTemplateQuery(input));
}

function validateTaxonomy(query: LessonTemplateQuery): LessonTemplateQuery {
  if (query.grade !== undefined && query.educationLevel !== undefined && !matchesEducationLevel(query.grade, query.educationLevel)) {
    throw new LessonTemplateQueryError("grade");
  }
  return query;
}
