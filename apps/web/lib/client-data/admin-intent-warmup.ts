const ENDPOINTS = new Map([
  ["/admin", "/api/admin/summary?surface=overview"],
  ["/admin/traffic", "/api/admin/summary?surface=traffic"],
  ["/admin/activity", "/api/admin/summary?surface=activity"],
  ["/admin/store", "/api/admin/store/items"],
  ["/admin/announcements", "/api/admin/announcements"],
]);
const INTENT_DELAY_MS = 120;
const ADMISSION_WINDOW_MS = 1_000;
const SUCCESS_TTL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_ACTIVE = 2;
const MAX_ADMISSIONS = 2;

type Read = { controller: AbortController; timer: ReturnType<typeof setTimeout> };
type Connection = { saveData?: boolean; effectiveType?: string };

/** One rail lifetime. Only timestamps/control handles survive a read, never Admin DTOs.
 * Each GET and destination render still performs its own fresh server authorization.
 */
export function createAdminIntentWarmup() {
  let disposed = false;
  let pending: { href: string; timer: ReturnType<typeof setTimeout> } | undefined;
  let admissions: number[] = [];
  const active = new Map<string, Read>();
  const lastAttempt = new Map<string, number>();
  const successes = new Map<string, number>();

  function allowed(href: string): boolean {
    if (disposed || !ENDPOINTS.has(href) || window.location.pathname === href || document.visibilityState !== "visible") return false;
    const connection = (navigator as Navigator & { connection?: Connection }).connection;
    return !connection?.saveData && connection?.effectiveType !== "slow-2g" && connection?.effectiveType !== "2g";
  }

  function cancel(href?: string) {
    if (pending && (!href || pending.href === href)) {
      clearTimeout(pending.timer);
      pending = undefined;
    }
  }

  function finish(href: string, read: Read) {
    clearTimeout(read.timer);
    if (active.get(href) === read) active.delete(href);
  }

  function admit(href: string) {
    if (!allowed(href)) return;
    const now = Date.now();
    admissions = admissions.filter((time) => now - time < ADMISSION_WINDOW_MS);
    if (active.has(href) || active.size >= MAX_ACTIVE || admissions.length >= MAX_ADMISSIONS
      || now - (lastAttempt.get(href) ?? -Infinity) < ADMISSION_WINDOW_MS
      || now - (successes.get(href) ?? -Infinity) < SUCCESS_TTL_MS) return;
    admissions.push(now);
    lastAttempt.set(href, now);
    const controller = new AbortController();
    const read: Read = {
      controller,
      timer: setTimeout(() => { finish(href, read); controller.abort(); }, REQUEST_TIMEOUT_MS),
    };
    active.set(href, read);
    void (async () => {
      try {
        const response = await fetch(ENDPOINTS.get(href)!, { method: "GET", cache: "no-store", credentials: "same-origin", signal: controller.signal });
        // The server read cache is warm once headers arrive. Do not parse/retain its DTO.
        await response.body?.cancel();
        if (response.ok && !disposed && !controller.signal.aborted && active.get(href) === read) successes.set(href, Date.now());
      } catch {
        // Speculation is optional; a fresh intent can retry after its admission window.
      } finally {
        finish(href, read);
      }
    })();
  }

  return {
    request(href: string, immediate = false) {
      if (!immediate && pending?.href === href) return;
      cancel();
      if (!allowed(href)) return;
      if (immediate) admit(href);
      else pending = { href, timer: setTimeout(() => { pending = undefined; admit(href); }, INTENT_DELAY_MS) };
    },
    cancel,
    dispose() {
      disposed = true;
      cancel();
      for (const [href, read] of active) { finish(href, read); read.controller.abort(); }
      lastAttempt.clear();
      successes.clear();
      admissions = [];
    },
  };
}
