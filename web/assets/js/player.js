/**
 * Live stream stage player (Twitch SDK, Kick, YouTube, Spark), offline highlights reel,
 * mobile panel switcher, and desktop theater mode.
 */
import { C } from "./config.js";
import { leaveWelcome } from "./welcome.js";
import { state, store } from "./state.js";
import { $, esc, toast, initials, avatarHtml, chainBadges, displayChains, platformName } from "./utils.js";
import { fmtNum, fmtViewers, ago, usd, fmtUsd, pnlClass, winText, tokenLabel, tokenText, fmtDur } from "./format.js";
import { ldCacheGet, ldCacheSet, ldGet, ldLabel, ldRows, ldFail, ldSet, ldSync } from "./api.js";
import {
  STAR,
  isFollowed,
  toggleFollow,
  renderPlaylist,
  renderSidebar,
  loadOverview,
  retryOverview,
  ovRow,
} from "./streamers.js";
import { feedChainsFor, renderFeedChains, loadTrades, feedLoading } from "./feed.js";
import { renderTokenBar, tiShowTip } from "./tokenbar.js";
import { SW, SW_PRE, swRememberToken, swSavedToken, swOpen, swBuild, swPreload, tradeAction } from "./swap/index.js";

export function embedUrl(c) {
  if (!c) return null;
  if (c.platform === "spark")
    return (
      "https://embed.tryspark.live/embed/player?uid=" +
      encodeURIComponent(c.channel) +
      "&parent=" +
      encodeURIComponent(location.hostname) +
      "&lang=en"
    );
  if (c.platform === "kick")
    return "https://player.kick.com/" + encodeURIComponent(c.channel) + "?autoplay=true&muted=true";
  if (c.platform === "twitch")
    return (
      "https://player.twitch.tv/?channel=" +
      encodeURIComponent(c.channel) +
      C.twitchParents.map((p) => "&parent=" + encodeURIComponent(p)).join("") +
      "&autoplay=true&muted=true"
    );
  if (c.platform === "youtube") return null;
  return null;
}
export const STAGE_PLATFORM_ICONS = {
  twitch:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z"/></svg>',
  kick: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z"/></svg>',
  youtube:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>',
  spark:
    '<svg class="spark-icon" aria-hidden="true" focusable="false" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg"> <g transform="matrix(-1 0 0 1 40 0)"> <path d="M31.6977 12.267C33.6339 14.1139 34.4694 16.4988 34.7825 18.9882C36.7705 34.6443 16.0925 40.259 10.0717 26.9622C7.56629 21.4118 10.1474 16.1323 14.1929 12.2429C16.9966 9.55278 19.736 7.39874 20.941 3.16684C26.286 6.63906 27.1492 13.5835 27.1492 17.0557C27.1492 17.0557 30.804 13.5292 31.6977 12.267Z" fill="#FF3860"/> <path d="M28.6977 13.267C30.6339 15.1139 31.4694 17.4988 31.7825 19.9882C33.7705 35.6443 13.0925 41.259 7.07174 27.9622C4.56629 22.4118 7.14744 17.1323 11.1929 13.2429C13.9966 10.5528 16.736 8.39874 17.941 4.16684C23.286 7.63906 24.1492 14.5835 24.1492 18.0557C24.1492 18.0557 27.804 14.5292 28.6977 13.267Z" fill="#FFE53A"/> <path d="M19.8909 5.77246C23.5037 9.47754 24.1497 15.0588 24.1497 18.0557C24.1712 18.0348 25.7349 16.52 27.0618 15.127C27.1223 15.8413 27.1497 16.4938 27.1497 17.0557C27.1696 17.0364 28.4986 15.7502 29.7454 14.459C30.95 16.0903 31.533 18.0054 31.7825 19.9883C32.6641 26.932 29.0861 31.8977 24.3069 34.1172C18.9002 35.2585 12.8853 33.1761 10.0715 26.9619C7.56638 21.4118 10.1474 16.1325 14.1926 12.2432C16.3557 10.1677 18.4794 8.41021 19.8909 5.77246Z" fill="white"/> <path d="M14.2309 20.0768C14.0698 19.6415 13.4541 19.6415 13.293 20.0768L12.4913 22.2434C12.4407 22.3803 12.3327 22.4882 12.1959 22.5389L10.0292 23.3406C9.59391 23.5017 9.59391 24.1174 10.0292 24.2785L12.1959 25.0802C12.3327 25.1308 12.4407 25.2387 12.4913 25.3756L13.293 27.5423C13.4541 27.9776 14.0698 27.9776 14.2309 27.5423L15.0326 25.3756C15.0833 25.2387 15.1912 25.1308 15.328 25.0802L17.4947 24.2785C17.93 24.1174 17.93 23.5017 17.4947 23.3406L15.328 22.5389C15.1912 22.4882 15.0833 22.3803 15.0326 22.2434L14.2309 20.0768Z" fill="#141414"/> <path d="M24.1219 27.1327C24.4394 27.4826 24.9894 27.4826 25.3068 27.1327L28.264 23.8733C28.7304 23.3592 28.3656 22.5357 27.6715 22.5357L21.7572 22.5357C21.0631 22.5357 20.6983 23.3592 21.1647 23.8733L24.1219 27.1327Z" fill="#141414"/> </g> </svg>',
};
export function stageDuration(s) {
  const start = Number(
    (s && s.startedAt) || (s && s.live && s.liveChannel && s.liveChannel.platform === "twitch" ? s.lastLive : 0)
  );
  if (!s || !s.live || !start || !isFinite(start)) return "";
  const mins = Math.floor((Date.now() / 1000 - start) / 60);
  if (mins < 0) return "";
  const h = Math.floor(mins / 60),
    m = mins % 60;
  return "Live for " + (h ? h + "h " + m + "m" : m + "m");
}
export function renderStageActions(s) {
  const box = $("stageLinks");
  if (!s) {
    box.innerHTML = "";
    return;
  }
  const on = isFollowed(s.id);
  box.innerHTML =
    '<button type="button" class="btn btn-ghost stage-action' +
    (on ? " is-following" : "") +
    '" id="stageFollow" aria-pressed="' +
    on +
    '" aria-label="' +
    (on ? "Unfollow " : "Follow ") +
    esc(s.name) +
    '" data-ti-tip="' +
    (on ? "Unfollow" : "Follow") +
    '">' +
    STAR +
    "<span>" +
    (on ? "Following" : "Follow") +
    "</span></button>" +
    '<button type="button" class="btn btn-ghost stage-action" id="stageShare" aria-label="Copy link to ' +
    esc(s.name) +
    '" data-ti-tip="Copy link"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1"/><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1"/></svg><span>Share</span></button>';
  $("stageFollow").onclick = () => toggleFollow(s.id);
  $("stageShare").onclick = async () => {
    const u = new URL("/", location.origin);
    u.searchParams.set("s", s.id);
    try {
      await navigator.clipboard.writeText(u.href);
      toast("Link copied", "success");
    } catch (e) {
      toast("Could not copy link", "error");
    }
  };
}

