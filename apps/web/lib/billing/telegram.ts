import "server-only";

export interface PaidOrderTelegramInput {
  invoiceNumber: string;
  amount: number;
  currency: string;
  providerEventId: string;
  providerTransactionId: string | null;
  paidAt: string | null;
  description: string | null;
}

export type TelegramNotificationResult =
  | { sent: true }
  | { sent: false; reason: "NOT_CONFIGURED" };

function configuredValue(name: string): string | null {
  const value = process.env[name]?.trim();
  return value || null;
}

function formatDate(value: string | null): string {
  if (!value) return "không rõ";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return "không rõ";

  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.day || !values.month || !values.year || !values.hour || !values.minute || !values.second) return "không rõ";
  return `${values.day}/${values.month}/${values.year}, ${values.hour}:${values.minute}:${values.second}`;
}

function extractPlan(description: string | null): string {
  if (!description) return "Không rõ";
  const [prefix, plan] = description.split(/\s*[-–—]\s*/, 2);
  if (prefix?.trim().toLocaleUpperCase("vi-VN") !== "1GIAOVIEN") return "Không rõ";
  return plan?.trim() || "Không rõ";
}

export function format1GiaoVienPaidOrderMessage(input: PaidOrderTelegramInput): string {
  const formattedAmount = new Intl.NumberFormat("vi-VN").format(input.amount);
  return [
    "✅ ĐƠN HÀNG MỚI!",
    `👉 Số tiền: ${formattedAmount} ${input.currency.toUpperCase()}`,
    "--------",
    `- Đơn hàng: ${input.invoiceNumber}`,
    `- Gói: ${extractPlan(input.description)}`,
    `- Thời gian: ${formatDate(input.paidAt)}`,
  ].join("\n");
}

export async function notify1GiaoVienPaidOrder(input: PaidOrderTelegramInput): Promise<TelegramNotificationResult> {
  const token = configuredValue("TELEGRAM_1GV_BOT_TOKEN");
  const chatId = configuredValue("TELEGRAM_1GV_CHAT_ID");
  if (!token || !chatId) return { sent: false, reason: "NOT_CONFIGURED" };

  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: format1GiaoVienPaidOrderMessage(input),
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const accepted = body && typeof body === "object" && "ok" in body && body.ok === true;
  if (!response.ok || !accepted) throw new Error("Telegram notification failed");
  return { sent: true };
}
