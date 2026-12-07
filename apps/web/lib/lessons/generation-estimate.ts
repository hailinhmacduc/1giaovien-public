export type GenerationStage = "queued" | "retrieving" | "planning" | "generating" | "validating" | "completed";

export interface GenerationEstimate {
  label: string;
  overdue: boolean;
  minRemainingMinutes: number;
  maxRemainingMinutes: number;
}

const STAGE_ESTIMATES: Record<Exclude<GenerationStage, "completed">, Omit<GenerationEstimate, "overdue">> = {
  queued: { label: "Dự kiến còn khoảng 4–7 phút", minRemainingMinutes: 4, maxRemainingMinutes: 7 },
  retrieving: { label: "Dự kiến còn khoảng 4–6 phút", minRemainingMinutes: 4, maxRemainingMinutes: 6 },
  planning: { label: "Dự kiến còn khoảng 3–5 phút", minRemainingMinutes: 3, maxRemainingMinutes: 5 },
  generating: { label: "Dự kiến còn khoảng 2–4 phút", minRemainingMinutes: 2, maxRemainingMinutes: 4 },
  validating: { label: "Dự kiến còn tối đa 2 phút", minRemainingMinutes: 0, maxRemainingMinutes: 2 },
};

const COMPLETED_ESTIMATE: GenerationEstimate = {
  label: "Đã hoàn tất",
  overdue: false,
  minRemainingMinutes: 0,
  maxRemainingMinutes: 0,
};

const OVERRUN_LABEL = "AI đang rà soát thêm nội dung — tiến trình vẫn hoạt động.";

function elapsedMilliseconds(timestamp: string | undefined, now: Date): number {
  if (!timestamp) return 0;
  const value = Date.parse(timestamp);
  const current = now.getTime();
  if (!Number.isFinite(value) || !Number.isFinite(current) || value > current) return 0;
  return Math.max(0, current - value);
}

/**
 * Keeps a valid server timestamp, otherwise captures the time this confirmed
 * job/stage was first observed. Callers retain the returned value for that
 * job/stage so malformed or future server clocks still produce advancing time.
 */
export function timestampAtObservation(timestamp: string | undefined, observedAt: Date): string {
  const observed = observedAt.getTime();
  const value = timestamp ? Date.parse(timestamp) : Number.NaN;
  if (timestamp && Number.isFinite(value) && Number.isFinite(observed) && value <= observed) return timestamp;
  return observedAt.toISOString();
}

export function estimateGeneration(stage: GenerationStage, stageUpdatedAt: string | undefined, now: Date): GenerationEstimate {
  if (stage === "completed") return COMPLETED_ESTIMATE;

  const contract = STAGE_ESTIMATES[stage];
  const overdue = elapsedMilliseconds(stageUpdatedAt, now) > contract.maxRemainingMinutes * 60_000;
  return {
    ...contract,
    label: overdue ? OVERRUN_LABEL : contract.label,
    overdue,
  };
}

export function formatElapsed(createdAt: string | undefined, now: Date): string {
  const elapsedSeconds = Math.floor(elapsedMilliseconds(createdAt, now) / 1_000);
  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = String(elapsedSeconds % 60).padStart(2, "0");
  return `${minutes} phút ${seconds} giây`;
}