export function renderStageHead(s) {
  if (typeof livePlayer !== "undefined" && livePlayer && livePlayer.s === s.id) livePlayer.update(s);
  const av = $("stageAvatar"),
    currentImg = av.querySelector("img");
  if (!(s.avatar && currentImg && currentImg.getAttribute("data-avatar") === s.avatar)) {
    if (s.avatar) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "eager";
      img.referrerPolicy = "no-referrer";
      img.setAttribute("data-avatar", s.avatar);
      img.addEventListener("error", () => {
        if (img.parentElement !== av) return;
        if (!img.dataset.retried) {
          img.dataset.retried = "1";
          setTimeout(() => {
            if (img.parentElement === av) {
              img.referrerPolicy = "strict-origin-when-cross-origin";
              img.src = s.avatar;
            }
          }, 500);
        } else av.innerHTML = initials(s.name);
      });
      img.src = s.avatar;
      av.replaceChildren(img);
    } else av.innerHTML = initials(s.name);
  }
  $("stageAvatar").classList.toggle("is-live", !!s.live);
  $("stageName").textContent = s.name;
  $("stageName").title = s.name;
  $("stageLive").hidden = !s.live;
  const hasViewers = s.live && s.viewers != null;
  $("stageViewers").hidden = !hasViewers;
  $("stageViewers").innerHTML = hasViewers
    ? '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/></svg><span>' +
      esc(fmtNum(s.viewers)) +
      "</span>"
    : "";
  $("stageViewers").setAttribute("aria-label", hasViewers ? fmtNum(s.viewers) + " viewers" : "");
  const main = (s.live && s.liveChannel) || s.channels[0];
  let identity = "";
  if (main) {
    const handle =
      main.platform === "spark"
        ? String(s.x || s.name)
        : String(main.channel || main.url || "")
            .replace(/^channel\//, "")
            .replace(/^@/, "");
    identity =
      '<span class="who-platform"><a class="who-channel" href="' +
      esc(main.url) +
      '" target="_blank" rel="noopener" aria-label="' +
      esc(platformName(main.platform) + " @" + handle) +
      '">' +
      (STAGE_PLATFORM_ICONS[main.platform] || "") +
      '<span class="ellipsis">' +
      (main.platform === "spark" && !s.x ? "" : "@") +
      esc(handle) +
      "</span></a></span>";
  }
  const chains = displayChains(s).filter((c) => C.chains[c]);
  const logos = chains
    .map(
      (c) =>
        '<i class="cdot c-' +
        esc(c) +
        '" role="img" aria-label="' +
        esc(C.chains[c].label || C.chains[c].short) +
        '" data-ti-tip="' +
        esc(C.chains[c].label || C.chains[c].short) +
        '"></i>'
    )
    .join("");
  const duration = stageDuration(s);
  const groups = [identity];
  if (logos) groups.push('<span class="who-chains">' + logos + "</span>");
  if (duration) groups.push('<span class="who-duration" id="stageDuration">' + esc(duration) + "</span>");
  $("stageSub").innerHTML = groups.filter(Boolean).join('<span class="who-sep" aria-hidden="true">·</span>');
  $("stageSub").title = "";
  const streamTitle = s.live && s.title ? String(s.title) : "";
  const titleEl = $("stageStreamTitle");
  titleEl.textContent = streamTitle;
  titleEl.removeAttribute("title");
  if (streamTitle) titleEl.dataset.tiTip = streamTitle;
  else delete titleEl.dataset.tiTip;
  titleEl.tabIndex = streamTitle ? 0 : -1;
  titleEl.hidden = !streamTitle;
  document.querySelector(".stage-head").classList.toggle("has-stream-title", !!streamTitle);
  renderStageActions(s);
}
document.addEventListener("copylive:follows", () => {
  const s = state.streamers.find((x) => x.id === state.selected);
  if (!s) return;
  const focused = document.activeElement && document.activeElement.id === "stageFollow";
  renderStageActions(s);
  if (focused) $("stageFollow").focus({ preventScroll: true });
});
setInterval(() => {
  const s = state.streamers.find((x) => x.id === state.selected);
  const el = document.getElementById("stageDuration");
  if (s && el) el.textContent = stageDuration(s);
}, 30000);
$("stageStreamTitle").addEventListener("click", (e) => {
  e.stopPropagation();
  tiShowTip(e);
});

