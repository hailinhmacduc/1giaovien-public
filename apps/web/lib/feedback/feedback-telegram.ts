import "server-only";
import {
  FEEDBACK_IDEA_KIND_LABELS,
  FEEDBACK_SEVERITY_LABELS,
  type FeedbackIdeaKind,
  type FeedbackKind,
  type FeedbackSeverity,
} from "./feedback-contract.js";

/**
 * Đẩy góp ý mới sang nhóm Telegram của đội ngũ.
 *
 * Bot dùng lại token của bot thông báo đơn hàng (`TELEGRAM_1GV_BOT_TOKEN`) khi
 * không khai riêng, nhưng **chat id thì không có fallback**: góp ý lạc vào
 * nhóm đơn hàng sẽ chôn mất thông báo thanh toán. Thiếu chat id nghĩa là tính
 * năng chưa bật, và service ghi `telegram_status = 'not_configured'` chứ không
 * ném lỗi ra mặt giáo viên.
 */

export interface FeedbackTelegramInput {
  code: string;
  kind: FeedbackKind;
  severity: FeedbackSeverity | null;
  ideaKind: FeedbackIdeaKind | null;
  area: string | null;
  title: string | null;
  body: string;
  contact: string | null;
  pagePath: string | null;
  userAgent: string | null;
  viewport: string | null;
  userName: string | null;
  userEmail: string | null;
  userPlan: string | null;
  attachmentCount: number;
  createdAt: Date;
}

export type FeedbackTelegramResult =
  | { status: "sent"; messageId: number | null }
  | { status: "not_configured" };

export interface FeedbackTelegramPhoto {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
}

/** Telegram cắt tin nhắn ở 4096 ký tự; chừa chỗ cho phần chân tin. */
const TELEGRAM_TEXT_LIMIT = 3500;

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value || null;
}

function formatTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.day}/${values.month}/${values.year}, ${values.hour}:${values.minute}`;
}

/**
 * Rút trình duyệt + hệ điều hành ra khỏi chuỗi User-Agent. Dán nguyên chuỗi
 * vào nhóm chat thì dài ba dòng mà không ai đọc.
 */
export function summarizeUserAgent(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const browser =
    /Edg\/(\d+)/.exec(userAgent)?.[0].replace("Edg/", "Edge ") ??
    /OPR\/(\d+)/.exec(userAgent)?.[0].replace("OPR/", "Opera ") ??
    /Firefox\/(\d+)/.exec(userAgent)?.[0].replace("Firefox/", "Firefox ") ??
    (/Chrome\/(\d+)/.test(userAgent) && !/Edg\//.test(userAgent) && !/OPR\//.test(userAgent)
      ? `Chrome ${/Chrome\/(\d+)/.exec(userAgent)?.[1]}`
      : null) ??
    (/Version\/(\d+).*Safari/.test(userAgent) ? `Safari ${/Version\/(\d+)/.exec(userAgent)?.[1]}` : null);
  const platform = /Android/.test(userAgent)
    ? "Android"
    : /iPhone|iPad|iPod/.test(userAgent)
      ? "iOS"
      : /Mac OS X/.test(userAgent)
        ? "macOS"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Linux/.test(userAgent)
            ? "Linux"
            : null;
  const summary = [browser, platform].filter(Boolean).join(" · ");
  return summary || userAgent.slice(0, 80);
}

function header(input: FeedbackTelegramInput): string {
  if (input.kind === "bug") {
    const severity = input.severity ? ` · ${FEEDBACK_SEVERITY_LABELS[input.severity]}` : "";
    return `GÓP Ý MỚI · BÁO LỖI${severity}`;
  }
  if (input.kind === "idea") {
    const ideaKind = input.ideaKind ? ` · ${FEEDBACK_IDEA_KIND_LABELS[input.ideaKind]}` : "";
    return `GÓP Ý MỚI · ĐỀ XUẤT${ideaKind}`;
  }
  return "GÓP Ý MỚI · GÓP Ý KHÁC";
}

function who(input: FeedbackTelegramInput): string {
  const parts = [input.userName?.trim() || "Chưa đặt tên", input.userEmail ?? "không rõ email"];
  if (input.userPlan) parts.push(`Gói ${input.userPlan}`);
  return `Giáo viên: ${parts.join(" · ")}`;
}

/**
 * Dựng tin nhắn nhóm quản trị nhận được. Mỗi loại góp ý một dạng tin: báo lỗi
 * cần chỗ gặp + thiết bị để lần ra lỗi, đề xuất thì hai dòng đó chỉ làm nhiễu,
 * còn góp ý khác chỉ có người gửi và nội dung.
 */
export function formatFeedbackTelegramMessage(input: FeedbackTelegramInput): string {
  const body = input.body.length > TELEGRAM_TEXT_LIMIT ? `${input.body.slice(0, TELEGRAM_TEXT_LIMIT)}…` : input.body;
  const footer = [
    `Ảnh đính kèm: ${input.attachmentCount}`,
    input.kind === "other" ? null : `Liên hệ lại: ${input.contact ? `${input.contact} (Zalo)` : "Thầy cô không để lại"}`,
    `Mã: ${input.code} · ${formatTime(input.createdAt)}`,
  ].filter((line): line is string => line !== null);

  if (input.kind === "bug") {
    const place = [input.area, input.pagePath ? `(${input.pagePath})` : null].filter(Boolean).join(" ");
    const device = [summarizeUserAgent(input.userAgent), input.viewport].filter(Boolean).join(" · ");
    return [
      header(input),
      "",
      `Tóm tắt: ${input.title ?? ""}`,
      place ? `Chỗ gặp: ${place}` : null,
      who(input),
      device ? `Thiết bị: ${device}` : null,
      "",
      "Mô tả:",
      body,
      "",
      ...footer,
    ].filter((line): line is string => line !== null).join("\n");
  }

  if (input.kind === "idea") {
    return [
      header(input),
      "",
      `Đề xuất: ${input.title ?? ""}`,
      who(input),
      "",
      "Mong muốn:",
      body,
      "",
      ...footer,
    ].join("\n");
  }

  return [header(input), "", who(input), "", body, "", ...footer].join("\n");
}

async function callTelegram(token: string, method: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  // Telegram trả HTTP 200 cho cả lỗi nghiệp vụ, nên phải đọc trường `ok`.
  const accepted = payload && typeof payload === "object" && "ok" in payload && payload.ok === true;
  if (!response.ok || !accepted) {
    const description =
      payload && typeof payload === "object" && "description" in payload && typeof payload.description === "string"
        ? payload.description
        : `HTTP ${response.status}`;
    throw new Error(`Telegram ${method} failed: ${description}`);
  }
  return payload;
}

function messageIdOf(payload: unknown): number | null {
  if (!payload || typeof payload !== "object" || !("result" in payload)) return null;
  const result = (payload as { result: unknown }).result;
  if (!result || typeof result !== "object" || !("message_id" in result)) return null;
  const id = (result as { message_id: unknown }).message_id;
  return typeof id === "number" ? id : null;
}

/**
 * Gửi một góp ý: tin nhắn chữ trước, rồi từng ảnh kèm chú thích là mã góp ý.
 *
 * Ảnh đẩy thẳng bằng multipart thay vì gửi link tới Supabase Storage: bucket
 * `feedback` là riêng tư, link ký có hạn, mà tin nhắn thì nằm lại trong nhóm
 * hàng tháng trời. Một ảnh hỏng không được làm mất cả tin nhắn chữ, nên lỗi ở
 * vòng gửi ảnh chỉ ghi log.
 */
export async function sendFeedbackToTelegram(
  input: FeedbackTelegramInput,
  photos: readonly FeedbackTelegramPhoto[] = [],
): Promise<FeedbackTelegramResult> {
  const token = env("TELEGRAM_FEEDBACK_BOT_TOKEN") ?? env("TELEGRAM_1GV_BOT_TOKEN");
  const chatId = env("TELEGRAM_FEEDBACK_CHAT_ID");
  if (!token || !chatId) return { status: "not_configured" };

  const payload = await callTelegram(token, "sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: formatFeedbackTelegramMessage(input),
      disable_web_page_preview: true,
    }),
  });

  for (const photo of photos) {
    try {
      const form = new FormData();
      form.set("chat_id", chatId);
      form.set("caption", `${input.code} · ${photo.fileName}`);
      form.set("photo", new Blob([new Uint8Array(photo.bytes)], { type: photo.mimeType }), photo.fileName);
      await callTelegram(token, "sendPhoto", { method: "POST", body: form });
    } catch (error) {
      console.error("feedback telegram photo failed", { code: input.code, name: photo.fileName, error });
    }
  }

  return { status: "sent", messageId: messageIdOf(payload) };
}
