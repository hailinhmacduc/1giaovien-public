interface WorksheetPollBody<T> {
  worksheet?: { status?: string; last_error_code?: string | null };
  revision?: { revision_no?: number; document?: T | null } | null;
}

export interface WorksheetPollOptions {
  maxAttempts?: number;
  intervalMs?: number;
  fetcher?: typeof fetch;
  wait?: (milliseconds: number) => Promise<void>;
}

export async function pollWorksheetDocument<T>(
  worksheetId: string,
  options: WorksheetPollOptions = {},
): Promise<{ revisionNo: number; document: T }> {
  const maxAttempts = options.maxAttempts ?? 180;
  const intervalMs = options.intervalMs ?? 1_000;
  const fetcher = options.fetcher ?? fetch;
  const wait = options.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await wait(intervalMs);
    const detail = await fetcher(`/api/worksheets/${encodeURIComponent(worksheetId)}?view=teacher`);
    if (!detail.ok) throw new Error("poll_failed");
    const body = await detail.json() as WorksheetPollBody<T>;
    if (body.revision?.document) {
      return {
        revisionNo: Number(body.revision.revision_no ?? 1),
        document: body.revision.document,
      };
    }
    if (body.worksheet?.status === "FAILED") {
      // The worker records why it gave up; forwarding the code keeps the banner
      // and the support report specific instead of a blanket failure.
      const code = body.worksheet.last_error_code;
      throw new Error(typeof code === "string" && code.trim() ? code.trim() : "generation_failed");
    }
  }

  throw new Error("timeout");
}
