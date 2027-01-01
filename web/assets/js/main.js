/**
 * CopyLive application entry point: wires global UI events, initializes modules,
 * and starts live streamer and trade polling.
 */
import { C } from "./config.js";
import { state, store, DEFAULT_SETTINGS, getSettings, recordCopyTrade, txLink } from "./state.js";
import { $, esc, short, chainLabel, toast, avatarHtml, chainBadges, displayChains, platformName } from "./utils.js";
import { fmtNum, fmtUsd, ago, usd, pnlClass, winText, tokenLabel, tokenText } from "./format.js";
import { ldRows, ldLabel, ldFail, ldSet, ldGet, ldCacheGet, ldSync } from "./api.js";
import {
  isFollowed,
  toggleFollow,
  starHtml,
  sorted,
  renderPlaylist,
  renderSidebar,
  loadStreamers,
  loadOverview,
  retryOverview,
} from "./streamers.js";
import { selectStreamer, showPanel, initTheaterMode } from "./player.js";
import { feedChainsFor, renderFeedChains, fullWalletHtml, loadTrades } from "./feed.js";
import { renderTokenBar, initTooltips } from "./tokenbar.js";
import {
  walletIcon,
  openWalletModal,
  disconnectWallet,
  ensureEvmChain,
  connectWallet,
  openProfile,
  initWalletDiscovery,
} from "./wallet.js";
import { SW, swInit, swOpen, swPreload, openSolSwap, openEvmSwap, tradeAction } from "./swap/index.js";
import { openSubmitModal, initSubmitModal } from "./submit.js";
import { initProfile } from "./profile.js";
import { initMobile } from "./mobile.js";

// Expose public bridge for profile module and diagnostics
window.COPYLIVE = {
  openSubmitModal,
  walletIcon,
  ldRows,
  ldLabel,
  ldFail,
  ldSet,
  ldGet,
  ldCacheGet,
  ldSync,
  retryOverview,
  fullWalletHtml,
  usd,
  pnlClass,
  winText,
  tokenLabel,
  tokenText,
  state,
  openSolSwap,
  getSettings,
  DEFAULT_SETTINGS,
  recordCopyTrade,
  txLink,
  openWalletModal,
  disconnectWallet,
  ensureEvmChain,
  connectWallet,
  toast,
  store,
  esc,
  short,
  ago,
  fmtNum,
  fmtUsd,
  avatarHtml,
  chainBadges,
  displayChains,
  chainLabel,
  platformName,
  selectStreamer,
  tradeAction,
  isFollowed,
  toggleFollow,
  starHtml,
  renderSidebar,
  loadOverview,
  showPanel,
  openEvmSwap,
};

// Sidebar & filter events
$("playlist").addEventListener("click", (e) => {
  const period = e.target.closest("[data-period]");
  if (period) {
    state[period.dataset.period] = period.dataset.value;
    renderSidebar();
    $("playlist").scrollTop = 0;
    return;
  }
  const st = e.target.closest("[data-follow]");
  if (st) {
    e.stopPropagation();
    toggleFollow(st.dataset.follow);
    return;
  }
  const tb = e.target.closest("[data-trend-buy]");
  const ti = e.target.closest("[data-trend]");
  if (tb || ti) {
    const t = ($("playlist")._trend || [])[+(tb || ti).dataset[tb ? "trendBuy" : "trend"]];
    if (t)
      tradeAction(
        { chain: t.chain, mint: t.mint, symbol: t.symbol, icon: t.icon, side: "buy", time: t.lastBuy },
        "buy"
      );
    return;
  }
  const b = e.target.closest(".s-item");
  if (b) selectStreamer(b.dataset.id);
});

$("playlist").addEventListener("keydown", (e) => {
  const st = e.target.closest("[data-follow]");
  if (st && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    toggleFollow(st.dataset.follow);
  }
});

document.querySelector(".side-tabs").addEventListener("click", (e) => {
  const b = e.target.closest(".side-tab");
  if (!b) return;
  state.side = b.dataset.side;
  renderSidebar();
  if (state.side !== "streamers" && !state.overview) loadOverview();
});

$("followFilter").onclick = () => {
  state.followOnly = !state.followOnly;
  renderSidebar();
};

$("searchInput").addEventListener("input", (e) => {
  state.q = e.target.value.trim().toLowerCase();
  renderPlaylist();
});