export const HL = { items: null, idx: 0, timer: null, recapWin: "24h", loading: false };
export function stopReel() {
  if (typeof destroyLivePlayer === "function") destroyLivePlayer();
  clearTimeout(HL.timer);
  HL.timer = null;
  if (HL.hls) {
    try {
      HL.hls.destroy();
    } catch (e) {}
    HL.hls = null;
  }
}
let hlsLoaded = null;
export function loadHls() {
  if (window.Hls) return Promise.resolve();
  if (hlsLoaded) return hlsLoaded;
  hlsLoaded = new Promise((res, rej) => {
    const el = document.createElement("script");
    el.src = "https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js";
    el.onload = res;
    el.onerror = rej;
    document.head.appendChild(el);
  });
  return hlsLoaded;
}
export function hlTypeLabel(t) {
  return t === "youtube"
    ? "YouTube"
    : t === "kick-clip"
      ? "Kick clip"
      : t === "kick-vod"
        ? "Kick VOD"
        : t === "twitch-clip"
          ? "Twitch clip"
          : "Replay";
}
export function renderHighlights(s) {
  const p = $("player");
  stopReel();
  p.innerHTML =
    '<div class="hl">' +
    '<div class="hl-main"><div class="hl-head"><div class="hl-title"><span class="hl-kicker">Highlights</span><span class="hl-sub">' +
    "Offline" +
    (s.lastLive ? " · last live " + ago(s.lastLive) : "") +
    "</span></div>" +
    '<div class="hl-nav"><button class="icon-btn" id="hlPrev" aria-label="Previous highlight"><svg viewBox="0 0 16 16"><path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span class="hl-count" id="hlCount"></span><button class="icon-btn" id="hlNext" aria-label="Next highlight"><svg viewBox="0 0 16 16"><path d="M6.5 3.5 11 8l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></div>' +
    '<div class="hl-stage" id="hlStage"><div class="skel ld-highlight"></div></div>' +
    '<div class="hl-strip" id="hlStrip"><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span></div></div>' +
    '<div class="hl-recap"><div class="hl-head"><div class="hl-title"><span class="hl-kicker">Best live trades</span></div><div class="seg" id="recapWin"><button class="seg-btn is-active" data-win="24h">24h</button><button class="seg-btn" data-win="7d">7d</button></div></div><div class="hl-recap-list" id="recapList"></div></div>' +
    "</div>";
  $("hlPrev").onclick = () => showReel(HL.idx - 1, true);
  $("hlNext").onclick = () => showReel(HL.idx + 1, true);
  $("recapWin").onclick = (e) => {
    const b = e.target.closest(".seg-btn");
    if (!b) return;
    HL.recapWin = b.dataset.win;
    document.querySelectorAll("#recapWin .seg-btn").forEach((x) => x.classList.toggle("is-active", x === b));
    renderRecap();
  };
  $("hlStrip").onclick = (e) => {
    const b = e.target.closest("[data-hl]");
    if (b) showReel(+b.dataset.hl, true);
  };
  loadHighlights(s);
  renderRecap();
}
let hlSeq = 0;
export async function loadHighlights(s) {
  const seq = ++hlSeq;
  const allUrl = C.api + "?action=highlights";
  const ownUrl = allUrl + "&id=" + encodeURIComponent(s.id);
  const valid = () => {
    const cur = state.streamers.find((x) => x.id === state.selected);
    return seq === hlSeq && cur && cur.id === s.id && !cur.live && $("hlStage");
  };
  const show = (own, all) => {
    if (!valid()) return;
    const seen = new Set(own.map((x) => x.type + x.id));
    HL.reel = own.concat(all.filter((x) => !seen.has(x.type + x.id)));
    if (!HL.reel.length) {
      $("hlStage").innerHTML = '<div class="feed-empty">No recent highlights available.</div>';
      $("hlStrip").innerHTML = "";
      return;
    }
    $("hlStrip").innerHTML = HL.reel
      .map(
        (m, i) =>
          '<button class="hl-thumb" data-hl="' +
          i +
          '" title="' +
          esc(m.title) +
          '">' +
          (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : "") +
          '<span class="hl-thumb-name">' +
          esc(m.streamerName) +
          "</span></button>"
      )
      .join("");
  };
  const co = ldCacheGet(ownUrl),
    ca = ldCacheGet(allUrl);
  let cachedShown = false;
  if (co && ca && ((co.items || []).length || (ca.items || []).length)) {
    show(co.items || [], ca.items || []);
    showReel(0);
    cachedShown = true;
  }
  ldSet("highlights", ".hl-main > .hl-head > .hl-title", cachedShown ? "Updating highlights…" : "Loading highlights…");
  try {
    const [a, b] = await Promise.allSettled([
      HL.items ? Promise.resolve({ items: HL.items }) : ldGet(allUrl),
      ldGet(ownUrl),
    ]);
    if (!valid()) return;
    if (a.status === "rejected" && b.status === "rejected") throw new Error("Highlights unavailable");
    const own = b.status === "fulfilled" ? b.value.items || [] : (co && co.items) || [];
    const all = a.status === "fulfilled" ? a.value.items || [] : (ca && ca.items) || [];
    if (a.status === "fulfilled") HL.items = all;
    if ((a.status === "rejected" || b.status === "rejected") && !own.length && !all.length)
      throw new Error("Highlights unavailable");
    show(own, all);
    if (HL.reel.length && !cachedShown) showReel(0);
    if (cachedShown) {
      // Keep the current video playing; point the thumbnails at their new positions only after the next selection.
      const playing = HL.currentKey;
      const idx = HL.reel.findIndex((m) => m.type + m.id === playing);
      if (idx >= 0) HL.idx = idx;
    }
  } catch (e) {
    if (valid() && !cachedShown) {
      $("hlStrip").innerHTML = "";
      $("hlStage").innerHTML = ldFail("Could not load highlights.", "highlights", () => renderHighlights(s));
    }
  } finally {
    if (seq === hlSeq) ldSet("highlights", "", "");
  }
}
export function showReel(i, manual) {
  const reel = HL.reel || [];
  if (!reel.length || !$("hlStage")) return;
  stopReel();
  HL.idx = (i + reel.length) % reel.length;
  const m = HL.reel[HL.idx];
  HL.currentKey = m.type + m.id;
  $("hlCount").textContent = HL.idx + 1 + " / " + reel.length;
  document.querySelectorAll("#hlStrip .hl-thumb").forEach((b, k) => b.classList.toggle("is-active", k === HL.idx));
  const active = document.querySelector("#hlStrip .hl-thumb.is-active");
  if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  const stage = $("hlStage");
  const meta =
    '<div class="hl-meta"><span class="hl-meta-title">' +
    esc(m.title || "") +
    '</span><span class="hl-meta-sub"><a href="#/s/' +
    esc(m.streamer) +
    '">' +
    esc(m.streamerName) +
    "</a> · " +
    hlTypeLabel(m.type) +
    (m.views != null ? " · " + fmtNum(m.views) + " views" : "") +
    (m.time ? " · " + ago(m.time) : "") +
    (m.duration ? " · " + fmtDur(m.duration) : "") +
    "</span></div>";
  let dur = 20000;
  stage.classList.remove("has-brand-title");
  if (m.type === "youtube") {
    stage.innerHTML =
      '<iframe src="' +
      esc(m.embed) +
      '?autoplay=1&mute=1&rel=0&playsinline=1&fs=0" allow="autoplay; encrypted-media; picture-in-picture" title="' +
      esc(m.title) +
      '"></iframe>' +
      meta;
    dur = 45000;
  } else if (m.type === "twitch-clip") {
    stage.innerHTML =
      '<iframe src="' +
      esc(m.embed) +
      C.twitchParents.map((p) => "&parent=" + encodeURIComponent(p)).join("") +
      '&autoplay=true&muted=true" title="' +
      esc(m.title) +
      '"></iframe>' +
      meta;
    dur = 45000;
  } else if (m.hls) {
    stage.innerHTML =
      '<video id="hlVideo" muted autoplay playsinline controls controlslist="nofullscreen" poster="' +
      esc(m.thumb || "") +
      '"></video>' +
      meta;
    const v = $("hlVideo");
    dur = Math.min(90000, Math.max(15000, ((m.duration || 30) + 1) * 1000));
    if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = m.hls;
    else
      loadHls()
        .then(() => {
          if ($("hlVideo") !== v) return;
          if (window.Hls && Hls.isSupported()) {
            HL.hls = new Hls();
            HL.hls.loadSource(m.hls);
            HL.hls.attachMedia(v);
            v.play().catch(() => {});
          }
        })
        .catch(() => {});
    v.onended = () => showReel(HL.idx + 1);
  } else {
    stage.innerHTML =
      '<a class="hl-poster" href="' +
      esc(m.url) +
      '" target="_blank" rel="noopener">' +
      (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="" referrerpolicy="no-referrer">' : "") +
      '<span class="btn btn-ghost">Watch on ' +
      hlTypeLabel(m.type).split(" ")[0] +
      "</span></a>" +
      meta;
  }
  HL.timer = setTimeout(() => showReel(HL.idx + 1), dur);
}
export function renderRecap() {
  const box = $("recapList");
  if (!box) return;
  const ov = state.overview;
  if (!ov) {
    box.innerHTML = ldRows("recap", 6);
    loadOverview();
    ldSync();
    return;
  }
  if (ov.error) {
    box.innerHTML = ldFail("Could not load the recap.", "recap", retryOverview);
    return;
  }
  const since = Date.now() / 1000 - (HL.recapWin === "24h" ? 86400 : 7 * 86400);
  const list = (ov.recap || [])
    .filter((t) => t.exitTime >= since && (state.chain === "all" || t.chain === state.chain))
    .slice(0, 12);
  if (!list.length && ov.pending > 0) {
    box.innerHTML = ldRows("recap", 6);
    return;
  }
  if (!list.length) {
    box.innerHTML =
      '<div class="feed-empty">No completed trades (buy followed by sell) in the last ' + HL.recapWin + ".</div>";
    return;
  }
  const px = (n) => (n >= 1 ? n.toFixed(3) : n.toPrecision(3));
  box.innerHTML = list
    .map((t, i) => {
      const s = state.streamers.find((x) => x.id === t.streamer);
      const icon = t.icon
        ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
        : esc((t.symbol || "?").slice(0, 2));
      return (
        '<div class="rc-item"><span class="rank">' +
        (i + 1) +
        '</span><span class="t-icon"><span class="token-icon">' +
        icon +
        '</span><i class="cdot c-' +
        t.chain +
        '"></i></span>' +
        '<span class="s-main"><span class="s-name">' +
        esc(tokenLabel(t)) +
        '<span class="cbadge"><i class="cdot c-' +
        t.chain +
        '"></i>' +
        C.chains[t.chain].short +
        "</span></span>" +
        '<span class="s-meta"><span class="s-sub"><a href="#/s/' +
        esc(t.streamer) +
        '">' +
        esc(t.streamerName) +
        "</a> · " +
        px(t.entry) +
        " to " +
        px(t.exit) +
        " " +
        esc(t.quote) +
        " · " +
        ago(t.exitTime) +
        "</span></span></span>" +
        '<span class="rc-right"><span class="pnl ' +
        (t.pct > 0 ? "pnl-up" : t.pct < 0 ? "pnl-down" : "") +
        '">' +
        (t.pct > 0 ? "+" : "") +
        t.pct +
        '%</span><button class="btn btn-buy btn-sm" data-rc="' +
        i +
        '">Buy</button></span></div>'
      );
    })
    .join("");
  box._list = list;
  box.onclick = (e) => {
    const b = e.target.closest("[data-rc]");
    if (b) {
      const t = box._list[+b.dataset.rc];
      tradeAction(
        { chain: t.chain, mint: t.mint, symbol: t.symbol, icon: t.icon, side: "buy", time: t.exitTime },
        "buy"
      );
    }
  };
}

let twitchSdk = null,
  livePlayer = null,
  liveSeq = 0;
export function loadTwitchSdk() {
  if (window.Twitch && window.Twitch.Player) return Promise.resolve();
  if (twitchSdk) return twitchSdk;
  twitchSdk = new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://player.twitch.tv/js/embed/v1.js";
    el.onload = () =>
      window.Twitch && window.Twitch.Player ? resolve() : reject(new Error("Twitch player unavailable"));
    el.onerror = () => {
      el.remove();
      twitchSdk = null;
      reject(new Error("Twitch player unavailable"));
    };
    document.head.appendChild(el);
  });
  return twitchSdk;
}
const PI = {
  play: '<svg viewBox="0 0 20 20"><path d="M6 4.5v11l9-5.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 20 20"><path d="M6 4.5h3v11H6zM11.5 4.5h3v11h-3z" fill="currentColor"/></svg>',
  sound:
    '<svg viewBox="0 0 20 20"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="M13 7a4 4 0 0 1 0 6M15.5 4.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  mute: '<svg viewBox="0 0 20 20"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="m13 7.5 4 5m0-5-4 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};
export function destroyLivePlayer() {
  if (livePlayer) {
    const old = livePlayer;
    livePlayer = null;
    old.destroy();
  }
}
const twitchSessionChannels = new Set();
export function renderLivePlayer(s, c, url) {
  const p = $("player");
  const twitch = c.platform === "twitch";
  const id = "livePlayerMount" + ++liveSeq;
  p.innerHTML =
    '<div class="lp">' +
    '<div class="lp-screen">' +
    '<div class="lp-video">' +
    (twitch
      ? '<div class="lp-twitch-frame"><div id="' + id + '" class="lp-mount"></div></div>'
      : '<iframe src="' +
        esc(url) +
        '" allow="autoplay; encrypted-media; picture-in-picture"' +
        (c.platform === "spark" ? ' class="lp-spark" referrerpolicy="strict-origin-when-cross-origin"' : "") +
        ' title="' +
        esc(s.name) +
        ' live stream"></iframe>') +
    "</div>" +
    '<div class="lp-controls">' +
    (twitch
      ? '<button class="lp-btn" data-lp="play" aria-label="Pause" title="Play / pause" disabled>' +
        PI.play +
        "</button>" +
        '<button class="lp-btn" data-lp="mute" aria-label="Unmute" title="Unmute" disabled>' +
        PI.mute +
        "</button>" +
        '<input class="lp-volume" type="range" min="0" max="100" step="1" value="50" aria-label="Volume" disabled>' +
        '<div class="lp-quality-wrap"><button class="lp-btn lp-quality" data-lp="quality" aria-haspopup="menu" aria-expanded="false" disabled>Auto</button><div class="lp-menu" role="menu" aria-label="Video quality" hidden></div></div>'
      : "") +
    "</div></div>" +
    "</div>";
  const root = p.querySelector(".lp");
  if (c.platform === "spark") {
    root.classList.add("lp-spark-player");
    if (s.sparkEmbedBlocked) {
      root.querySelector(".lp-video").innerHTML =
        '<div class="player-empty spark-fallback"><span class="avatar">' +
        avatarHtml(s) +
        "</span>" +
        '<span class="pe-name">' +
        esc(s.name) +
        "</span>" +
        '<span class="pe-msg">Embedded playback is not available for this Spark stream.</span>' +
        '<a class="btn btn-primary spark-watch" href="' +
        esc(c.url) +
        '" target="_blank" rel="noopener">' +
        STAGE_PLATFORM_ICONS.spark +
        "<span>Watch on Spark</span></a></div>";
    }
    const bar = root.querySelector(".lp-controls");
    const label = document.createElement("div");
    label.className = "lp-spark-meta";
    bar.prepend(label);
    const update = (ns) => {
      const title = ns.title || ns.name;
      label.innerHTML =
        '<span class="badge-live"><i class="live-dot"></i>LIVE</span>' +
        STAGE_PLATFORM_ICONS.spark +
        '<span class="ellipsis" title="' +
        esc(title) +
        '">Spark</span>';
    };
    update(s);
    livePlayer = { s: s.id, update, destroy() {} };
    return;
  }
  if (!twitch) {
    livePlayer = { s: s.id, update(ns) {}, destroy() {} };
    return;
  }

  let player = null,
    ready = false,
    destroyed = false,
    playing = false,
    muted = true,
    volume = 0.5,
    timer = null;
  let trades = [],
    lastSig = "",
    fetching = false,
    waitDone = false,
    waitLoaded = false;
  let waitBuys = [];
  const q = (sel) => root.querySelector(sel);
  const wait = document.createElement("section");
  wait.className = "wait-card";
  wait.setAttribute("aria-label", "Stream starting");
  wait.innerHTML =
    '<div class="wait-inner"><div class="wait-top"><div class="wait-who"><span class="wait-avatar">' +
    initials(s.name) +
    (s.avatar ? '<img src="' + esc(s.avatar) + '" alt="" referrerpolicy="no-referrer">' : "") +
    '</span><strong class="wait-name">' +
    esc(s.name) +
    '</strong><span class="badge-live"><i class="live-dot"></i>LIVE</span></div><span class="wait-brand">CopyLive</span></div>' +
    '<div class="wait-start"><span>Stream starting…</span><div class="wait-progress" aria-hidden="true"><i></i></div></div>' +
    '<div class="wait-body"><div class="wait-summary"></div><div class="wait-feed"><div class="wait-label">Latest trades</div><div class="wait-trades"></div></div></div></div>';
  q(".lp-video").appendChild(wait);
  const menu = q(".lp-menu");
  const video = q(".lp-video");
  const adLabel = document.createElement("div");
  adLabel.className = "lp-ad-label";
  adLabel.textContent = "Ad · stream starts soon";
  video.appendChild(adLabel);
  const channelKey = String(c.channel || s.id).toLowerCase();
  let seenChannels;
  try {
    seenChannels = JSON.parse(sessionStorage.getItem("copylive.twitchSeen") || "[]");
  } catch (_) {
    seenChannels = [];
  }
  if (!Array.isArray(seenChannels)) seenChannels = [];
  const firstChannelLoad = twitchSessionChannels.size === 0 && seenChannels.length === 0;
  twitchSessionChannels.add(channelKey);
  try {
    sessionStorage.setItem("copylive.twitchSeen", JSON.stringify([...new Set([...seenChannels, channelKey])]));
  } catch (_) {}

  let waitFallback = null,
    waitFade = null,
    adTimer = null,
    adPoll = null,
    firstPlayAt = 0,
    streamSamples = 0;
  function hideWait(immediate) {
    if (waitDone && !immediate) return;
    waitDone = true;
    clearTimeout(shrinkTimer);
    clearTimeout(waitFallback);
    clearTimeout(adTimer);
    clearInterval(adPoll);
    if (video.classList.contains("is-preroll")) video.classList.add("mini-separated");
    video.classList.remove("is-preroll", "is-initial");
    wait.setAttribute("aria-hidden", "true");
    if (immediate) {
      clearTimeout(waitFade);
      wait.hidden = true;
      adLabel.hidden = true;
      return;
    }
    wait.classList.add("is-leaving");
    adLabel.classList.add("is-leaving");
    waitFade = setTimeout(() => {
      wait.hidden = true;
      adLabel.hidden = true;
    }, 300);
  }
  // Keep the actual Twitch iframe at full size until playback begins.
  // The waiting card covers Twitch's own controls during initialization.
  // Twitch requires at least 400x300 for automatic playback.
  video.classList.add("mini-400x300");
  let resumePending = false;
  let manualPause = false,
    pauseCheck = null,
    miniStep = 2,
    autoplayWatch = null,
    shrunkAt = 0;
  const startOverlay = document.createElement("div");
  startOverlay.className = "lp-start-overlay";
  startOverlay.hidden = true;
  startOverlay.innerHTML =
    '<button type="button" class="btn btn-primary lp-start-btn">' + PI.play + "<span>Start stream</span></button>";
  video.appendChild(startOverlay);
  const startBtn = startOverlay.querySelector("button");

  function showStart() {
    if (destroyed) return;
    resumePending = false;
    // Give Twitch enough room to start again, but cover its raw play button.
    video.classList.remove("is-preroll");
    video.classList.add("is-blocked");
    clearTimeout(waitFade);
    wait.hidden = false;
    wait.classList.remove("is-leaving");
    wait.setAttribute("aria-hidden", "false");
    startOverlay.hidden = false;
    startBtn.disabled = !(player && ready);
  }
  function clearStart() {
    const blocked = video.classList.contains("is-blocked");
    video.classList.remove("is-blocked");
    startOverlay.hidden = true;
    if (blocked && (waitDone || !firstChannelLoad)) wait.hidden = true;
  }
  let shrinkTimer = null,
    recoveryStep = 0,
    keepFull = false;
  function scheduleShrink() {
    if (destroyed || waitDone || keepFull || shrinkTimer) return;
    // Let the first moments of video play at full size before resizing.
    shrinkTimer = setTimeout(
      () => {
        shrinkTimer = null;
        if (!destroyed && !waitDone && playing && !keepFull) shrink();
      },
      Math.max(0, 1200 - (Date.now() - firstPlayAt))
    );
  }
  function shrink() {
    if (destroyed || waitDone || keepFull) return;
    clearTimeout(waitFade);
    video.classList.remove("mini-separated");
    shrunkAt = Date.now();
    wait.hidden = false;
    wait.classList.remove("is-leaving");
    wait.setAttribute("aria-hidden", "false");
    adLabel.hidden = false;
    adLabel.classList.remove("is-leaving");
    video.classList.add("is-preroll");
  }

  // Twitch disables autoplay if its iframe is obscured. Initialize it
  // full-size and uncovered; show our overlay only if playback is blocked.
  video.classList.add("is-initial");
  wait.hidden = true;
  adLabel.hidden = true;

  // Do not expose a blocked Twitch player when the fallback expires.
  waitFallback = setTimeout(() => {
    if (destroyed) return;
    if (!firstPlayAt || !playing) showStart();
    else hideWait(true);
  }, 35000);
  function armFallback() {
    clearTimeout(waitFallback);
    waitFallback = setTimeout(() => {
      if (destroyed || waitDone) return;
      if (!playing) showStart();
      else hideWait(false);
    }, 35000);
  }

  function actualStreamPlaying() {
    if (!player || !ready) return false;
    try {
      const stats = player.getPlaybackStats() || {};
      return (
        !player.isPaused() &&
        Number(player.getCurrentTime()) > 0 &&
        Number(stats.hlsLatencyBroadcaster) > 0 &&
        Number(stats.fps) > 0
      );
    } catch (_) {
      return false;
    }
  }
  function timeFallbackNeeded() {
    try {
      const stats = player && player.getPlaybackStats();
      return !stats || typeof stats.hlsLatencyBroadcaster !== "number";
    } catch (_) {
      return true;
    }
  }
  function checkStream() {
    if (destroyed || waitDone || !firstPlayAt) return;
    streamSamples = actualStreamPlaying() ? streamSamples + 1 : 0;
    if (streamSamples >= 2) {
      hideWait(false);
      return;
    }
    if (firstChannelLoad && Date.now() - firstPlayAt >= 15000 && timeFallbackNeeded()) hideWait(false);
  }

  const playBtn = q('[data-lp="play"]'),
    muteBtn = q('[data-lp="mute"]'),
    vol = q(".lp-volume"),
    qualityBtn = q('[data-lp="quality"]');

  function sync() {
    playBtn.innerHTML = playing ? PI.pause : PI.play;
    playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    playBtn.title = playing ? "Pause" : "Play";
    muteBtn.innerHTML = muted || volume === 0 ? PI.mute : PI.sound;
    muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    muteBtn.title = muted ? "Unmute" : "Mute";
    vol.value = String(Math.round((muted ? 0 : volume) * 100));
    if (player && ready) {
      const qs = player.getQualities() || [];
      const cur = player.getQuality();
      const found = qs.find((x) => (typeof x === "string" ? x : x.group || x.name) === cur);
      qualityBtn.textContent = found
        ? typeof found === "string"
          ? found
          : found.name || found.group
        : cur && cur !== "auto"
          ? String(cur)
          : "Auto";
    }
  }
  function started() {
    if (destroyed) return;
    const wasBlocked = video.classList.contains("is-blocked") || resumePending;
    resumePending = false;
    playing = true;
    manualPause = false;
    clearTimeout(pauseCheck);
    clearTimeout(autoplayWatch);
    clearStart();
    if (wasBlocked && !waitDone && firstPlayAt) {
      if (keepFull) {
        wait.hidden = true;
        adLabel.hidden = true;
      } else if (!video.classList.contains("is-preroll")) shrink();
    }
    if (!waitDone && !firstPlayAt) {
      firstPlayAt = Date.now();
      armFallback();
      video.classList.remove("is-initial");
      if (!firstChannelLoad) wait.hidden = true;
      if (firstChannelLoad) scheduleShrink();
      if (!firstChannelLoad) {
        // On a channel switch, wait briefly for playback stats before showing
        // the mini-player, so a stream without an ad goes straight to full size.
        adPoll = setInterval(() => {
          if (destroyed || waitDone) return;
          checkStream();
          if (
            !waitDone &&
            !firstChannelLoad &&
            Date.now() - firstPlayAt >= 1000 &&
            !video.classList.contains("is-preroll")
          ) {
            let stats = {};
            try {
              stats = player.getPlaybackStats() || {};
            } catch (_) {}
            if (Number(stats.hlsLatencyBroadcaster) > 0) hideWait(false);
            else {
              shrink();
            }
          }
          if (!waitDone && Date.now() - firstPlayAt >= 15000 && timeFallbackNeeded()) hideWait(false);
        }, 250);
      } else {
        adTimer = setTimeout(() => {
          if (!destroyed && !waitDone && timeFallbackNeeded()) hideWait(false);
        }, 15000);
        adPoll = setInterval(checkStream, 250);
      }
    }
    sync();
  }
  function closeMenu() {
    menu.hidden = true;
    qualityBtn.setAttribute("aria-expanded", "false");
  }
  function renderMenu() {
    const qs = player && ready ? player.getQualities() || [] : [];
    let cur = player && ready ? player.getQuality() : "auto";
    const list = qs.map((x) =>
      typeof x === "string" ? { value: x, name: x } : { value: x.group || x.name, name: x.name || x.group }
    );
    if (!list.some((x) => x.value === "auto")) list.unshift({ value: "auto", name: "Auto" });
    menu.innerHTML = list
      .map(
        (x, i) =>
          '<button role="menuitemradio" aria-checked="' +
          ((cur || "auto") === x.value) +
          '" data-quality="' +
          i +
          '">' +
          esc(x.name) +
          "</button>"
      )
      .join("");
    menu._list = list;
  }
  function waitIcon(t) {
    const label = tokenText(t);
    return (
      '<span class="wait-icon"><span>' +
      esc(
        String(label || "?")
          .slice(0, 1)
          .toUpperCase()
      ) +
      "</span>" +
      (t.icon && /^https:\/\//i.test(t.icon)
        ? '<img src="' + esc(t.icon) + '" alt="" referrerpolicy="no-referrer">'
        : "") +
      "</span>"
    );
  }
  wait.addEventListener(
    "error",
    (e) => {
      if (e.target instanceof HTMLImageElement) e.target.remove();
    },
    true
  );

  function updateWait() {
    if (destroyed || waitDone) return;
    const r = ovRow(s.id),
      w = r && r.windows && r.windows["7d"];
    const buy =
      [trades.find((t) => t.side === "buy"), ...waitBuys, r && r.lastBuy]
        .filter(Boolean)
        .sort((a, b) => (b.time || 0) - (a.time || 0))[0] || null;
    const pnlText = w && w.trades ? fmtUsd(w.pnl) : "—";
    const sig = JSON.stringify([
      pnlText,
      winText(w),
      !!r,
      !r && (!state.overview || (!state.overview.error && state.overview.pending)),
      buy && [buy.tx, buy.symbol, buy.mint, buy.icon],
      trades.slice(0, 3).map((t) => [t.tx, t.symbol, t.side, t.icon]),
      waitLoaded,
    ]);
    if (sig === lastSig) return;
    lastSig = sig;
    const stat = (label, value, cls = "") =>
      '<div class="wait-stat"><span class="wait-k">' +
      label +
      '</span><div class="wait-v ' +
      cls +
      '">' +
      value +
      "</div></div>";
    q(".wait-summary").innerHTML =
      stat(
        "7d PnL",
        !r && (!state.overview || (!state.overview.error && state.overview.pending))
          ? '<span class="skel wait-skel"></span>'
          : esc(pnlText),
        pnlClass(w && w.trades ? w.pnl : null)
      ) +
      stat(
        "Win rate",
        !r && (!state.overview || (!state.overview.error && state.overview.pending))
          ? '<span class="skel wait-skel"></span>'
          : esc(winText(w))
      ) +
      stat(
        "Last buy",
        buy
          ? waitIcon(buy) +
              '<strong class="wait-buy-name">' +
              esc(tokenLabel(buy)) +
              '</strong><span class="wait-time">' +
              ago(buy.time) +
              "</span>"
          : !waitLoaded
            ? '<span class="skel wait-skel"></span>'
            : "—",
        "wait-last"
      );
    q(".wait-trades").innerHTML = trades.length
      ? trades
          .slice(0, 3)
          .map(
            (t, i) =>
              '<div class="wait-trade" style="animation-delay:' +
              i * 140 +
              'ms">' +
              waitIcon(t) +
              '<span class="t-side ' +
              (t.side === "buy" ? "side-buy" : t.side === "sell" ? "side-sell" : "side-swap") +
              '">' +
              esc(t.side ? t.side.charAt(0).toUpperCase() + t.side.slice(1) : "") +
              '</span><strong class="ellipsis">' +
              esc(tokenLabel(t)) +
              '</strong><span class="wait-time">' +
              ago(t.time) +
              "</span></div>"
          )
          .join("")
      : waitLoaded
        ? '<div class="wait-empty">No recent trades</div>'
        : '<div class="wait-trade"><span class="skel wait-trade-skel"></span></div>'.repeat(3);
  }
  async function loadWaitTrades() {
    if (fetching || destroyed || waitDone) return;
    fetching = true;
    const chains = feedChainsFor(s).filter((ch) => (ch === "solana" ? s.wallets.solana.length : s.wallets.evm.length));
    const results = await Promise.all(
      chains.map(async (ch) => {
        try {
          const r = await fetch(C.api + "?action=trades&feed=1&id=" + encodeURIComponent(s.id) + "&chain=" + ch);
          return await r.json();
        } catch (e) {
          return {};
        }
      })
    );
    fetching = false;
    if (destroyed || waitDone) return;
    trades = results.flatMap((r) => (Array.isArray(r.trades) ? r.trades : [])).sort((a, b) => b.time - a.time);
    waitBuys = results.map((r) => r.lastBuy).filter(Boolean);
    waitLoaded = true;
    updateWait();
  }
  function outside(e) {
    if (!e.target.closest(".lp-quality-wrap")) closeMenu();
  }
  function escape(e) {
    if (e.key === "Escape") closeMenu();
  }
  document.addEventListener("click", outside);
  document.addEventListener("keydown", escape);
  document.addEventListener("copylive:overview", updateWait);

  playBtn.onclick = () => {
    if (!player || !ready) return;
    if (playing) {
      manualPause = true;
      player.pause();
      playing = false;
      showStart();
    } else resumePlayback();
    sync();
  };
  function resumePlayback() {
    if (!player || !ready || destroyed) return;
    manualPause = false;
    // Twitch refuses to play while the player is covered. Remove our cover
    // before calling play, while still inside the user's click handler.
    resumePending = true;
    clearTimeout(waitFade);
    startOverlay.hidden = true;
    video.classList.remove("is-blocked", "is-preroll");
    wait.hidden = true;
    adLabel.hidden = true;
    void video.getBoundingClientRect();
    armBeforeStart();
    try {
      player.setMuted(muted);
      player.play();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!destroyed && resumePending && !playing) {
            try {
              player.play();
            } catch (_) {
              showStart();
            }
          }
        })
      );
    } catch (_) {
      showStart();
    }
  }
  startBtn.onclick = (e) => {
    e.stopPropagation();
    resumePlayback();
  };
  function armBeforeStart() {
    clearTimeout(autoplayWatch);
    autoplayWatch = setTimeout(() => {
      if (destroyed || playing) return;
      // If the browser still reports playback as pending, give a loading
      // stream a little longer. Explicit blocked/pause events show it now.
      let paused = true;
      try {
        paused = !player || player.isPaused();
      } catch (_) {}
      if (paused) {
        showStart();
        return;
      }
      autoplayWatch = setTimeout(() => {
        if (!destroyed && !playing) showStart();
      }, 6000);
    }, 4000);
  }
  muteBtn.onclick = () => {
    if (!player || !ready) return;
    muted = !muted;
    if (!muted && volume === 0) volume = 0.5;
    player.setVolume(volume);
    player.setMuted(muted);
    sync();
  };
  vol.oninput = () => {
    if (!player || !ready) return;
    volume = Number(vol.value) / 100;
    muted = volume === 0;
    player.setVolume(volume);
    player.setMuted(muted);
    sync();
  };
  qualityBtn.onclick = () => {
    if (menu.hidden) {
      renderMenu();
      menu.hidden = false;
      qualityBtn.setAttribute("aria-expanded", "true");
    } else closeMenu();
  };
  menu.onclick = (e) => {
    const b = e.target.closest("[data-quality]");
    if (!b || !player) return;
    const item = menu._list[+b.dataset.quality];
    player.setQuality(item.value);
    qualityBtn.textContent = item.name;
    closeMenu();
    qualityBtn.focus();
  };

  livePlayer = {
    s: s.id,
    update(ns) {
      updateWait();
    },
    destroy() {
      destroyed = true;
      clearTimeout(shrinkTimer);
      clearTimeout(pauseCheck);
      clearTimeout(autoplayWatch);
      clearInterval(timer);
      clearInterval(adPoll);
      clearTimeout(adTimer);
      clearTimeout(waitFallback);
      clearTimeout(waitFade);
      document.removeEventListener("click", outside);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("copylive:overview", updateWait);
      try {
        if (player) player.pause();
      } catch (e) {}
    },
  };
  for (const ch of feedChainsFor(s)) {
    const cached = ldCacheGet(C.api + "?action=trades&feed=1&id=" + encodeURIComponent(s.id) + "&chain=" + ch);
    if (cached && !cached.error) {
      trades.push(...(cached.trades || []));
      if (cached.lastBuy) waitBuys.push(cached.lastBuy);
      waitLoaded = true;
    }
  }
  trades.sort((a, b) => b.time - a.time);
  updateWait();
  loadWaitTrades();
  if (!state.overview && !state.overviewLoading) loadOverview();

  loadTwitchSdk()
    .then(() => {
      if (destroyed || !document.getElementById(id)) return;
      // Force layout before creating Twitch so it measures the full stage.
      void document.getElementById(id).getBoundingClientRect();
      player = new window.Twitch.Player(id, {
        channel: c.channel,
        parent: [location.hostname],
        width: "100%",
        height: "100%",
        controls: false,
        autoplay: true,
        muted: true,
        volume: 0.5,
      });
      const disableFrameFullscreen = () => {
        video.querySelectorAll("iframe").forEach((f) => {
          f.removeAttribute("allowfullscreen");
          const allow = f.getAttribute("allow") || "";
          const parts = allow
            .split(";")
            .map((x) => x.trim())
            .filter((x) => x && !/^fullscreen(?:\s|$)/i.test(x));
          if (!parts.some((x) => /^autoplay(?:\s|$)/i.test(x))) parts.push("autoplay");
          parts.push("fullscreen 'none'");
          const nextAllow = parts.join("; ");
          if (allow !== nextAllow) f.setAttribute("allow", nextAllow);
        });
      };
      disableFrameFullscreen();
      const P = window.Twitch.Player;
      player.addEventListener(P.READY, () => {
        disableFrameFullscreen();
        if (destroyed) return;
        ready = true;
        player.setMuted(muted);
        player.setVolume(volume);
        root.querySelectorAll(".lp-controls button, .lp-controls input").forEach((el) => {
          el.disabled = false;
        });
        startBtn.disabled = false;
        sync();
        player.play();
        armBeforeStart();
      });
      const onPlay = () => {
        if (!destroyed) started();
      };
      player.addEventListener(P.PLAY, onPlay);
      player.addEventListener(P.VIDEO_PLAY, onPlay);
      player.addEventListener(P.PLAYING, onPlay);

      function recover(blocked) {
        if (destroyed) return;
        playing = false;
        sync();
        clearTimeout(pauseCheck);
        if (manualPause) {
          showStart();
          return;
        }

        // If Twitch interrupts playback while shrinking, retry once at 400x300,
        // then restore the full-size, uncovered player and retry there.
        if (
          firstPlayAt &&
          !waitDone &&
          recoveryStep < 2 &&
          (video.classList.contains("is-preroll") || recoveryStep > 0)
        ) {
          pauseCheck = setTimeout(() => {
            if (destroyed || playing || manualPause) return;
            recoveryStep++;
            shrunkAt = Date.now();
            if (recoveryStep === 2) {
              keepFull = true;
              clearStart();
              video.classList.remove("is-preroll");
              wait.hidden = true;
              adLabel.hidden = true;
            }
            void video.getBoundingClientRect();
            try {
              player.setMuted(true);
              muted = true;
              player.play();
            } catch (_) {}
            clearTimeout(autoplayWatch);
            autoplayWatch = setTimeout(() => {
              if (!destroyed && !playing) recover(false);
            }, 4000);
          }, 650);
          return;
        }
        if (blocked || recoveryStep >= 2) {
          showStart();
          return;
        }
        pauseCheck = setTimeout(() => {
          if (!destroyed && !playing) showStart();
        }, 700);
      }
      const paused = () => recover(false);
      player.addEventListener(P.PAUSE, paused);
      player.addEventListener(P.VIDEO_PAUSE, paused);
      player.addEventListener(P.PLAYBACK_BLOCKED, () => recover(true));
      let pausedPolls = 0;
      timer = setInterval(() => {
        if (destroyed) return;
        sync();
        if (!ready) return;
        let isPaused = false;
        try {
          isPaused = player.isPaused();
        } catch (_) {}
        if (playing) {
          pausedPolls = 0;
          return;
        }
        if (firstPlayAt && isPaused) {
          pausedPolls++;
          if (pausedPolls >= 2 && !video.classList.contains("is-blocked") && Date.now() - shrunkAt >= 2500) {
            pausedPolls = 0;
            recover(false);
          }
        } else pausedPolls = 0;
      }, 1000);
    })
    .catch(() => {
      if (destroyed) return;
      q(".lp-video").innerHTML =
        '<div class="player-empty"><span class="avatar">' +
        avatarHtml(s) +
        '</span><span class="pe-name">' +
        esc(s.name) +
        '</span><span class="pe-msg">Twitch player unavailable.</span></div>';
    });
  // Keep the waiting card current while the viewer waits.
  const refresh = setInterval(() => {
    if (destroyed || waitDone) {
      clearInterval(refresh);
      return;
    }
    loadWaitTrades();
  }, 15000);
}

