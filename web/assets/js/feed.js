/**
 * Real-time streamer wallet trade feed and chain switcher.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { $, esc, short, chainLabel, toast, displayChains, chainBadges } from "./utils.js";
import { fmtNum, ago, tokenLabel, tokenText, tokenUnknown } from "./format.js";
import { ldCacheGet, ldCacheSet, ldGet, ldRows, ldFail, ldSet } from "./api.js";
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

export function feedSkeleton() {
  $("feedList").innerHTML = ldRows("trades", 6);
  ldSet("feed", ".feed-head", "Loading trades…");
}
let feedReq = 0;
export async function loadTrades(silent) {
  const s = state.streamers.find((x) => x.id === state.selected);
  if (!s) return;
  const my = ++feedReq;
  const room = s.id + ":" + state.feedChain;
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
    const cached = ldCacheGet(url);
    if (cached && Array.isArray(cached.trades) && !cached.error) {
      $("feedStatus").innerHTML = "";
      applyFeed(cached, true);
      ldSet("feed", ".feed-head", "Updating trades…");
    } else feedSkeleton();
  }
  try {
    const j = await ldGet(url);
    if (my !== feedReq) return;
    if (
      j.error &&
      ((silent && state.trades.length) || (ldCacheGet(url) && ldCacheGet(url).trades && ldCacheGet(url).trades.length))
    )
      throw new Error(j.error);
    applyFeed(j);
    ldSet("feed", "", "");
    if (!state.current) SW && swRoot() && (swRoot().innerHTML.includes("ld-swap") ? swBuild() : null);
  } catch (e) {
    if (my !== feedReq) return;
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
