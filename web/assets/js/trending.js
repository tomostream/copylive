/**
 * Trending tokens sidebar list derived from live streamer buy activity.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { $, esc, chainLabel, avatarHtml } from "./utils.js";
import { tokenText, tokenLabel, usd, priceText, pctText, pnlClass, metric, ago } from "./format.js";
import { ldFail, ldRows } from "./api.js";
import { periodBar, tooltipData } from "./pnl.js";
import { overviewSkeleton, retryOverview, loadOverview } from "./streamers.js";

export function renderTrending() {
  const win = state.trendWin || "7d";
  $("sideTitle").innerHTML = 'Trending <span class="count">' + win + "</span>";
  const ov = state.overview;
  if (!ov) {
    $("playlist").innerHTML = periodBar(state.side === "trending" ? "trendWin" : "pnlWin") + overviewSkeleton();
    loadOverview();
    return;
  }
  if (ov.error) {
    $("playlist").innerHTML = ldFail("Could not load trending tokens.", "trending", retryOverview);
    return;
  }
  const source = ov.trendingWindows ? ov.trendingWindows[win] || [] : ov.trending || [];
  const list = source.filter((t) => state.chain === "all" || t.chain === state.chain);
  if (!list.length && ov.pending > 0) {
    $("playlist").innerHTML = periodBar("trendWin") + ldRows("trending", 5);
    return;
  }
  if (!list.length) {
    $("playlist").innerHTML =
      periodBar("trendWin") +
      '<div class="feed-empty">No streamer buys recorded in the last ' +
      win +
      (state.chain !== "all" ? " on " + chainLabel(state.chain) : "") +
      ".</div>";
    return;
  }
  $("playlist").innerHTML =
    periodBar("trendWin") +
    list
      .map((t, i) => {
        const icon = t.icon
          ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
          : esc(tokenText(t).slice(0, 2));
        const m = t.market || {};
        const buyers = (t.buyerIds || []).map((id) => state.streamers.find((s) => s.id === id)).filter(Boolean);
        const avatars =
          buyers
            .slice(0, 3)
            .map((s) => '<span class="buyer-avatar" title="' + esc(s.name) + '">' + avatarHtml(s) + "</span>")
            .join("") + (buyers.length > 5 ? '<span class="buyer-more">+' + (buyers.length - 5) + "</span>" : "");
        const info = [
          tokenLabel(t) + " · " + chainLabel(t.chain),
          t.buyerCount +
            (t.buyerCount === 1 ? " streamer bought · " : " streamers bought · ") +
            t.buys +
            (t.buys === 1 ? " buy" : " buys"),
          "Buy volume: " + usd(t.buyVolume),
          "First in: " + (t.firstName || "—") + (t.firstBuy ? " · " + ago(t.firstBuy) : ""),
          "Price: " + priceText(m.price) + " · 24h: " + pctText(m.change24h),
          (m.fdv ? "FDV: " : "Market cap: ") + usd(m.marketCap) + " · Liquidity: " + usd(m.liquidity),
          buyers.length ? "Buyers: " + buyers.map((x) => x.name).join(", ") : "",
        ]
          .filter(Boolean)
          .join("\n");
        return (
          '<div class="t-item sr tr-rich tidy-row tidy-trend" data-trend="' +
          i +
          '">' +
          '<span class="avatar tr-avatar">' +
          icon +
          '</span><span class="sr-body">' +
          '<span class="sr-line sr-title"><span class="s-name"><span class="ellipsis">' +
          esc(tokenLabel(t)) +
          "</span></span></span>" +
          '<span class="sr-line sr-social"><span class="ellipsis">' +
          t.buyerCount +
          (t.buyerCount === 1 ? " streamer bought" : " streamers bought") +
          " · " +
          usd(t.buyVolume) +
          "</span></span>" +
          '<span class="sr-line sr-chainline"><span class="s-chains"><span class="cbadge"><i class="cdot c-' +
          t.chain +
          '"></i>' +
          esc(C.chains[t.chain].short) +
          '</span></span><span class="buyer-stack" title="' +
          esc((t.streamers || []).join(", ")) +
          '">' +
          avatars +
          "</span></span>" +
          '<span class="sr-trend-action"><button class="btn btn-buy btn-sm" data-trend-buy="' +
          i +
          '">Buy</button></span>' +
          '<span class="sr-visible-details">' +
          '<span class="sr-visible-line"><span class="detail-l">First buyer</span><span class="ellipsis">' +
          esc(t.firstName || "—") +
          (t.firstBuy ? " · " + ago(t.firstBuy) : "") +
          "</span></span>" +
          '<span class="metric-grid four">' +
          metric(
            "Price",
            '<span title="' + esc(m.price != null ? String(m.price) : "") + '">' + priceText(m.price) + "</span>"
          ) +
          metric("24h", pctText(m.change24h), pnlClass(m.change24h)) +
          metric(m.fdv ? "FDV" : "Mkt cap", usd(m.marketCap)) +
          metric("Liquidity", usd(m.liquidity)) +
          "</span></span>" +
          "</span></div>"
        );
      })
      .join("");
  $("playlist")._trend = list;
}
