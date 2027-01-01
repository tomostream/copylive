/**
 * Frugal shared state: poll timestamps, incremental cursors and short-lived results live in the
 * Cache API (no D1 writes). D1 write health is tracked per isolate and probed cheaply.
 */

const BASE = "https://copylive-state.internal/";

export async function cacheGet(key) {
  try {
    const r = await caches.default.match(BASE + key);
    if (!r) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export async function cachePut(key, value, ttlSec = 86400) {
  try {
    await caches.default.put(
      BASE + key,
      new Response(JSON.stringify(value), {
        headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + Math.max(60, ttlSec) },
      })
    );
  } catch {}
}

const health = { blocked: false, checkedAt: 0 };

export function isWriteLimitError(e) {
  const m = String(e?.message || e || "").toLowerCase();
  return (
    m.includes("exceeded d1") ||
    m.includes("daily row write limit") ||
    m.includes("write limit") ||
    m.includes("free tier")
  );
}

export function markWriteError(e) {
  if (isWriteLimitError(e)) {
    health.blocked = true;
    health.checkedAt = Date.now();
  }
}

export function markWriteOk() {
  health.blocked = false;
  health.checkedAt = Date.now();
}

export function writesBlocked() {
  return health.blocked;
}

/** Run a D1 write; on the daily-limit error, flag writes as blocked instead of throwing. */
export async function tryWrite(fn) {
  try {
    const r = await fn();
    if (health.blocked) markWriteOk();
    return { ok: true, result: r };
  } catch (e) {
    markWriteError(e);
    if (!isWriteLimitError(e)) console.error("D1 write failed", e?.message || String(e));
    return { ok: false, error: e };
  }
}
