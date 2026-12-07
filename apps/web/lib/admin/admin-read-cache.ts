import "server-only";

type Namespace = "accounts" | "analytics" | "store";
type Entry = { promise: Promise<unknown>; expiresAt: number; namespace: Namespace };
const entries = new Map<string, Entry>();
const MAX_ENTRIES = 200;
const TTL_MS = 15_000;

/** Only read-only DTOs AFTER fresh authorization. Never use for access decisions or plaintext codes. */
export function cacheAdminRead<T>(namespace: Namespace, actorId: string, filters: readonly unknown[], read: () => Promise<T>): Promise<T> {
  const key = JSON.stringify([namespace, actorId, ...filters]);
  const now = Date.now();
  const existing = entries.get(key);
  if (existing && existing.expiresAt > now) return existing.promise as Promise<T>;
  for (const [candidate, entry] of entries) if (entry.expiresAt <= now) entries.delete(candidate);
  while (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  const entry: Entry = { namespace, expiresAt: now + TTL_MS, promise: Promise.resolve().then(read) };
  entries.set(key, entry);
  entry.promise = entry.promise.catch((error: unknown) => {
    if (entries.get(key) === entry) entries.delete(key);
    throw error;
  });
  // Completion never writes back: invalidation during a pending read stays effective.
  return entry.promise as Promise<T>;
}

export function invalidateAdminReads(namespace?: Namespace) {
  for (const [key, entry] of entries) if (!namespace || entry.namespace === namespace) entries.delete(key);
}
