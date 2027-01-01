/**
 * PnL leaderboard view (D1 ranges: 24H, 7D, 30D, All) and stat tooltips.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { $, esc, avatarHtml, chainBadges, displayChains, platformName } from "./utils.js";
import { usd, fmtUsd, pnlClass, metric, pctText, winText, fmtViewers, ago, tokenLabel } from "./format.js";
import { ldRows, ldFail } from "./api.js";
import { STAGE_PLATFORM_ICONS } from "./player.js";
import { baseList, pinFollowed, starHtml, ovRow, overviewSkeleton, retryOverview, loadOverview } from "./streamers.js";

export function periodBar(kind) {
  const cur = state[kind] || "7d";
  const opts =
    kind === "pnlWin"
      ? [
          ["24h", "24H"],
          ["7d", "7D"],
          ["30d", "30D"],
          ["all", "All"],
        ]
      : [
          ["24h", "24h"],
          ["7d", "7d"],
          ["30d", "30d"],
        ];
  return (
    '<div class="period-bar"><div class="seg" role="group" aria-label="Time period">' +
    opts
      .map(
        ([w, lbl]) =>
          '<button class="seg-btn' +
          (cur === w ? " is-active" : "") +
          '" data-period="' +
          kind +
          '" data-value="' +
          w +
          '" aria-pressed="' +
          (cur === w) +
          '">' +
          lbl +
          "</button>"
      )
      .join("") +
    "</div></div>"
  );
}
export function tooltipData(text) {
  return '<span hidden class="sr-info" data-info="' + esc(text) + '"></span>';
}
export function streamerStatsText(r, w, win) {
  const lines = [];
  if (w && w.trades > 0) {
    lines.push(win + " realized PnL: " + fmtUsd(w.pnl));
    lines.push("Volume: " + usd(w.volume) + " · Trades: " + w.trades + " · Win rate: " + winText(w));
    if (w.best)
      lines.push(
        "Best trade: " +
          tokenLabel(w.best) +
          " " +
          fmtUsd(w.best.pnl) +
          (w.best.pct != null ? " (" + pctText(w.best.pct) + ")" : "")
      );
    if (w.top && w.top.length) lines.push("Top tokens: " + w.top.map((t) => tokenLabel(t)).join(", "));
    if (w.partial) lines.push("Some cost basis is missing");
  } else if (r) lines.push(noDataText(r) || "No trades in the last " + win);
  if (r && r.lastToken) lines.push("Last trade: " + tokenLabel(r.lastToken) + " · " + ago(r.lastToken.time));
  return lines.join("\n");
}
export function streamerTop(s, right, extra, detail, info) {
  const main = (s.live && s.liveChannel) || s.channels[0];
  const live =
    '<span class="badge-live"><i class="live-dot"></i>LIVE</span>' +
    (s.viewers != null ? '<span class="viewers" title="Viewers">' + fmtViewers(s.viewers) + "</span>" : "");
  const status =
    right ||
    (s.live
      ? live
      : '<span class="sr-live" title="' +
        esc(s.lastLive ? "Last live " + new Date(s.lastLive * 1000).toLocaleString("en-US") : "Offline") +
        '">' +
        (s.lastLive ? "Last live " + ago(s.lastLive) : "Offline") +
        "</span>");
  return (
    '<span class="avatar">' +
    avatarHtml(s) +
    '</span><span class="sr-body">' +
    '<span class="sr-line sr-title">' +
    (extra || "") +
    '<span class="s-name"><span class="ellipsis">' +
    esc(s.name) +
    "</span></span></span>" +
    '<span class="sr-star">' +
    starHtml(s.id) +
    "</span>" +
    '<span class="sr-line sr-social' +
    ((main ? main.platform : s.platform) === "spark" ? ' sr-spark">' + STAGE_PLATFORM_ICONS.spark : '">') +
    '<span class="ellipsis">' +
    esc(platformName(main ? main.platform : s.platform)) +
    (s.x ? " · @" + esc(s.x) : "") +
    "</span></span>" +
    '<span class="sr-status">' +
    status +
    "</span>" +
    '<span class="sr-line sr-chainline"><span class="s-chains">' +
    chainBadges(displayChains(s)) +
    "</span></span>" +
    (info ? tooltipData(info) : "")
  );
}
export function streamerEnd() {
  return "</span></button>";
}
export function streamerOpen(s, cls) {
  return (
    '<button class="s-item sr tidy-row ' +
    (cls || "") +
    (s.live ? " is-live" : "") +
    (s.id === state.selected ? " is-active" : "") +
    '" data-id="' +
    esc(s.id) +
    '">'
  );
}
export function noDataText(r) {
  if (!r) return state.overview && state.overview.pending ? "Loading trades…" : "—";
  if (r.status === "loading") return "Loading trades…";
  if (r.status === "no_wallet") return "No public wallet";
  if (r.status === "unverified_wallet") return "No recent onchain trades";
  if (r.status === "unavailable") return "No recent onchain trades";
  if (r.status === "no_recent") return "No recent onchain trades";
  return "";
}
const d1PnlCache = new Map();
const d1PnlInFlight = new Set();
export async function loadD1Pnl(range, chain) {
  if (!C.d1Api) return;
  const key = range + "|" + chain;
  if (d1PnlInFlight.has(key)) return;
  d1PnlInFlight.add(key);
  try {
    const r = await fetch(C.d1Api + "/pnl?range=" + encodeURIComponent(range) + "&chain=" + encodeURIComponent(chain));
    if (!r.ok) throw new Error("d1_http_" + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.pnl)) throw new Error("d1_bad_json");
    d1PnlCache.set(key, { at: Date.now(), data: j.pnl, ok: true });
  } catch {
    d1PnlCache.set(key, { at: Date.now(), data: null, ok: false });
  } finally {
    d1PnlInFlight.delete(key);
    if (state.side === "pnl") renderPnl();
  }
}
export function renderPnl() {
  const win = state.pnlWin || "7d";
  const winLabel = win === "all" ? "All" : win.toUpperCase();
  $("sideTitle").innerHTML = 'PnL <span class="count">' + winLabel + "</span>";
  const d1Key = win + "|" + state.chain;
  const d1Entry = d1PnlCache.get(d1Key);
  const d1Fresh = d1Entry && Date.now() - d1Entry.at < 60000;
  if (C.d1Api && !d1Fresh && !d1PnlInFlight.has(d1Key)) {
    loadD1Pnl(win, state.chain);
  }

  // Use D1 persisted leaderboard when available and populated
  if (d1Entry && d1Entry.ok && Array.isArray(d1Entry.data) && d1Entry.data.length > 0) {
    const d1ById = new Map(d1Entry.data.map((r) => [r.id, r]));
    const rows = baseList().map((s) => ({ s, d: d1ById.get(s.id) || null }));
    if (!rows.length) {
      $("playlist").innerHTML =
        periodBar("pnlWin") +
        '<div class="feed-empty">' +
        (state.followOnly ? "You are not following any streamers yet." : "No streamers match.") +
        "</div>";
      return;
    }
    const active = rows.filter((x) => x.d && x.d.trades > 0);
    const inactive = rows.filter((x) => !(x.d && x.d.trades > 0));
    active.sort((a, b) => {
      const diff = (b.d.realizedPnlUsd || 0) - (a.d.realizedPnlUsd || 0);
      if (diff !== 0) return diff;
      return (b.d.volumeUsd || 0) - (a.d.volumeUsd || 0);
    });
    const top = active
      .map(({ s, d }, i) => {
        const wObj = {
          pnl: d.realizedPnlUsd,
          volume: d.volumeUsd,
          trades: d.trades,
          winRate: d.winRate,
          wins: d.wins,
          closed: (d.wins || 0) + (d.losses || 0),
        };
        const extra =
          '<span class="sr-visible-details">' +
          '<span class="metric-grid four">' +
          metric(
            "Realized PnL",
            '<span class="' + pnlClass(d.realizedPnlUsd) + '">' + fmtUsd(d.realizedPnlUsd) + "</span>",
            "",
            "Realized PnL from matched buys and sells"
          ) +
          metric("Volume", usd(d.volumeUsd)) +
          metric("Trades", String(d.trades)) +
          metric(
            "Win rate",
            winText(wObj),
            "",
            (d.wins || 0) + " winning / " + ((d.wins || 0) + (d.losses || 0)) + " closed"
          ) +
          "</span>" +
          '<span class="sr-visible-line"><span class="detail-l">Activity</span><span class="ellipsis">' +
          (d.buys || 0) +
          " buys · " +
          (d.sells || 0) +
          " sells" +
          (d.lastTradeAt ? " · " + ago(d.lastTradeAt) : "") +
          "</span></span></span>";
        return (
          streamerOpen(s, "p-rich") +
          streamerTop(
            s,
            "",
            '<span class="sr-rank">' + (i + 1) + "</span>",
            "",
            streamerStatsText(null, wObj, winLabel)
          ) +
          extra +
          streamerEnd()
        );
      })
      .join("");
    const bottom = inactive
      .map(({ s }) => streamerOpen(s, "sr-muted") + streamerTop(s, "", "", "", "") + streamerEnd())
      .join("");
    $("playlist").innerHTML =
      periodBar("pnlWin") +
      top +
      (inactive.length
        ? '<div class="sr-group">No trades in this period <span class="count">' +
          inactive.length +
          "</span></div>" +
          bottom
        : "");
    return;
  }

  // While D1 is loading for the first time and live overview isn't ready, show skeleton
  const ov = state.overview;
  if (!ov) {
    $("playlist").innerHTML = periodBar("pnlWin") + overviewSkeleton();
    loadOverview();
    return;
  }
  if (ov.error && (!d1Entry || d1PnlInFlight.has(d1Key))) {
    $("playlist").innerHTML = periodBar("pnlWin") + overviewSkeleton();
    return;
  }
  if (ov.error) {
    $("playlist").innerHTML =
      periodBar("pnlWin") + '<div class="feed-empty">No trades recorded for this period yet.</div>';
    return;
  }

  // Graceful fallback to live overview windows
  const ovWin = win === "all" ? "30d" : win;
  const byId = new Map((ov.pnl || []).map((r) => [r.id, r]));
  const rows = baseList().map((s) => {
    const r = byId.get(s.id);
    return { s, r, w: r && r.windows ? r.windows[ovWin] || r.windows["7d"] : null };
  });
  if (!rows.length) {
    $("playlist").innerHTML =
      periodBar("pnlWin") +
      '<div class="feed-empty">' +
      (state.followOnly ? "You are not following any streamers yet." : "No streamers match.") +
      "</div>";
    return;
  }
  const active = rows.filter((x) => x.w && x.w.trades > 0);
  const pendingRows = rows.filter(
    (x) => !(x.w && x.w.trades > 0) && ((x.r && x.r.status === "loading") || (!x.r && ov.pending > 0))
  );
  const inactive = rows.filter((x) => !(x.w && x.w.trades > 0) && !pendingRows.includes(x));
  active.sort((a, b) => {
    const ap = a.w.pnl,
      bp = b.w.pnl;
    if (ap == null && bp != null) return 1;
    if (bp == null && ap != null) return -1;
    if (ap != null && bp != null && ap !== bp) return bp - ap;
    return (b.w.volume || 0) - (a.w.volume || 0);
  });
  const top = active
    .map(({ s, r, w }, i) => {
      const best = w.best;
      const extra =
        '<span class="sr-visible-details">' +
        '<span class="metric-grid four">' +
        metric(
          "Realized PnL",
          '<span class="' + pnlClass(w.pnl) + '">' + fmtUsd(w.pnl) + "</span>",
          "",
          w.partial
            ? "Calculated from matched buys and sells; some cost basis is missing"
            : "Realized PnL from matched buys and sells"
        ) +
        metric("Volume", usd(w.volume)) +
        metric("Trades", String(w.trades)) +
        metric("Win rate", winText(w), "", w.closed + " matched sells, " + w.wins + " profitable") +
        "</span>" +
        '<span class="sr-visible-line"><span class="detail-l">Best trade</span><span class="ellipsis">' +
        (best
          ? "<b>" +
            esc(tokenLabel(best)) +
            '</b> <span class="' +
            pnlClass(best.pnl) +
            '">' +
            fmtUsd(best.pnl) +
            (best.pct != null ? " (" + pctText(best.pct) + ")" : "") +
            "</span>"
          : "—") +
        "</span></span></span>";
      return (
        streamerOpen(s, "p-rich") +
        streamerTop(s, "", '<span class="sr-rank">' + (i + 1) + "</span>", "", streamerStatsText(r, w, winLabel)) +
        extra +
        streamerEnd()
      );
    })
    .join("");
  const bottom = inactive
    .map(
      ({ s, r }) =>
        streamerOpen(s, "sr-muted") + streamerTop(s, "", "", "", streamerStatsText(r, null, winLabel)) + streamerEnd()
    )
    .join("");
  $("playlist").innerHTML =
    periodBar("pnlWin") +
    top +
    (pendingRows.length ? ldRows("pnl", Math.min(3, pendingRows.length)) : "") +
    (inactive.length
      ? '<div class="sr-group">No trades in this period <span class="count">' +
        inactive.length +
        "</span></div>" +
        bottom
      : "");
}

let srTip = null;
export function hideSrTip() {
  if (srTip) srTip.hidden = true;
}
$("playlist").addEventListener("mouseover", (e) => {
  const row = e.target.closest(".tidy-row");
  const data = row && row.querySelector(".sr-info");
  if (!data || !data.dataset.info) {
    hideSrTip();
    return;
  }
  if (!srTip) {
    srTip = document.createElement("div");
    srTip.className = "sr-tooltip";
    srTip.setAttribute("role", "tooltip");
    document.body.appendChild(srTip);
  }
  srTip.textContent = data.dataset.info;
  srTip.hidden = false;
  const rect = row.getBoundingClientRect();
  const tw = srTip.getBoundingClientRect();
  srTip.style.left = Math.max(8, Math.min(rect.right + 8, window.innerWidth - tw.width - 8)) + "px";
  srTip.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - tw.height - 8)) + "px";
});
$("playlist").addEventListener("mouseleave", hideSrTip);
$("playlist").addEventListener("scroll", hideSrTip);
document.addEventListener("click", hideSrTip);
