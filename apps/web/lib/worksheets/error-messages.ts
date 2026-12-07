/**
 * Every worksheet failure used to collapse into one "Vui lòng thử lại" banner,
 * so a user report could not be told apart from a quota block, a bad source or
 * a worker bug. The server already returns a stable machine code on every
 * branch; this maps it to a Vietnamese reason and keeps the raw code visible so
 * a support report can be traced straight to the log line.
 */
export type WorksheetAction = "plan" | "generate" | "rewrite" | "save" | "export";

const ACTION_PREFIX: Record<WorksheetAction, string> = {
  plan: "Không tạo được kế hoạch phiếu học tập",
  generate: "Chưa sinh được phiếu (kế hoạch vẫn được giữ lại)",
  rewrite: "Không viết lại được câu hỏi (các câu khác giữ nguyên)",
  save: "Chưa lưu được thay đổi",
  export: "Chưa xuất được file Word",
};

const REASON: Record<string, string> = {
  // Đăng nhập và gói cước
  unauthorized: "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.",
  subscription_required: "Gói hiện tại chưa gồm tính năng này.",
  subscription_inactive: "Gói đã hết hạn hoặc chưa được kích hoạt.",
  entitlement_disabled: "Tính năng này đang tắt cho tài khoản của bạn.",
  entitlement_demo_only: "Tài khoản dùng thử chỉ được dùng nội dung mẫu.",
  quota_exhausted: "Đã hết lượt trong gói của bạn.",
  quota_not_configured: "Gói của bạn chưa được cấu hình hạn mức cho tính năng này.",
  team_seat_limit: "Nhóm đã hết chỗ.",
  billing_schema_unavailable: "Dịch vụ gói cước đang lỗi.",
  billing_provider_not_configured: "Dịch vụ thanh toán chưa được cấu hình.",
  // Dữ liệu đầu vào
  invalid_input: "Thiết lập phiếu chưa hợp lệ (số câu, thời lượng hoặc mức độ).",
  invalid_json: "Dữ liệu gửi lên không hợp lệ.",
  source_invalid: "Nguồn đã chọn thiếu mục tiêu hoặc nội dung có cấu trúc để AI bám theo.",
  not_found: "Không tìm thấy dữ liệu nguồn (giáo án, bài SGK hoặc phiếu).",
  // Kết quả AI
  blueprint_invalid: "Kế hoạch AI trả về không khớp thiết lập bạn chọn.",
  invalid_ai_output: "AI trả về nội dung sai khuôn mẫu.",
  invalid_worksheet_document: "AI sinh phiếu sai khuôn mẫu câu hỏi.",
  generation_failed: "Máy chủ báo sinh phiếu thất bại.",
  // Đồng thời và chờ đợi
  revision_conflict: "Phiếu vừa được thay đổi ở nơi khác, hãy tải lại trước khi tiếp tục.",
  ai_timeout: "AI xử lý quá lâu; việc này có thể vẫn đang chạy, hãy tải lại sau ít phút.",
  timeout: "Chờ quá lâu mà chưa có kết quả.",
  poll_failed: "Mất kết nối khi chờ kết quả.",
  // Hệ thống
  ai_unavailable: "Không kết nối được dịch vụ AI.",
  invalid_interactive_ai_job: "Yêu cầu gửi sang máy chủ xử lý không hợp lệ (lỗi hệ thống).",
  invalid_interactive_ai_response: "Máy chủ trả về phản hồi không hợp lệ (lỗi hệ thống).",
  internal_error: "Máy chủ gặp lỗi không mong muốn.",
  // Lưu và xuất file
  save_failed: "Máy chủ từ chối bản lưu.",
  export_failed: "Máy chủ từ chối yêu cầu xuất file.",
  export_conflict: "Phiếu vừa thay đổi trong lúc xuất file.",
  export_not_ready: "File chưa được tạo xong.",
  export_timeout: "Xuất file quá lâu.",
};

const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{2,63}$/u;

/** Reads the stable code off an InteractiveAiRequestError, an Error message or a raw string. */
export function worksheetErrorCode(error: unknown): string {
  const carried = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const candidate = typeof carried === "string"
    ? carried
    : error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const trimmed = candidate.trim();
  return CODE_PATTERN.test(trimmed) ? trimmed.toLowerCase() : "unknown_error";
}

export function worksheetErrorMessage(action: WorksheetAction, error: unknown): string {
  const code = worksheetErrorCode(error);
  const reason = REASON[code] ?? "Lỗi chưa xác định.";
  return `${ACTION_PREFIX[action]}: ${reason} (mã lỗi: ${code})`;
}