export function renderPlayer(s) {
  const c = (s.live && s.liveChannel) || s.channels[0];
  const url = embedUrl(c);
  const p = $("player");
  if (!s.live) {
    renderHighlights(s);
    return;
  }
  stopReel();
  if (url) {
    renderLivePlayer(s, c, url);
  } else {
    p.innerHTML =
      '<div class="player-empty"><span class="avatar">' +
      avatarHtml(s) +
      '</span><span class="pe-name">' +
      esc(s.name) +
      '</span><span class="pe-msg">' +
      (c ? "Stream unavailable here." : "No channel linked.") +
      "</span>" +
      "</div>";
  }
}
let syncingHistory = false;

export function selectStreamer(id, initial) {
  const s = state.streamers.find((x) => x.id === id);
  if (!s) return;
  const changed = state.selected !== id;
  const fromHome = !state.selected || document.body.classList.contains("welcome-mode");
  state.selected = id;
  leaveWelcome();
  if (!initial && !syncingHistory) {
    const u = new URL(location.href);
    u.searchParams.set("s", id);
    if (document.body.classList.contains("page-open")) u.hash = "";
    if (fromHome && !location.hash) history.pushState({ copyliveHome: false }, "", u);
    else history.replaceState(history.state, "", u);
  }
  if (changed || initial) {
    SW.feedReadyFor = null;
    SW.feedSeenFor = null;
    state.trades = [];
    state.current = null;
    state.tokenPicked = false;
    state.feedSession = null;
    state.seen = new Set();
    state.feedLoading = true;
    if (changed && typeof SW !== "undefined" && $("tradePanel") && !SW.busy) {
      SW.token = null;
      SW.quote = null;
      SW.seq++;
      SW.tokenSeq++;
      SW.explicitSelection = false;
      ldSet("feed", "", "");
      swBuild();
    }
    feedLoading();
    renderStageHead(s);
    renderPlayer(s);
    const chains = feedChainsFor(s);
    const latestChain =
      s.platform === "spark" && s.defaultChain ? ovRow(s.id)?.lastToken?.chain || s.defaultChain : null;
    state.feedChain =
      state.chain !== "all" && chains.includes(state.chain)
        ? state.chain
        : latestChain && chains.includes(latestChain)
          ? latestChain
          : chains[0] || "solana";
    renderFeedChains(s);
    const savedToken = !state.current ? swSavedToken(s.id) : null;
    if (savedToken && (state.chain === "all" || savedToken.chain === state.chain)) state.current = savedToken;
    renderTokenBar();
    if (SW_PRE.id !== s.id) swPreload(s.id, true);
    loadTrades();
    swRememberToken();
  }
  renderSidebar();
  if (!initial && document.body.classList.contains("page-open") && !location.hash) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
  if (!initial && window.innerWidth <= 900) showPanel("stage");
  if (!initial && document.body.classList.contains("page-open")) location.hash = "";
}

