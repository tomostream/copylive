/**
 * Streamer registry loading, sorting, filtering, favorites, and sidebar rendering.
 */
import { C } from "./config.js";
import { state, store } from "./state.js";
import { $, esc, toast, avatarHtml, chainBadges, displayChains, platformName } from "./utils.js";
import { fmtViewers, ago } from "./format.js";
import { LD, ldCacheGet, ldCacheSet, ldGet, ldLabel, ldRows, ldFail, ldSet, ldSync } from "./api.js";
import { renderPnl, streamerOpen, streamerTop, streamerEnd, tooltipData, streamerStatsText } from "./pnl.js";
import { renderTrending } from "./trending.js";
import { selectStreamer, renderStageHead, renderPlayer, renderRecap } from "./player.js";
import { feedLoading } from "./feed.js";

export const isFollowed = (id) => state.follows.includes(id);

/** Toggle follow state for a streamer and persist to localStorage. */
export function toggleFollow(id) {
  const s = state.streamers.find((x) => x.id === id);
  if (isFollowed(id)) {
    state.follows = state.follows.filter((x) => x !== id);
    toast("Unfollowed " + (s ? s.name : "streamer"));
  } else {
    state.follows = [...state.follows, id];
    toast("Following " + (s ? s.name : "streamer"), "success");
  }
  store.set("copylive.follows", state.follows);
  renderSidebar();
  document.dispatchEvent(new CustomEvent("copylive:follows"));
}
export const STAR =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
export function starHtml(id) {
  const on = isFollowed(id);
  return (
    '<span class="star' +
    (on ? " is-on" : "") +
    '" role="button" tabindex="0" data-follow="' +
    id +
    '" aria-pressed="' +
    on +
    '" aria-label="' +
    (on ? "Unfollow" : "Follow") +
    '" title="' +
    (on ? "Unfollow" : "Follow") +
    '">' +
    STAR +
    "</span>"
  );
}

export function applyStreamers(j) {
  const prevLive = new Map(state.streamers.map((s) => [s.id, s.live]));
  state.streamers = j.streamers || [];
  state.loaded = true;
  state.streamersFailed = false;
  if (!state.selected) {
    const linked = new URLSearchParams(location.search).get("s");
    const want = linked || store.get("copylive.lastStreamer", null);
    const remembered = state.streamers.find((s) => s.id === want);
    const pick =
      remembered || (linked ? sorted(state.streamers).find((s) => s.live) || sorted(state.streamers)[0] : null);
    if (pick) selectStreamer(pick.id, true);
    else document.body.classList.add("welcome-mode");
  } else {
    const cur = state.streamers.find((s) => s.id === state.selected);
    if (cur) {
      renderStageHead(cur);
      if (prevLive.has(cur.id) && prevLive.get(cur.id) !== cur.live) renderPlayer(cur);
    }
  }
  renderPlaylist();
  document.dispatchEvent(new CustomEvent("copylive:streamers"));
}
export async function loadStreamers() {
  const url = C.api + "?action=streamers";
  state.streamersFailed = false;
  if (!state.loaded) {
    const cachedOv = ldCacheGet(C.api + "?action=overview");
    if (cachedOv && cachedOv.pnl) state.overview = cachedOv;
    const cached = ldCacheGet(url);
    if (cached && cached.streamers && cached.streamers.length) applyStreamers(cached);
    else {
      $("playlist").innerHTML = ldRows("streamers", 6);
      $("stageAvatar").innerHTML = '<span class="skel ld-fill"></span>';
      $("stageName").innerHTML = '<span class="skel ld-name"></span>';
      $("stageSub").innerHTML = '<span class="skel ld-subtitle"></span>';
      $("player").innerHTML =
        '<div class="ld-player">' +
        ldLabel("Loading stream…") +
        '<div class="skel ld-video"></div><div class="ld-strip"><span class="skel"></span><span class="skel"></span><span class="skel"></span></div></div>';
      feedLoading();
    }
  }
  ldSync();
  try {
    const j = await ldGet(url);
    if (!Array.isArray(j.streamers)) throw new Error("Invalid streamer response");
    applyStreamers(j);
  } catch (e) {
    if (!state.loaded) {
      state.streamersFailed = true;
      const retry = () => loadStreamers();
      $("playlist").innerHTML = ldFail("Could not load streamers.", "streamers", retry);
      $("stageName").textContent = "CopyLive";
      $("stageAvatar").innerHTML = "";
      $("stageSub").innerHTML = "";
      $("player").innerHTML = ldFail("Could not load streams.", "streamers-player", retry);
      $("feedList").innerHTML = ldFail("Could not load trades.", "streamers-feed", retry);
      ldSet("feed", "", "");
      document.dispatchEvent(new CustomEvent("copylive:streamers"));
    }
  }
  ldSync();
}
export function sorted(list) {
  const alpha = (a, b) => {
    const an = String(a.name || "").toLowerCase(),
      bn = String(b.name || "").toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    const ai = String(a.id || ""),
      bi = String(b.id || "");
    return ai < bi ? -1 : ai > bi ? 1 : 0;
  };
  const last = (s) => (Number(s.lastLive) > 0 && isFinite(Number(s.lastLive)) ? Number(s.lastLive) : 0);
  return [...list].sort((a, b) => {
    if (!!a.live !== !!b.live) return a.live ? -1 : 1;
    if (a.live && b.live) return (Number(b.viewers) || 0) - (Number(a.viewers) || 0) || alpha(a, b);
    const al = last(a),
      bl = last(b);
    if (!!al !== !!bl) return al ? -1 : 1;
    return bl - al || alpha(a, b);
  });
}
let sidebarOrder = null,
  sidebarLiveKey = "";
