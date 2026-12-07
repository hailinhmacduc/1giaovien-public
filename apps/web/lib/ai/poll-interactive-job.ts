export class InteractiveAiRequestError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "InteractiveAiRequestError";
  }
}

const POLL_INTERVAL_MS = 1_500;
const POLL_TIMEOUT_MS = 6 * 60 * 1_000;
const MAX_POLL_BACKOFF_MS = 15_000;

/**
 * Performs a mutation once. Legacy synchronous endpoints return their 200 JSON
 * unchanged; queued endpoints return 202 and are polled without replaying the
 * original mutation.
 */
export async function requestQueuedAi<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetchInteractiveAi(url, init);
  const payload = await responsePayload(response);
  if (response.status === 200) return completedResult<T>(payload);
  if (response.status !== 202) throw new InteractiveAiRequestError(publicErrorCode(payload));

  const statusUrl = queuedStatusUrl(payload, url);
  const expiresAt = Date.now() + POLL_TIMEOUT_MS;
  let waitMs = POLL_INTERVAL_MS;
  while (true) {
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) throw new InteractiveAiRequestError("ai_timeout");
    await delay(Math.min(waitMs, remainingMs));
    if (Date.now() >= expiresAt) throw new InteractiveAiRequestError("ai_timeout");

    let statusResponse: Response;
    try {
      statusResponse = await fetch(statusUrl, { method: "GET", credentials: "same-origin" });
    } catch {
      waitMs = nextPollBackoff(waitMs);
      continue;
    }
    const statusPayload = await responsePayload(statusResponse);
    if (statusResponse.status === 202) {
      waitMs = POLL_INTERVAL_MS;
      continue;
    }
    if (statusResponse.status === 429 || statusResponse.status >= 500) {
      waitMs = nextPollBackoff(waitMs);
      continue;
    }
    if (statusResponse.status !== 200) throw new InteractiveAiRequestError(publicErrorCode(statusPayload));
    if (isRecord(statusPayload) && statusPayload.status === "failed") {
      throw new InteractiveAiRequestError(publicErrorCode(statusPayload));
    }
    return completedResult<T>(statusPayload);
  }
}

function nextPollBackoff(currentMs: number): number {
  return Math.min(Math.max(POLL_INTERVAL_MS, currentMs * 2), MAX_POLL_BACKOFF_MS);
}

async function fetchInteractiveAi(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new InteractiveAiRequestError("ai_unavailable");
  }
}

async function responsePayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function queuedStatusUrl(payload: unknown, mutationUrl: string): string {
  if (!isRecord(payload) || typeof payload.statusUrl !== "string") {
    throw new InteractiveAiRequestError("invalid_interactive_ai_response");
  }
  const origin = typeof window === "undefined"
    ? new URL(mutationUrl, "http://localhost").origin
    : window.location.origin;
  let resolved: URL;
  try {
    resolved = new URL(payload.statusUrl, origin);
  } catch {
    throw new InteractiveAiRequestError("invalid_interactive_ai_response");
  }
  if (resolved.origin !== origin || !resolved.pathname.startsWith("/api/ai-jobs/")) {
    throw new InteractiveAiRequestError("invalid_interactive_ai_response");
  }
  return resolved.toString();
}

function completedResult<T>(payload: unknown): T {
  if (isRecord(payload) && payload.status === "failed") {
    throw new InteractiveAiRequestError(publicErrorCode(payload));
  }
  if (isRecord(payload) && payload.status === "completed" && "result" in payload) {
    return payload.result as T;
  }
  return payload as T;
}

function publicErrorCode(payload: unknown): string {
  if (!isRecord(payload)) return "ai_unavailable";
  const direct = typeof payload.error === "string" ? payload.error : undefined;
  const nested = isRecord(payload.error) && typeof payload.error.code === "string" ? payload.error.code : undefined;
  const code = direct ?? nested;
  // Billing branches answer with UPPER_SNAKE codes (QUOTA_EXHAUSTED, ...); dropping
  // them here is what made a quota block look like an AI outage.
  return code && /^[A-Za-z][A-Za-z0-9_]{2,63}$/u.test(code) ? code.toLowerCase() : "ai_unavailable";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
