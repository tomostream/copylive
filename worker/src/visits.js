/**
 * Visitor tracking for the cron gate. Last-visit time lives in KV (consistent across colos).
 * Writes are throttled to at most one per 5 minutes per isolate, and skipped when KV already
 * holds a visit newer than 5 minutes, so steady traffic costs about 12 KV writes/hour at most.
 */
const IDLE_SECONDS = 600; // cron runs only if a visitor came within the last 10 minutes
const WRITE_GAP = 300;

let localSeen = 0; // last visit this isolate knows about
let localWritten = 0;

export async function noteVisit(env) {
  const now = Math.floor(Date.now() / 1000);
  const idleBefore = !localSeen || now - localSeen > IDLE_SECONDS;
  localSeen = now;
  if (!env.STATE) return { catchUp: false };
  if (now - localWritten < WRITE_GAP) return { catchUp: false };
  localWritten = now;
  try {
    const stored = Number((await env.STATE.get("last_visit")) || 0);
    const wasIdle = !stored || now - stored > IDLE_SECONDS;
    if (now - stored >= WRITE_GAP) await env.STATE.put("last_visit", String(now));
    if (stored > localSeen - 1) localSeen = Math.max(localSeen, stored);
    return { catchUp: wasIdle && idleBefore, idleSeconds: stored ? now - stored : null };
  } catch (e) {
    console.error("visit note failed", e?.message || String(e));
    return { catchUp: false };
  }
}

export async function recentVisitor(env) {
  if (!env.STATE) return true; // fail open: keep collecting if KV is unavailable
  try {
    const stored = Number((await env.STATE.get("last_visit")) || 0);
    const last = Math.max(stored, localSeen);
    return !!last && Math.floor(Date.now() / 1000) - last <= IDLE_SECONDS;
  } catch {
    return true;
  }
}
