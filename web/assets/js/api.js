/**
 * Shared loading state manager and stale-while-revalidate localStorage cache.
 */
import { $, esc } from "./utils.js";
import { state } from "./state.js";

export const LD = { sections: new Map(), progress: null, ovStart: 0 };
const ldPrefix = "copylive.data.v1:";
export function ldCacheGet(key, maxAge = 7 * 86400000) {
  try {
    const v = JSON.parse(localStorage.getItem(ldPrefix + key) || "null");
    return v && Date.now() - v.at < maxAge ? v.data : null;
  } catch (e) {
    return null;
  }
}
export function ldCacheSet(key, data) {
  try {
    localStorage.setItem(ldPrefix + key, JSON.stringify({ at: Date.now(), data }));
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(ldPrefix)) keys.push(k);
    }
    if (keys.length > 40) {
      keys.sort((a, b) => {
        try {
          return JSON.parse(localStorage.getItem(a)).at - JSON.parse(localStorage.getItem(b)).at;
        } catch (e) {
          return 0;
        }
      });
      keys.slice(0, keys.length - 40).forEach((k) => localStorage.removeItem(k));
    }
  } catch (e) {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(ldPrefix)) keys.push(k);
      }
      keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
    } catch (_) {}
  }
}
export async function ldGet(url) {
  const r = await fetch(url, { cache: "no-store" });
  let j;
  try {
    j = await r.json();
  } catch (e) {
    throw new Error("Invalid server response");
  }
  if (!r.ok) throw new Error(j.error || "Request failed");
  if (!j || typeof j !== "object") throw new Error("Invalid server response");
  if (!j.error) ldCacheSet(url, j);
  return j;
}
export function ldLabel(text) {
  return (
    '<span class="ld-label" aria-label="' + esc(text) + '"><span class="ld-spin" aria-hidden="true"></span></span>'
  );
}
export function ldRows(kind = "streamers", n = 5) {
  const rich = kind === "streamers" || kind === "pnl" || kind === "trending";
  return (
    '<div class="ld-list ld-' +
    kind +
    '" role="status" aria-busy="true" aria-label="Loading">' +
    Array.from(
      { length: n },
      (_, i) =>
        '<div class="ld-row"><span class="skel ld-avatar"></span><span class="ld-lines"><span class="skel ld-line" style="width:' +
        [62, 48, 70, 55][i % 4] +
        '%"></span><span class="skel ld-line short"></span>' +
        (rich
          ? '<span class="skel ld-line tiny"></span><span class="ld-metrics"><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span></span>'
          : "") +
        "</span>" +
        (rich ? "" : '<span class="ld-values"><span class="skel"></span><span class="skel"></span></span>') +
        "</div>"
    ).join("") +
    "</div>"
  );
}
export function ldError(text, key) {
  return (
    '<div class="ld-error" role="alert"><span class="ld-error-icon" aria-hidden="true">!</span><span class="ld-error-text">' +
    esc(text) +
    '</span><button class="btn btn-ghost btn-sm" data-ld-retry="' +
    esc(key) +
    '">Retry</button></div>'
  );
}
const ldRetries = new Map();
export function ldFail(text, key, fn) {
  ldRetries.set(key, fn);
  return ldError(text, key);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ld-retry]");
  if (!b) return;
  const fn = ldRetries.get(b.dataset.ldRetry);
  if (fn) fn();
});
export function ldSet(key, header, text, options = {}) {
  if (!text) {
    const old = LD.sections.get(key);
    if (old && old.el) old.el.remove();
    LD.sections.delete(key);
    return;
  }
  let st = LD.sections.get(key);
  if (!st) {
    st = { start: Date.now(), el: null };
    LD.sections.set(key, st);
  }
  st.header = header;
  st.text = text;
  st.options = options;
  ldPaint(key, st);
}
export function ldResolve(header) {
  return typeof header === "function" ? header() : typeof header === "string" ? document.querySelector(header) : header;
}
export function ldPaint(key, st) {
  const h = ldResolve(st.header);
  if (!h) return;
  if (!st.el) {
    st.el = document.createElement("span");
    st.el.className = "ld-status";
    st.el.setAttribute("role", "status");
    st.el.dataset.ld = key;
  }
  if (st.el.parentElement !== h) {
    const title = h.querySelector(":scope > .panel-title, :scope > .hl-title");
    if (title) title.appendChild(st.el);
    else h.appendChild(st.el);
  }
  const overviewData = st.options.overview && state.overview && !state.overview.error;
  const hasData =
    overviewData &&
    (key === "recap"
      ? !!(state.overview.recap && state.overview.recap.length)
      : !document.querySelector("#playlist .ld-list") ||
        !!(state.overview.pnl && state.overview.pnl.some((r) => r.status === "ok" || r.status === "partial_history")));
  const background = st.text.startsWith("Updating") || hasData;
  const html = background
    ? '<span class="ld-label" aria-label="Updating"><span class="ld-dot" aria-hidden="true"></span></span>'
    : ldLabel(st.text);
  if (st.el._html !== html) {
    st.el.innerHTML = html;
    st.el._html = html;
  }
}
export function ldOverviewActive() {
  return !state.loaded
    ? false
    : state.overviewLoading ||
        (!state.overview && !state.overviewFailed) ||
        !!(state.overview && state.overview.pending > 0);
}
export function ldSync() {
  if (!state.loaded) {
    if (state.streamersFailed) ldSet("side", ".side-head", "");
    else ldSet("side", ".side-head", "Loading streamers…");
  } else if (ldOverviewActive() && !(state.overview && state.overview.error)) {
    const label =
      state.side === "pnl"
        ? "Loading PnL…"
        : state.side === "trending"
          ? "Loading trending tokens…"
          : "Loading streamer stats…";
    ldSet("side", ".side-head", state.overview ? (state.overview.pending > 0 ? label : "Updating stats…") : label, {
      overview: true,
    });
  } else ldSet("side", ".side-head", "");
  const recapHead = document.querySelector(".hl-recap .hl-head");
  if (
    recapHead &&
    (!state.loaded || ldOverviewActive()) &&
    !state.streamersFailed &&
    !(state.overview && state.overview.error)
  ) {
    ldSet(
      "recap",
      ".hl-recap .hl-head",
      state.overview && !state.overview.pending ? "Updating recap…" : "Loading recap…",
      { overview: true }
    );
  } else ldSet("recap", "", "");
  for (const [key, st] of LD.sections) ldPaint(key, st);
}
setInterval(() => {
  ldSync();
  const ovBusy = state.overviewLoading || (state.overview && state.overview.pending > 0);
  if (!ovBusy) LD.ovStart = 0;
  else if (!LD.ovStart) LD.ovStart = Date.now();
}, 1000);
