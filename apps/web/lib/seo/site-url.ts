/** Không đặt biến thì dùng domain production; dấu gạch chéo cuối bị cắt để URL ghép không bị đúp. */
export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "https://1giaovien.example").replace(/\/+$/, "");
}
