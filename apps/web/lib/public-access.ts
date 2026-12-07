export const PUBLIC_PAUSE_MESSAGE = "1giaovien hiện chỉ dùng nội bộ và tạm dừng thương mại sử dụng.";
export const PUBLIC_PAUSE_QUERY = "tam-dung";

export function isPublicAccessPaused(): boolean {
  return process.env.ONEGIAOVIEN_LANDING_ONLY === "true";
}
