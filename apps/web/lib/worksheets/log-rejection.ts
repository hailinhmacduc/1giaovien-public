/**
 * Deliberate rejections (quota, invalid source, revision conflict) returned
 * without a log line, so a user report of "lỗi rồi" left nothing at all in the
 * web container log and every diagnosis had to start from the database. Only
 * ids and stable codes are recorded here — never lesson, SGK or student content.
 */
export function logWorksheetRejection(
  route: string,
  code: string,
  context: Record<string, string | number | undefined> = {},
): void {
  const entries = Object.entries(context).filter((entry): entry is [string, string | number] => entry[1] !== undefined);
  console.warn(`[worksheet] ${route} rejected code=${code}${entries.map(([key, value]) => ` ${key}=${value}`).join("")}`);
}
