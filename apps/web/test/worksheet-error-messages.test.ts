import { describe, expect, it } from "vitest";
import { worksheetErrorCode, worksheetErrorMessage } from "../lib/worksheets/error-messages.js";
import { InteractiveAiRequestError } from "../lib/ai/poll-interactive-job.js";

describe("worksheet error messages", () => {
  it("names the cause and keeps the machine code visible for support", () => {
    const message = worksheetErrorMessage("plan", new InteractiveAiRequestError("source_invalid"));
    expect(message).toContain("Không tạo được kế hoạch phiếu học tập");
    expect(message).toContain("thiếu mục tiêu");
    expect(message).toContain("(mã lỗi: source_invalid)");
  });

  it("separates a quota block from an AI outage instead of showing one banner for both", () => {
    const quota = worksheetErrorMessage("plan", new InteractiveAiRequestError("quota_exhausted"));
    const outage = worksheetErrorMessage("plan", new InteractiveAiRequestError("ai_unavailable"));
    expect(quota).toContain("hết lượt");
    expect(quota).toContain("(mã lỗi: quota_exhausted)");
    expect(outage).toContain("Không kết nối được dịch vụ AI");
    expect(quota).not.toBe(outage);
  });

  it("carries the worker failure code recorded on a failed worksheet", () => {
    expect(worksheetErrorMessage("generate", new Error("invalid_worksheet_document")))
      .toBe("Chưa sinh được phiếu (kế hoạch vẫn được giữ lại): AI sinh phiếu sai khuôn mẫu câu hỏi. (mã lỗi: invalid_worksheet_document)");
  });

  it("labels each action so a report says which step failed", () => {
    for (const [action, prefix] of [["rewrite", "Không viết lại được câu hỏi"], ["save", "Chưa lưu được thay đổi"], ["export", "Chưa xuất được file Word"]] as const) {
      expect(worksheetErrorMessage(action, new Error("revision_conflict"))).toContain(prefix);
    }
  });

  it("falls back to a stated unknown code rather than a silent generic message", () => {
    expect(worksheetErrorCode(new Error("Failed to fetch"))).toBe("unknown_error");
    expect(worksheetErrorMessage("plan", null)).toContain("(mã lỗi: unknown_error)");
  });
});
