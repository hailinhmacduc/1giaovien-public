import { describe, expect, it } from "vitest";
import { pollWorksheetDocument } from "../lib/worksheets/poll-document.js";

const document = {
  version: "1.0",
  metadata: { title: "Phân số – Phiếu học tập", subject: "Toán", grade: 4, worksheet_type: "PRACTICE", target_minutes: 15, variant: null },
  sections: [{ id: "s1", title: "Luyện tập", purpose: "Củng cố", questions: [] }],
  layout: { paper: "A4", target_pages: 1, student_name_field: true, class_field: true, show_vietnamese_ornament: true },
};

describe("worksheet generation polling", () => {
  it("keeps polling beyond the former 30-second window until the worker persists a document", async () => {
    let reads = 0;
    const result = await pollWorksheetDocument<typeof document>("worksheet-1", {
      maxAttempts: 180,
      intervalMs: 1_000,
      wait: async () => undefined,
      fetcher: async () => {
        reads += 1;
        const ready = reads === 62;
        return new Response(JSON.stringify({
          worksheet: { status: ready ? "EDITING" : "GENERATING" },
          revision: { revision_no: ready ? 2 : 1, document: ready ? document : null },
        }), { status: 200 });
      },
    });

    expect(reads).toBe(62);
    expect(result.revisionNo).toBe(2);
    expect(result.document).toEqual(document);
  });

  it("surfaces the recorded worker failure code instead of a generic failure", async () => {
    await expect(pollWorksheetDocument("worksheet-1", {
      wait: async () => undefined,
      fetcher: async () => new Response(JSON.stringify({
        worksheet: { status: "FAILED", last_error_code: "invalid_worksheet_document" },
        revision: { revision_no: 1, document: null },
      }), { status: 200 }),
    })).rejects.toThrow("invalid_worksheet_document");
  });

  it("still reports a failure when the worker recorded no code", async () => {
    await expect(pollWorksheetDocument("worksheet-1", {
      wait: async () => undefined,
      fetcher: async () => new Response(JSON.stringify({
        worksheet: { status: "FAILED" },
        revision: { revision_no: 1, document: null },
      }), { status: 200 }),
    })).rejects.toThrow("generation_failed");
  });

  it("returns a document that was completed before a retry poll", async () => {
    const result = await pollWorksheetDocument<typeof document>("worksheet-1", {
      wait: async () => undefined,
      fetcher: async () => new Response(JSON.stringify({
        worksheet: { status: "EDITING" },
        revision: { revision_no: 2, document },
      }), { status: 200 }),
    });

    expect(result.document).toEqual(document);
  });
});