document.querySelector(".chain-tabs").addEventListener("click", (e) => {
  const b = e.target.closest(".chain-tab");
  if (!b) return;
  state.chain = b.dataset.chain;
  document.querySelectorAll(".chain-tab").forEach((x) => {
    x.classList.toggle("is-active", x === b);
    x.setAttribute("aria-selected", x === b);
  });
  renderPlaylist();
  const s = state.streamers.find((x) => x.id === state.selected);
  if (s && state.chain !== "all" && feedChainsFor(s).includes(state.chain) && state.feedChain !== state.chain) {
    state.feedChain = state.chain;
    state.current = null;
    state.seen = new Set();
    renderFeedChains(s);
    loadTrades();
  }
});

$("feedChains").addEventListener("click", (e) => {
  const b = e.target.closest(".f-tab");
  if (!b) return;
  state.feedChain = b.dataset.chain;
  state.current = null;
  state.seen = new Set();
  const s = state.streamers.find((x) => x.id === state.selected);
  renderFeedChains(s);
  renderTokenBar();
  loadTrades();
});

$("feedList").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]");
  if (b) {
    tradeAction(state.trades[+b.dataset.i], b.dataset.act);
    return;
  }
  const row = e.target.closest(".trade");
  if (row && !e.target.closest("a")) {
    const t = state.trades[+row.dataset.i];
    if (!t) return;
    state.tokenPicked = true;
    state.current = t;
    if (!SW.busy) {
      SW.explicitSelection = false;
      SW.room = state.selected;
    }
    renderTokenBar();
    if (window.innerWidth > 900) {
      swOpen(t, "buy", true);
    } else {
      SW.explicitSelection = true;
      SW.room = state.selected;
    }
  }
});

$("copyMint").onclick = () => {
  if (state.current) {
    navigator.clipboard?.writeText(state.current.mint);
    toast("Token address copied", "success");
  }
};

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy-wallet]");
  if (!b) return;
  if (navigator.clipboard) {
    navigator.clipboard.writeText(b.dataset.copyWallet).then(
      () => toast("Address copied", "success"),
      () => toast("Could not copy address", "error")
    );
  } else {
    toast("Could not copy address", "error");
  }
});

$("connectBtn").onclick = () => openWalletModal();
$("walletChip").onclick = openProfile;
document.querySelectorAll("[data-close]").forEach((el) =>
  el.addEventListener("click", () => {
    el.parentElement.hidden = true;
  })
);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.querySelectorAll(".modal,.sheet").forEach((m) => (m.hidden = true));
});
document.querySelectorAll(".m-tab").forEach((b) => b.addEventListener("click", () => showPanel(b.dataset.panel)));

// Initial playlist skeleton
if ($("playlistSkel")) {
  $("playlist").innerHTML = Array.from(
    { length: 9 },
    () =>
      '<div class="skel-row"><div class="skel a"></div><div><div class="skel b"></div><div class="skel c"></div></div></div>'
  ).join("");
}

// Initialize modules
initTooltips();
initWalletDiscovery();
initSubmitModal();
initProfile();
initTheaterMode();
initMobile();
swInit();
showPanel("stage");

// Bootstrap data
const initialStreamer = new URLSearchParams(location.search).get("s");
const cachedStreamers = ldCacheGet(C.api + "?action=streamers");
let initialPick = initialStreamer;
if (cachedStreamers && Array.isArray(cachedStreamers.streamers)) {
  const ordered = sorted(cachedStreamers.streamers);
  const found =
    cachedStreamers.streamers.find((x) => x.id === initialStreamer) || ordered.find((x) => x.live) || ordered[0];
  initialPick = found ? found.id : initialStreamer;
}
swPreload(initialPick || store.get("copylive.lastStreamer", null), !!initialStreamer);
loadStreamers();
setInterval(loadStreamers, C.refresh.liveMs);
setInterval(() => loadTrades(true), C.refresh.tradesMs);
setInterval(() => {
  document.querySelectorAll("#feedList .trade").forEach((row) => {
    const t = state.trades[+row.dataset.i];
    const sub = row.querySelector(".t-sub");
    if (!t || !sub) return;
    for (const n of sub.childNodes) {
      if (n.nodeType === 3 && /ago/.test(n.textContent)) {
        n.textContent = n.textContent.replace(/\d+[smhd] ago/, ago(t.time));
      }
    }
  });
  if (state.current) renderTokenBar();
}, 15000);

setTimeout(() => loadOverview(), 0);
setInterval(() => {
  if (state.overview) loadOverview();
}, 180000);