export function stableStreamerList(list) {
  const all = state.streamers || [];
  const key = all
    .map((s) => s.id + ":" + (s.live ? "1" : "0"))
    .sort()
    .join("|");
  if (!sidebarOrder || key !== sidebarLiveKey) {
    sidebarOrder = new Map(sorted(all).map((s, i) => [s.id, i]));
    sidebarLiveKey = key;
  }
  return [...list].sort((a, b) => sidebarOrder.get(a.id) - sidebarOrder.get(b.id));
}
export function matchesChain(s, chain) {
  if (chain === "all") return true;
  if (chain === "solana") return s.chains.includes("solana") || s.wallets.solana.length > 0;
  return (
    s.wallets.evm.length > 0 &&
    (s.chains.includes(chain) ||
      s.chains.includes("ethereum") ||
      !s.chains.some((c) => ["base", "bnb", "ethereum"].includes(c)))
  );
}

// ---------- playlist ----------
export function renderPlaylist() {
  renderSidebar();
}
export function baseList() {
  return state.streamers.filter(
    (s) =>
      matchesChain(s, state.chain) &&
      (!state.q || (s.name + " " + s.x).toLowerCase().includes(state.q)) &&
      (!state.followOnly || isFollowed(s.id))
  );
}
export function pinFollowed(list) {
  if (!state.followOnly) return list;
  return [...list.filter((s) => isFollowed(s.id)), ...list.filter((s) => !isFollowed(s.id))];
}
export function renderSidebar() {
  const liveN = state.streamers.filter((s) => s.live).length;
  $("liveCount").querySelector("span").textContent = liveN + " live";
  document.querySelectorAll(".side-tab").forEach((b) => {
    const on = b.dataset.side === state.side;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", on);
  });
  const fb = $("followFilter");
  fb.classList.toggle("is-on", state.followOnly);
  fb.setAttribute("aria-pressed", state.followOnly);
  fb.hidden = state.side === "trending";
  $("searchInput").parentElement.hidden = state.side === "trending";
  if (!state.loaded) {
    if (!state.streamersFailed) $("playlist").innerHTML = ldRows(state.side, 6);
    ldSync();
    return;
  }
  queueMicrotask(ldSync);
  if (state.side === "pnl") return renderPnl();
  if (state.side === "trending") return renderTrending();
  const list = pinFollowed(stableStreamerList(baseList()));
  $("sideTitle").textContent = "Streamers";
  if (!list.length) {
    $("playlist").innerHTML =
      '<div class="feed-empty">' +
      (state.followOnly
        ? "You are not following any streamers yet. Tap the star next to a streamer to follow."
        : "No streamers match.") +
      "</div>";
    return;
  }
  $("playlist").innerHTML = list
    .map((s) => {
      const r = ovRow(s.id);
      return (
        streamerOpen(s, "") +
        streamerTop(s, "", "") +
        streamerEnd().replace(
          "</span></button>",
          tooltipData(streamerStatsText(r, r && r.windows ? r.windows["7d"] : null, "7d")) + "</span></button>"
        )
      );
    })
    .join("");
}
let ovFailures = 0;
export async function loadOverview(force) {
  if (state.overviewLoading) return;
  clearTimeout(state.ovTimer);
  state.overviewLoading = true;
  state.overviewFailed = false;
  if (!LD.ovStart) LD.ovStart = Date.now();
  ldSync();
  try {
    const j = await ldGet(C.api + "?action=overview");
    if (j.error || !Array.isArray(j.pnl)) throw new Error("Overview unavailable");
    state.overview = j;
    LD.progress = j.progress || null;
    ovFailures = 0;
    state.overviewRefreshError = false;
  } catch (e) {
    ovFailures++;
    if (state.overview && !state.overview.error && state.overview.pnl) {
      state.overviewRefreshError = true;
    } else {
      state.overview = { error: true };
      state.overviewFailed = true;
    }
  }
  state.overviewLoading = false;
  const sideScroll = $("playlist").scrollTop;
  renderSidebar();
  $("playlist").scrollTop = sideScroll;
  if (typeof renderRecap === "function") renderRecap();
  document.dispatchEvent(new CustomEvent("copylive:overview"));
  clearTimeout(state.ovTimer);
  if (state.overview && !state.overview.error && !state.overviewRefreshError && state.overview.pending > 0)
    state.ovTimer = setTimeout(() => loadOverview(), 800);
  if (state.overviewRefreshError) {
    const prev = [...document.querySelectorAll(".ld-refresh-error")];
    prev.forEach((x) => x.remove());
    if (state.loaded) {
      const h = ldFail("Could not refresh streamer stats.", "overview-refresh", retryOverview);
      $("playlist").insertAdjacentHTML("afterbegin", '<div class="ld-refresh-error">' + h + "</div>");
    }
  }
  ldSync();
}
export function retryOverview() {
  if (!state.overview || state.overview.error) state.overview = null;
  state.overviewFailed = false;
  state.overviewRefreshError = false;
  loadOverview(true);
  renderSidebar();
  renderRecap();
}
export function overviewSkeleton(kind) {
  return ldRows(kind || (state.side === "trending" ? "trending" : "pnl"), 5);
}

export function ovRow(id) {
  return ((state.overview && state.overview.pnl) || []).find((r) => r.id === id) || null;
}
