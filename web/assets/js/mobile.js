/**
 * Mobile native-app flow (<= 768px): stories carousel, segmented stage tabs
 * (Trades / Token / Info), bottom navigation bar (Live / Streamers / PnL / Trending),
 * and wallet/chain synchronization. Desktop (> 768px) is untouched.
 */
import { state } from "./state.js";
import { $, esc, avatarHtml, chainBadges, displayChains, platformName, toast } from "./utils.js";
import { fmtViewers, ago } from "./format.js";
import { sorted, renderPlaylist, renderSidebar, loadOverview, isFollowed, toggleFollow } from "./streamers.js";
import { selectStreamer } from "./player.js";
import { feedChainsFor, renderFeedChains, loadTrades } from "./feed.js";
import { openWalletModal, openProfile } from "./wallet.js";

const mq = window.matchMedia("(max-width: 768px)");
let currentView = "live";
let currentSub = "trades";

function isMobile() {
  return mq.matches;
}

function setView(view) {
  currentView = view;
  document.body.dataset.mView = view;
  document.querySelectorAll(".m-nav-btn").forEach((b) => {
    const active = b.dataset.mNav === view;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-current", active ? "page" : "false");
  });

  if (view === "streamers" || view === "pnl" || view === "trending") {
    state.side = view;
    renderSidebar();
    if (view !== "streamers" && !state.overview) loadOverview();
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function setSubTab(sub) {
  currentSub = sub;
  document.body.dataset.mSub = sub;
  document.querySelectorAll(".m-subtab").forEach((b) => {
    const active = b.dataset.mSubtab === sub;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-selected", String(active));
  });
  if (sub === "info") renderMobileInfo();
}

/** Render the horizontal streamer stories carousel (live first, then by lastLive). */
export function renderMobileStories() {
  const host = $("mobileStories");
  if (!host) return;
  if (!state.streamers.length) {
    host.innerHTML = Array.from(
      { length: 7 },
      () => '<div class="ms-skel"><div class="skel ms-skel-c"></div><div class="skel ms-skel-t"></div></div>'
    ).join("");
    return;
  }

  const ordered = sorted(state.streamers);
  host.innerHTML = ordered
    .slice(0, 30)
    .map((s) => {
      const active = s.id === state.selected ? " is-active" : "";
      const live = s.live ? " is-live" : "";
      const badge =
        s.live && s.viewers != null ? '<span class="ms-viewers">' + esc(fmtViewers(s.viewers)) + "</span>" : "";
      return (
        '<button type="button" class="ms-item' +
        live +
        active +
        '" data-m-story="' +
        esc(s.id) +
        '" aria-label="Watch ' +
        esc(s.name) +
        '">' +
        '<span class="ms-ring"><span class="ms-av">' +
        avatarHtml(s) +
        "</span>" +
        badge +
        '</span><span class="ms-name">' +
        esc(s.name) +
        "</span></button>"
      );
    })
    .join("");
}

/** Render the Info sub-tab for the currently selected streamer. */
export function renderMobileInfo() {
  const panel = $("mobileInfoPanel");
  if (!panel) return;
  const s = state.streamers.find((x) => x.id === state.selected);
  if (!s) {
    panel.innerHTML = '<div class="m-info-card"><div class="skel b"></div><div class="skel c"></div></div>';
    return;
  }
  const ch = s.liveChannel || s.channels[0];
  const followed = isFollowed(s.id);
  const subParts = [platformName(ch ? ch.platform : s.platform)];
  if (s.x) subParts.push("@" + s.x);
  if (s.live && s.viewers != null) subParts.push(fmtViewers(s.viewers) + " watching");
  else if (s.lastLive) subParts.push("Last live " + ago(s.lastLive));

  const links = [];
  if (ch && ch.url) {
    links.push(
      '<a class="btn btn-ghost" href="' +
        esc(ch.url) +
        '" target="_blank" rel="noopener">Watch on ' +
        esc(platformName(ch.platform)) +
        "</a>"
    );
  }
  if (s.x) {
    links.push(
      '<a class="btn btn-ghost" href="https://x.com/' +
        esc(s.x) +
        '" target="_blank" rel="noopener">X @' +
        esc(s.x) +
        "</a>"
    );
  }
  links.push('<button type="button" class="btn btn-ghost" data-m-share="' + esc(s.id) + '">Share room</button>');
  links.push(
    '<button type="button" class="btn btn-ghost" data-m-follow="' +
      esc(s.id) +
      '">' +
      (followed ? "Following" : "Follow") +
      "</button>"
  );

  panel.innerHTML =
    '<div class="m-info-card">' +
    '<div class="m-info-top">' +
    '<span class="avatar">' +
    avatarHtml(s) +
    "</span>" +
    '<div><div style="font-weight:600;font-size:15px">' +
    esc(s.name) +
    "</div>" +
    '<div style="font-size:12px;color:var(--muted)">' +
    esc(subParts.join(" · ")) +
    "</div></div>" +
    "</div>" +
    (s.title ? '<div class="m-info-title">' + esc(s.title) + "</div>" : "") +
    '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
    chainBadges(displayChains(s)) +
    "</div>" +
    '<div class="m-info-links">' +
    links.join("") +
    "</div>" +
    '<a class="btn btn-primary m-info-profile-btn" href="#/s/' +
    esc(s.id) +
    '">Open full profile &amp; PnL chart</a>' +
    "</div>";
}

function syncMobileWalletBtn() {
  const btn = $("mobileWalletBtn");
  if (!btn) return;
  const connected = Boolean(state.wallets.solana || state.wallets.evm || state.wallet);
  const dot = btn.querySelector(".m-wallet-dot");
  if (dot) dot.hidden = !connected;
  btn.setAttribute("aria-label", connected ? "Open wallet profile" : "Connect wallet");
}

function syncMobileChains() {
  document.querySelectorAll(".m-chain-pill").forEach((b) => {
    const active = b.dataset.mChain === state.chain;
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

/** Initialize all mobile-only UI elements and event bindings. */
export function initMobile() {
  document.body.dataset.mView = currentView;
  document.body.dataset.mSub = currentSub;

  const walletBtn = $("mobileWalletBtn");
  if (walletBtn) {
    walletBtn.addEventListener("click", () => {
      const connected = Boolean(state.wallets.solana || state.wallets.evm || state.wallet);
      if (connected) openProfile();
      else openWalletModal();
    });
  }

  const stories = $("mobileStories");
  if (stories) {
    stories.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-story]");
      if (!b) return;
      selectStreamer(b.dataset.mStory);
      renderMobileStories();
      renderMobileInfo();
    });
  }

  const subtabs = $("mobileStageTabs");
  if (subtabs) {
    subtabs.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-subtab]");
      if (!b) return;
      setSubTab(b.dataset.mSubtab);
    });
  }

  const infoPanel = $("mobileInfoPanel");
  if (infoPanel) {
    infoPanel.addEventListener("click", (e) => {
      const fl = e.target.closest("[data-m-follow]");
      if (fl) {
        toggleFollow(fl.dataset.mFollow);
        renderMobileInfo();
        return;
      }
      const sh = e.target.closest("[data-m-share]");
      if (sh) {
        const shareUrl = location.origin + "/?s=" + encodeURIComponent(sh.dataset.mShare);
        if (navigator.share) navigator.share({ title: "CopyLive", url: shareUrl }).catch(() => {});
        else if (navigator.clipboard)
          navigator.clipboard.writeText(shareUrl).then(() => toast("Link copied", "success"));
      }
    });
  }

  const nav = $("mobileBottomNav");
  if (nav) {
    nav.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-nav]");
      if (!b) return;
      if (document.body.classList.contains("page-open")) location.hash = "";
      setView(b.dataset.mNav);
    });
  }

  const chainBar = $("mobileChainBar");
  if (chainBar) {
    chainBar.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m-chain]");
      if (!b) return;
      state.chain = b.dataset.mChain;
      document.querySelectorAll(".chain-tab").forEach((x) => {
        const active = x.dataset.chain === state.chain;
        x.classList.toggle("is-active", active);
        x.setAttribute("aria-selected", String(active));
      });
      syncMobileChains();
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
  }

  // When tapping a streamer in Streamers/PnL/Trending on mobile, jump back to Live
  $("playlist").addEventListener("click", (e) => {
    if (!isMobile()) return;
    if (e.target.closest("[data-follow]") || e.target.closest("[data-period]")) return;
    const item = e.target.closest(".s-item");
    if (item && currentView !== "live") {
      setView("live");
      setTimeout(() => {
        renderMobileStories();
        renderMobileInfo();
      }, 50);
    }
  });

  // Keep stories & info synced whenever streamers or wallets update
  document.addEventListener("copylive:wallet", syncMobileWalletBtn);
  document.addEventListener("copylive:follows", renderMobileInfo);
  new MutationObserver(() => {
    if (isMobile()) {
      renderMobileStories();
      if (currentSub === "info") renderMobileInfo();
    }
  }).observe($("playlist"), { childList: true });

  renderMobileStories();
  syncMobileWalletBtn();
  syncMobileChains();
}
