const HEARTBEAT_KEY = "ops:worker:heartbeat";
const HEARTBEAT_TTL_SECONDS = 60;
const DEFAULT_INTERVAL_MS = 15_000;

export type WorkerHeartbeatMetadata = {
  now?: () => Date;
  intervalMs?: number;
  releaseSha: string;
  profile: string;
  listenerCount: number;
};

type RedisLike = {
  set(key: string, value: string, mode: "EX", seconds: number): Promise<unknown>;
  get?: (key: string) => Promise<string | null>;
  del?: (key: string) => Promise<unknown>;
  eval?: (script: string, numKeys: number, ...args: string[]) => Promise<unknown>;
};

type HeartbeatPayload = {
  at: string;
  profile: string;
  releaseSha: string;
  listenerCount: number;
};

function safeMetadata(metadata: WorkerHeartbeatMetadata, now: () => Date): HeartbeatPayload {
  const releaseSha = /^[A-Za-z0-9._-]{7,128}$/u.test(metadata.releaseSha) ? metadata.releaseSha : "unknown";
  const profile = metadata.profile.trim().slice(0, 32) || "all";
  const listenerCount = Number.isInteger(metadata.listenerCount) ? Math.max(0, Math.min(32, metadata.listenerCount)) : 0;
  return { at: now().toISOString(), profile, releaseSha, listenerCount };
}

export function startWorkerHeartbeat(
  connection: RedisLike,
  metadata: WorkerHeartbeatMetadata,
): { flush(): Promise<void>; close(): Promise<void> } {
  const now = metadata.now ?? (() => new Date());
  const intervalMs = Math.max(1_000, Math.min(300_000, metadata.intervalMs ?? DEFAULT_INTERVAL_MS));
  let closed = false;
  let ownedValue: string | undefined;

  async function flush(): Promise<void> {
    if (closed) return;
    const value = JSON.stringify(safeMetadata(metadata, now));
    try {
      await connection.set(HEARTBEAT_KEY, value, "EX", HEARTBEAT_TTL_SECONDS);
      ownedValue = value;
    } catch {
      console.error("worker_heartbeat_write_failed");
    }
  }

  const timer = setInterval(() => {
    void flush();
  }, intervalMs);
  timer.unref?.();

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    const value = ownedValue;
    ownedValue = undefined;
    if (!value) return;
    try {
      if (connection.eval) {
        await connection.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, HEARTBEAT_KEY, value);
      } else if (connection.get && connection.del && (await connection.get(HEARTBEAT_KEY)) === value) {
        await connection.del(HEARTBEAT_KEY);
      }
    } catch {
      console.error("worker_heartbeat_write_failed");
    }
  }

  return { flush, close };
}

export const workerHeartbeatConstants = {
  key: HEARTBEAT_KEY,
  ttlSeconds: HEARTBEAT_TTL_SECONDS,
  intervalMs: DEFAULT_INTERVAL_MS,
};