export function initWelcomeNavigation() {
  const goHome = () => {
    stopReel();
    const player = $("player");
    if (player) player.innerHTML = "";
    SW_PRE.seq++;
    SW_PRE.id = null;
    if (!SW.busy) {
      SW.token = null;
      SW.quote = null;
      SW.seq++;
      SW.tokenSeq++;
      SW.explicitSelection = false;
      SW.feedReadyFor = null;
      SW.feedSeenFor = null;
    }
    state.selected = null;
    state.trades = [];
    state.current = null;
    state.tokenPicked = false;
    state.feedSession = null;
    state.seen = new Set();
    state.feedLoading = false;
    document.body.classList.remove("welcome-trade");
    document.body.classList.add("welcome-mode");
    if (document.documentElement.classList.contains("theater-mode")) {
      document.querySelector(".theater-restore")?.click();
    }
    $("mainLayout").hidden = false;
    $("pageView").hidden = true;
    document.body.classList.remove("page-open");
    $("tradeDock")?.classList.remove("profile-dock");
    showPanel("stage");
    if (window.innerWidth <= 768) {
      document.body.dataset.mView = "live";
      document.querySelectorAll(".m-nav-btn").forEach((b) => {
        const active = b.dataset.mNav === "live";
        b.classList.toggle("is-active", active);
        if (active) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    renderSidebar();
    document.dispatchEvent(new CustomEvent("copylive:streamers"));
  };

  const brand = document.querySelector(".topbar .brand");
  brand?.addEventListener("click", (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const u = new URL(location.href);
    u.searchParams.delete("s");
    u.hash = "";
    const hadHash = !!location.hash;
    if (u.href !== location.href) history.pushState({ copyliveHome: true }, "", u);
    goHome();
    if (hadHash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  });

  window.addEventListener("popstate", () => {
    const oldPage = document.body.classList.contains("page-open");
    const isPage = location.hash.startsWith("#/profile") || location.hash.startsWith("#/s/");
    if (oldPage || isPage) window.dispatchEvent(new HashChangeEvent("hashchange"));
    const id = new URLSearchParams(location.search).get("s");
    if (!id) {
      if (state.selected || !document.body.classList.contains("welcome-mode")) {
        // Preserve profile routing when traversing between profile and streamer pages.
        if (!isPage) goHome();
        else {
          stopReel();
          $("player").innerHTML = "";
          state.selected = null;
          document.body.classList.add("welcome-mode");
          renderSidebar();
        }
      }
      return;
    }
    const s = state.streamers.find((x) => x.id === id);
    if (s && state.selected !== id) {
      syncingHistory = true;
      try {
        selectStreamer(id, true);
      } finally {
        syncingHistory = false;
      }
    }
  });
}

/** Switch active panel on mobile viewports. */
export function showPanel(p) {
  const l = document.querySelector(".layout");
  l.classList.remove("show-stage", "show-feed", "show-playlist");
  l.classList.add("show-" + p);
  document.querySelectorAll(".m-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.panel === p));
}

/** Initialize desktop theater mode toggle and keyboard shortcut (T). */
export function initTheaterMode() {
  (() => {
    const key = "copylive.theater";
    const desktop = window.matchMedia("(min-width:901px)");
    const layout = $("mainLayout"),
      player = $("player");
    const sidebar = layout.querySelector(".playlist");
    let enabled = !!store.get(key, false);

    const rail = document.createElement("aside");
    rail.className = "theater-rail panel";
    rail.setAttribute("aria-label", "Collapsed streamer sidebar");
    rail.innerHTML =
      '<button type="button" class="icon-btn theater-restore" aria-label="Show streamers" data-ti-tip="Show streamers (T)" aria-keyshortcuts="T"><svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M7.5 3v14m3-9 2 2-2 2"/></svg></button><span class="theater-rail-label">Streamers</span>';
    layout.insertBefore(rail, sidebar.nextSibling);

    const icon =
      '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="4" width="16.4" height="12" rx="2"/><path d="M7 8 5 10l2 2m6-4 2 2-2 2"/></svg>';

    function sync() {
      document.documentElement.classList.toggle("theater-mode", enabled);
      sidebar.inert = enabled && desktop.matches;
      rail.inert = !enabled || !desktop.matches;
      rail.setAttribute("aria-hidden", String(!enabled || !desktop.matches));
      player.querySelectorAll("[data-theater]").forEach((b) => {
        const label = enabled ? "Exit theater mode" : "Theater mode";
        b.setAttribute("aria-pressed", String(enabled));
        b.setAttribute("aria-label", label);
        b.dataset.tiTip = label + " (T)";
      });
    }
    function install() {
      const live = player.querySelector(".lp-controls");
      const nav = player.querySelector(".hl-nav");
      const host = live || nav;
      if (!host || host.querySelector("[data-theater]")) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = (live ? "lp-btn" : "icon-btn") + " theater-toggle";
      b.setAttribute("data-theater", "");
      b.setAttribute("aria-keyshortcuts", "T");
      b.innerHTML = icon;
      host.appendChild(b);
      sync();
    }
    function set(on, persist = true) {
      enabled = !!on;
      if (persist) store.set(key, enabled);
      sync();
    }
    player.addEventListener("click", (e) => {
      if (e.target.closest("[data-theater]")) set(!enabled);
    });
    rail.querySelector("button").onclick = () => {
      set(false);
      const b = player.querySelector("[data-theater]");
      if (b && b.getClientRects().length) b.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", (e) => {
      if (!desktop.matches || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing)
        return;
      if (String(e.key).toLowerCase() !== "t") return;
      const t = e.target;
      if (t && (t.isContentEditable || (t.closest && t.closest('input,textarea,select,[contenteditable="true"]'))))
        return;
      if (layout.hidden || !layout.getClientRects().length) return;
      if ([...document.querySelectorAll(".modal")].some((m) => !m.hidden && getComputedStyle(m).display !== "none"))
        return;
      e.preventDefault();
      set(!enabled);
    });
    window.addEventListener("storage", (e) => {
      if (e.key === key) {
        try {
          set(JSON.parse(e.newValue || "false"), false);
        } catch (_) {}
      }
    });
    desktop.addEventListener("change", sync);
    new MutationObserver((records) => {
      if (records.some((r) => r.addedNodes.length)) install();
    }).observe(player, { childList: true, subtree: true });
    install();
    sync();
  })();
}
