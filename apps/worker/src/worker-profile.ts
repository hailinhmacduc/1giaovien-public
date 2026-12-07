import { QUEUE, type QueueName } from "@soanday/domain";

export const WORKER_PROFILES = [
  "all",
  "fast",
  "authoring",
  "media",
  "render",
  "textbook",
] as const;

export type WorkerProfile = (typeof WORKER_PROFILES)[number];

const QUEUES_BY_PROFILE: Record<WorkerProfile, readonly QueueName[]> = {
  all: [
    QUEUE.generate,
    QUEUE.suggest,
    QUEUE.lessonRewrite,
    QUEUE.interactiveFast,
    QUEUE.interactiveAuthoring,
    QUEUE.quality,
    QUEUE.render,
    QUEUE.derivative,
    QUEUE.worksheet,
    QUEUE.worksheetExport,
    QUEUE.textbookIngest,
    QUEUE.textbookChunk,
    QUEUE.textbookPrepare,
    QUEUE.textbookCertify,
    QUEUE.slideIntake,
    QUEUE.slideCanvas,
    QUEUE.preschoolGenerate,
    QUEUE.examExtract,
    QUEUE.examGenerate,
    QUEUE.examAuthor,
  ],
  fast: [QUEUE.suggest, QUEUE.interactiveFast],
  authoring: [QUEUE.generate, QUEUE.lessonRewrite, QUEUE.worksheet, QUEUE.interactiveAuthoring, QUEUE.slideIntake, QUEUE.slideCanvas, QUEUE.preschoolGenerate],
  // Đề kiểm tra cũng là học liệu sinh ra từ tài liệu, nên đi cùng nhóm media.
  media: [QUEUE.derivative, QUEUE.examExtract, QUEUE.examGenerate, QUEUE.examAuthor],
  render: [QUEUE.quality, QUEUE.render, QUEUE.worksheetExport],
  textbook: [
    QUEUE.textbookIngest,
    QUEUE.textbookChunk,
    QUEUE.textbookPrepare,
    QUEUE.textbookCertify,
  ],
};

/** Defaults legacy deployments to `all`, but rejects every explicit typo. */
export function parseWorkerProfile(value: string | undefined): WorkerProfile {
  if (value === undefined || value === "") return "all";
  if ((WORKER_PROFILES as readonly string[]).includes(value)) return value as WorkerProfile;
  throw new Error(`invalid WORKER_PROFILE '${value}'`);
}

export function queueNamesForProfile(profile: WorkerProfile): QueueName[] {
  return [...QUEUES_BY_PROFILE[profile]];
}

export function profileStartsTextbookReconcilers(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "textbook";
}

export function profileStartsBillingReconciler(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}

export function profileStartsAccountPurgeReconciler(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}

export function profileStartsLessonRewriteDispatcher(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}

export function profileStartsPreschoolReconciler(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}

export function profileStartsSlideIntakeCleanup(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}

/**
 * Hai vòng lặp Zalo (nhận mã kết nối, gửi bản tin sáng) phải chạy ở ĐÚNG MỘT
 * tiến trình trong toàn hệ thống.
 *
 * Không phải để cho gọn: Zalo cho phép đúng một `getUpdates` đang treo tại một
 * thời điểm, hai poller cùng lúc sẽ tranh nhau và nhận lỗi 409 — mà vì Zalo
 * không xếp hàng tin nhắn cũ, mọi tin rơi vào lúc tranh chấp là mất vĩnh viễn.
 * Vòng lặp bản tin sáng cũng vậy: `last_digest_sent_on` là chốt chống gửi
 * trùng, hai bản sao đọc cùng lúc sẽ cùng thấy "chưa gửi" và gửi hai lần.
 *
 * Hệ quả khi triển khai: KHÔNG được chạy đồng thời một worker hồ sơ `all` và
 * một worker hồ sơ `authoring` — đúng một trong hai.
 */
export function profileStartsZaloReconcilers(profile: WorkerProfile): boolean {
  return profile === "all" || profile === "authoring";
}
