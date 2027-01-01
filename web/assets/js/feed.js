/**
 * Real-time streamer wallet trade feed and chain switcher.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { $, esc, chainLabel, toast, displayChains, chainBadges } from "./utils.js";
import { fmtNum, ago, tokenLabel, tokenText, tokenUnknown } from "./format.js";
import { ldCacheGet, ldCacheSet, ldGet, ldFail, ldSet } from "./api.js";
import { renderTokenBar } from "./tokenbar.js";
import { swOpen, swBuild, swRoot, SW } from "./swap/index.js";

export function feedChainsFor(s) {
  const out = [];
  if (s.wallets.solana.length || s.chains.includes("solana")) out.push("solana");
  if (s.wallets.evm.length) {
    if (s.platform === "spark" && s.chains.includes("bnb") && !s.chains.includes("base")) out.push("bnb");
    else {
      out.push("base");
      out.push("bnb");
    }
  }
  return out.length ? out : ["solana"];
}
export function renderFeedChains(s) {
  const chains = feedChainsFor(s);
  $("feedChains").innerHTML =
    chains.length > 1
      ? chains
          .map(
            (c) =>
              '<button class="f-tab' +
              (c === state.feedChain ? " is-active" : "") +
              '" data-chain="' +
              c +
              '" role="tab"><i class="cdot c-' +
              c +
              '"></i>' +
              chainLabel(c) +
              "</button>"
          )
          .join("")
      : "";
  const ws = state.feedChain === "solana" ? s.wallets.solana : s.wallets.evm;
  $("feedWallets").innerHTML = ws
    .slice(0, 2)
    .map((w) => fullWalletHtml(s, state.feedChain, w))
    .join("");
}

export function fullWalletHtml(s, chain, w, extraLinks) {
  const scanner =
    chain === "solana"
      ? ["Solscan", "https://solscan.io/account/" + w]
      : chain === "bnb"
        ? ["BscScan", "https://bscscan.com/address/" + w]
        : ["Basescan", "https://basescan.org/address/" + w];
  const links = [scanner].concat((extraLinks || []).filter((l) => l[0] !== scanner[0]));
  const label = chain === "evm" ? "EVM" : chainLabel(chain);
  const chips = chain === "evm" ? displayChains(s).filter((c) => c !== "solana") : [chain];
  return (
    '<div class="full-wallet"><div class="full-wallet-head"><strong>' +
    esc(s.name) +
    " · " +
    esc(label) +
    " wallet</strong>" +
    chainBadges(chips) +
    "</div>" +
    '<div class="full-wallet-addr">' +
    esc(w) +
    "</div>" +
    '<div class="full-wallet-actions"><button class="wallet-action" data-copy-wallet="' +
    esc(w) +
    '"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>Copy</button>' +
    links
      .map(
        ([n, u]) =>
          '<a class="wallet-action" href="' +
          esc(u) +
          '" target="_blank" rel="noopener">' +
          esc(n) +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></a>'
      )
      .join("") +
    "</div></div>"
  );
}

export function feedLoadingHtml() {
  return (
    '<div class="feed-loading-wrap" role="status" aria-busy="true" aria-label="Loading trades">' +
    '<div class="feed-section">Recent activity</div>' +
    '<div class="feed-loading">' +
    '<span class="feed-spinner" aria-hidden="true"></span>' +
    '<span class="feed-loading-text">Loading trades</span>' +
    "</div></div>"
  );
}

export function feedLoading() {
  $("feedList").innerHTML = feedLoadingHtml();
  ldSet("feed", "", "");
}

const feedMemory = new Map();
const feedRequests = new Map();
let warmStarted = false;

function feedUrl(id, chain) {
  return C.api + "?action=trades&feed=1&id=" + encodeURIComponent(id) + "&chain=" + chain;
}
const FEED_CACHE_MS = 120000;
const d1Stored = new Map();

function latestFeedTime(j, chain) {
  if (!j || !Array.isArray(j.trades)) return 0;
  const selected = j.trades.filter((t) => !chain || t.chain === chain);
  const list = selected.length ? selected : j.trades;
  return list.reduce((latest, t) => Math.max(latest, Number(t.time) || 0), 0);
}
function newerFeed(incoming, candidates, chain) {
  if (!incoming || incoming.error || !Array.isArray(incoming.trades)) {
    const fallback = candidates.filter((c) => c && Array.isArray(c.trades) && c.trades.length && !c.error);
    if (!fallback.length) return incoming;
  }
  let best = incoming;
  for (const c of candidates) {
    if (!c || c.error || !Array.isArray(c.trades) || !c.trades.length) continue;
    if (!best || best.error || !Array.isArray(best.trades) || latestFeedTime(c, chain) > latestFeedTime(best, chain)) {
      best = c;
    }
  }
  return best;
}
async function phpFallback(url) {
  const q = new URLSearchParams(url.split("?")[1] || "");
  let data;
  try {
    data = await ldGet(url + "&fresh=1");
  } catch (e) {
    const cached = cachedFeed(url);
    const stored = d1Stored.get(url);
    const best = newerFeed(null, [cached, stored], q.get("chain"));
    if (best) return best;
    throw e;
  }
  // Recheck D1 after the slower live lookup in case the collector finished meanwhile.
  let current = null;
  if (C.d1Api) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      const r = await fetch(
        C.d1Api +
          "/streamer/" +
          encodeURIComponent(q.get("id") || "") +
          "/feed?chain=" +
          encodeURIComponent(q.get("chain") || "solana") +
          "&compare=1",
        { cache: "no-store", signal: ctrl.signal }
      ).finally(() => clearTimeout(timer));
      if (r.ok) current = await r.json();
    } catch {}
  }
  return newerFeed(data, [cachedFeed(url), d1Stored.get(url), current], q.get("chain"));
}
function usableCache(j) {
  return !!(j && j.feedVersion === 2 && Array.isArray(j.trades) && !j.error);
}
function cachedFeed(url) {
  const m = feedMemory.get(url);
  if (m) {
    const age = Date.now() - m.at;
    if (age >= 0 && age < FEED_CACHE_MS && usableCache(m.data)) return m.data;
    feedMemory.delete(url);
  }
  const stored = ldCacheGet(url, FEED_CACHE_MS);
  return usableCache(stored) ? stored : null;
}
async function getD1Feed(url) {
  if (!C.d1Api) return null;
  const q = new URLSearchParams(url.split("?")[1] || "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const r = await fetch(
      C.d1Api +
        "/streamer/" +
        encodeURIComponent(q.get("id") || "") +
        "/feed?chain=" +
        encodeURIComponent(q.get("chain") || "solana") +
        "&compare=1",
      { cache: "no-store", signal: ctrl.signal }
    );
    if (!r.ok) return null;
    const j = await r.json();
    if (j && j.fresh === false && Array.isArray(j.trades) && !j.error) d1Stored.set(url, j);
    return j && j.fresh === true && Array.isArray(j.trades) && !j.error ? j : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
function fetchFeed(url, preload = false) {
  if (feedRequests.has(url)) return feedRequests.get(url);
  const p = (async () => {
    let j = await getD1Feed(url);
    if (!j) {
      // D1 started a background refresh. A preload can wait for that refresh;
      // the selected streamer gets current data without displaying an older feed.
      if (preload && C.d1Api) return null;
      j = await phpFallback(url);
    }
    if (j && !j.error) {
      j = { ...j, feedVersion: 2 };
      feedMemory.set(url, { at: Date.now(), data: j });
      ldCacheSet(url, j);
    }
    return j;
  })().finally(() => feedRequests.delete(url));
  feedRequests.set(url, p);
  return p;
}
async function fetchSelectedFeed(url) {
  const pending = feedRequests.get(url);
  if (!pending) return fetchFeed(url);
  const j = await pending;
  if (j) return j;
  // The preload found no current D1 data; load current trades through the fallback.
  const current = await feedRequests.get(url);
  if (current) return current;
  let fallback = phpFallback(url).then((data) => {
    if (data && !data.error) {
      data = { ...data, feedVersion: 2 };
      feedMemory.set(url, { at: Date.now(), data });
      ldCacheSet(url, data);
    }
    return data;
  });
  fallback = fallback.finally(() => {
    if (feedRequests.get(url) === fallback) feedRequests.delete(url);
  });
  feedRequests.set(url, fallback);
  return fallback;
}
function defaultFeedChain(s) {
  const chains = feedChainsFor(s);
  if (state.chain !== "all" && chains.includes(state.chain)) return state.chain;
  if (s.platform === "spark" && s.defaultChain) {
    const rows = (state.overview && (state.overview.pnl || state.overview.streamers)) || [];
    const row = Array.isArray(rows) ? rows.find((r) => r && (r.id === s.id || r.streamerId === s.id)) : null;
    const latest = (row && row.lastToken && row.lastToken.chain) || s.defaultChain;
    if (chains.includes(latest)) return latest;
  }
  return chains[0] || "solana";
}
function prefetchFeed(s, chain = defaultFeedChain(s)) {
  if (!s) return Promise.resolve();
  const url = feedUrl(s.id, chain);
  const m = feedMemory.get(url);
  if (m && Date.now() - m.at < 60000) return Promise.resolve();
  if (feedRequests.has(url)) return feedRequests.get(url);
  return fetchFeed(url, true).catch(() => null);
}
async function warmLiveFeeds() {
  if (navigator.connection && navigator.connection.saveData) return;
  warmStarted = true;
  const live = state.streamers.filter((s) => s.live && s.id !== state.selected).slice(0, 8);
  let next = 0;
  const run = async () => {
    while (next < live.length && !document.hidden) {
      const s = live[next++];
      await prefetchFeed(s);
    }
  };
  await Promise.all([run(), run(), run()]);
}
setInterval(() => {
  if (warmStarted && !document.hidden) warmLiveFeeds();
}, 60000);
function prefetchFromEvent(e) {
  const el = e.target && e.target.closest ? e.target.closest(".s-item[data-id], [data-m-story]") : null;
  if (!el) return;
  const id = el.dataset.id || el.dataset.mStory;
  const s = state.streamers.find((x) => x.id === id);
  if (s) prefetchFeed(s);
}
document.addEventListener("pointerover", prefetchFromEvent, { passive: true });
document.addEventListener("pointerdown", prefetchFromEvent, { passive: true });

let feedReq = 0;
let feedPending = null;
export async function loadTrades(silent) {
  const s = state.streamers.find((x) => x.id === state.selected);
  if (!s) return;
  const room = s.id + ":" + state.feedChain;
  // A background poll must not cancel the first load of a newly selected streamer.
  if (silent && feedPending === room) return;
  const my = ++feedReq;
  if (!state.feedSession || state.feedSession.room !== room || !silent)
    state.feedSession = { room, initialized: false, seen: new Set(), live: new Set() };
  const session = state.feedSession;
  const url = C.api + "?action=trades&feed=1&id=" + encodeURIComponent(s.id) + "&chain=" + state.feedChain;
  const applyFeed = (j, cached = false) => {
    const trades = (j.trades || []).map((t) => ({ ...t }));
    const key = (t) => t.chain + "|" + t.tx + "|" + t.mint + "|" + t.side;
    trades.forEach((t) => {
      const k = key(t);
      if (session.initialized && !session.seen.has(k) && state.feedSession === session) {
        // Only transactions newer than the initial snapshot count as live.
        if (t.time >= (session.started || 0) - 60) {
          session.live.add(k);
          t._new = true;
        }
      }
      if (session.live.has(k)) t._live = true;
      session.seen.add(k);
      state.seen.add(t.tx);
    });
    if (!cached && !session.initialized && !j.error) {
      session.initialized = true;
      session.started = Math.floor(Date.now() / 1000);
    }
    trades.sort((a, b) => Number(!!b._live) - Number(!!a._live) || b.time - a.time);
    state.trades = trades;
    if (!cached && !(j && false)) state.feedLoading = false;
    if (!cached) $("feedStatus").innerHTML = j.error ? "" : '<i class="ok"></i>Live';
    if (j.fallback && trades.length) {
      const fc = (j.lastBuy || trades[0]).chain;
      const fw = fc === "solana" ? s.wallets.solana : s.wallets.evm;
      if (fw && fw.length)
        $("feedWallets").innerHTML = fw
          .slice(0, 2)
          .map((w) => fullWalletHtml(s, fc, w))
          .join("");
    }
    renderFeed(j);
    const lastBuy = j.lastBuy || trades.filter((t) => t.side === "buy").sort((a, b) => b.time - a.time)[0];
    if (!SW.feedSeenFor || SW.feedSeenFor !== room) {
      if (!state.tokenPicked && lastBuy) {
        state.current = lastBuy;
        renderTokenBar();
      }
    }
    if (lastBuy || trades.length) SW.feedSeenFor = room;
    if (!cached) SW.feedReadyFor = s.id;
    if (!state.current && (lastBuy || trades.length)) {
      state.current = lastBuy || trades[0];
      renderTokenBar();
    } else if (state.current && !state.tokenPicked && lastBuy) {
      const newestLiveBuy = trades.find((t) => t._live && t.side === "buy");
      if (state.current.side !== "buy") {
        state.current = lastBuy;
        renderTokenBar();
      } else if (newestLiveBuy && newestLiveBuy.time > state.current.time) {
        state.current = newestLiveBuy;
        renderTokenBar();
      }
    }
    if (!state.current) {
      if (!cached) state.feedLoading = false;
      renderTokenBar();
      if (!cached && !SW.token && !SW.busy) {
        ldSet("feed", "", "");
        swBuild();
      }
    }
  };
  if (!silent) {
    const cached = cachedFeed(url);
    if (cached) {
      $("feedStatus").innerHTML = "";
      applyFeed(cached, true);
      ldSet("feed", "", "");
    } else {
      state.trades = [];
      feedLoading();
    }
  }
  feedPending = room;
  try {
    let j = await fetchSelectedFeed(url);
    if (my !== feedReq) return;
    feedPending = null;
    if (state.trades.length && !$("feedList").querySelector(".feed-loading-wrap") && state.feedRenderedRoom === room) {
      const shown = {
        trades: state.trades,
        lastBuy: state.trades.find((t) => t.side === "buy") || null,
        chain: state.feedChain,
        error: null,
        fallback: state.trades.some((t) => t.chain !== state.feedChain),
      };
      j = newerFeed(j, [shown], state.feedChain);
    }
    if (j.error && state.trades.length && (silent || cachedFeed(url))) throw new Error(j.error);
    applyFeed(j);
    ldSet("feed", "", "");
    if (!warmStarted) setTimeout(warmLiveFeeds, 800);
    if (!state.current) SW && swRoot() && (swRoot().innerHTML.includes("ld-swap") ? swBuild() : null);
  } catch (e) {
    if (my !== feedReq) return;
    feedPending = null;
    ldSet("feed", "", "");
    if (state.trades.length) {
      document.querySelectorAll("#feedList > .ld-error").forEach((x) => x.remove());
      $("feedList").insertAdjacentHTML(
        "afterbegin",
        ldFail("Could not refresh trades.", "feed", () => loadTrades())
      );
      return;
    }
    $("feedList").innerHTML = ldFail("Could not load trades.", "feed", () => loadTrades());
    if (!state.current && !SW.busy) swBuild();
  }
}
export function renderFeed(j) {
  state.feedRenderedRoom = state.selected + ":" + state.feedChain;
  const s = state.streamers.find((x) => x.id === state.selected);
  if (!s.wallets.solana.length && !s.wallets.evm.length) {
    $("feedList").innerHTML = '<div class="feed-empty">No public wallet linked for this streamer.</div>';
    return;
  }
  if (!state.trades.length) {
    $("feedList").innerHTML =
      j && j.error
        ? ldFail("Could not load trades.", "feed", () => loadTrades())
        : '<div class="feed-empty">No swaps found for this streamer\'s wallets.</div>';
    if ($("retryFeed")) $("retryFeed").onclick = () => loadTrades();
    return;
  }
  const row = (t, i) => {
    const sideCls = t.side === "buy" ? "side-buy" : t.side === "sell" ? "side-sell" : "side-swap";
    const quote = t.quoteAmount != null && t.quoteSymbol ? fmtNum(t.quoteAmount) + " " + esc(t.quoteSymbol) : "";
    const icon = t.icon
      ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
      : esc(tokenText(t).slice(0, 2));
    return (
      '<div class="trade' +
      (t._new ? " is-new feed-enter" : "") +
      '" data-i="' +
      i +
      '">' +
      '<span class="t-icon"><span class="token-icon">' +
      icon +
      '</span><i class="cdot c-' +
      t.chain +
      '"></i></span>' +
      '<span class="t-main"><span class="t-line"><span class="t-side ' +
      sideCls +
      '">' +
      esc(t.side) +
      '</span><span class="t-sym">' +
      esc(tokenLabel(t)) +
      "</span></span>" +
      '<span class="t-sub t-trade-sub"><span class="t-time">' +
      ago(t.time) +
      '</span><span class="t-sub-rest"> · ' +
      fmtNum(t.amount) +
      (quote ? " · " + quote : "") +
      ' · <a href="' +
      esc(t.txUrl) +
      '" target="_blank" rel="noopener">Tx</a></span></span></span>' +
      '<span class="t-actions"><button class="btn btn-buy btn-sm" data-act="buy" data-i="' +
      i +
      '">Buy</button><button class="btn btn-sell btn-sm" data-act="sell" data-i="' +
      i +
      '">Sell</button></span>' +
      "</div>"
    );
  };
  const live = [],
    recent = [];
  state.trades.forEach((t, i) => (t._live ? live : recent).push(row(t, i)));
  const quiet = noStreamTradesNote(s);
  $("feedList").innerHTML =
    (live.length ? '<div class="feed-section">Live</div>' + live.join("") : "") +
    (recent.length || quiet ? '<div class="feed-section">Recent activity</div>' + quiet + recent.join("") : "");
  state.trades.forEach((t) => {
    t._new = false;
  });
}

// Live streamers with no trades from their public wallets since the stream began get a quiet note.
function noStreamTradesNote(s) {
  if (!s || !s.live || !state.trades.length) return "";
  const now = Math.floor(Date.now() / 1000);
  const start =
    Number(s.startedAt) || (s.liveChannel && s.liveChannel.platform === "twitch" ? Number(s.lastLive) || 0 : 0);
  const since = start && start < now ? start : now - 6 * 3600;
  const newest = Math.max(...state.trades.map((t) => Number(t.time) || 0));
  if (newest >= since) return "";
  return '<div class="feed-quiet">No onchain trades from public wallets this stream yet</div>';
}
