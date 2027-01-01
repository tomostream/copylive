/**
 * Desktop ticker with recent trades across all streamers.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { esc, short, chainLabel } from "./utils.js";
import { fmtNum, ago, tokenUnknown } from "./format.js";
import { selectStreamer } from "./player.js";
import { swOpen } from "./swap/index.js";
import { renderTokenBar } from "./tokenbar.js";

const desktop = window.matchMedia("(min-width: 769px)");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const SPEED = 32; // pixels per second

export function initTicker() {
  const root = document.getElementById("tradeTicker");
  if (!root) return;
  const track = root.querySelector(".trade-ticker-track");
  const groups = [...root.querySelectorAll(".trade-ticker-group")];
  const items = new Map();
  let animation = null;
  let timer = null;
  let busy = false;
  let width = 0;

  const tokenText = (t) => {
    if (!tokenUnknown(t)) return "$" + String(t.symbol).replace(/^\$/, "");
    return short(t.mint || "", 3).replace("...", "…");
  };

  function itemHtml(t, clone) {
    const s = state.streamers.find((x) => x.id === t.streamerId);
    const name = (s && s.name) || t.name || t.streamerId;
    const avatar = (s && s.avatar) || t.avatar;
    const tab = clone ? ' tabindex="-1"' : "";
    const id = esc(t.id);
    const initial = String(name).trim().slice(0, 1).toUpperCase();
    const amount =
      t.quoteSymbol && t.quoteAmount > 0
        ? fmtNum(t.quoteAmount) + " " + esc(t.quoteSymbol)
        : t.usdValue > 0
          ? "$" + fmtNum(t.usdValue)
          : "";
    const buy = t.side === "buy";
    return (
      '<span class="trade-ticker-item" data-ticker-id="' +
      id +
      '">' +
      '<button type="button" class="trade-ticker-streamer" data-ticker-action="streamer" data-id="' +
      id +
      '"' +
      tab +
      ">" +
      '<span class="trade-ticker-avatar">' +
      (avatar ? '<img src="' + esc(avatar) + '" alt="" referrerpolicy="no-referrer">' : esc(initial)) +
      "</span>" +
      '<span class="trade-ticker-name">' +
      esc(name) +
      "</span></button> " +
      '<span class="trade-ticker-side ' +
      (buy ? "is-buy" : "is-sell") +
      '">' +
      (buy ? "bought" : "sold") +
      "</span> " +
      '<button type="button" class="trade-ticker-token" data-ticker-action="token" data-id="' +
      id +
      '"' +
      tab +
      ' title="Open ' +
      esc(tokenText(t)) +
      " on " +
      esc(chainLabel(t.chain)) +
      '">' +
      esc(tokenText(t)) +
      "</button>" +
      '<i class="cdot c-' +
      esc(t.chain) +
      '" aria-label="' +
      esc(chainLabel(t.chain)) +
      '"></i>' +
      (amount ? '<span class="trade-ticker-dot">·</span><span>' + amount + "</span>" : "") +
      '<span class="trade-ticker-dot">·</span><span class="trade-ticker-time">' +
      esc(ago(t.time)) +
      '</span><span class="trade-ticker-sep" aria-hidden="true">•</span></span>'
    );
  }

  function currentOffset() {
    if (!animation) return 0;
    const transform = getComputedStyle(track).transform;
    if (!transform || transform === "none") return 0;
    return Math.abs(new DOMMatrixReadOnly(transform).m41);
  }

  function restartAnimation(offset = 0) {
    const nextWidth = groups[0].getBoundingClientRect().width;
    if (animation) {
      animation.cancel();
      animation = null;
    }
    width = nextWidth;
    if (!width || reduced.matches || !desktop.matches || !items.size) return;
    const duration = (width / SPEED) * 1000;
    animation = track.animate(
      [{ transform: "translate3d(0, 0, 0)" }, { transform: "translate3d(" + -width + "px, 0, 0)" }],
      { duration, iterations: Infinity, easing: "linear" }
    );
    animation.currentTime = ((offset % width) / SPEED) * 1000;
    if (root.matches(":hover") || root.contains(document.activeElement)) animation.pause();
  }

  function append(list) {
    if (!list.length) return;
    const offset = currentOffset();
    root.hidden = false;
    groups.forEach((g, i) => g.insertAdjacentHTML("beforeend", list.map((t) => itemHtml(t, i > 0)).join("")));
    list.forEach((t) => items.set(t.id, t));
    restartAnimation(offset);
  }

  // Fill wide screens only if there are too few trades to cover the viewport.
  function fill() {
    const first = groups[0];
    if (!items.size || !desktop.matches) return;
    let copies = first.querySelectorAll(".trade-ticker-item").length;
    let guard = 0;
    while (first.getBoundingClientRect().width < root.clientWidth && guard++ < 10) {
      const list = [...items.values()];
      groups.forEach((g, i) => g.insertAdjacentHTML("beforeend", list.map((t) => itemHtml(t, true)).join("")));
    }
    if (first.querySelectorAll(".trade-ticker-item").length !== copies) restartAnimation(currentOffset());
  }

  function updateTimes() {
    root.querySelectorAll(".trade-ticker-item").forEach((el) => {
      const t = items.get(el.dataset.tickerId);
      const time = el.querySelector(".trade-ticker-time");
      if (t && time) {
        const value = ago(t.time);
        if (time.textContent !== value) time.textContent = value;
      }
    });
  }

  let pendingTrim = null;
  function trimIfNeeded() {
    if (!pendingTrim) return;
    // Rebuild only at the beginning of a loop, where replacing the content is seamless.
    const list = pendingTrim;
    pendingTrim = null;
    groups.forEach((g) => (g.innerHTML = ""));
    items.clear();
    if (animation) {
      animation.cancel();
      animation = null;
    }
    append(list);
    fill();
  }

  async function refresh() {
    if (!desktop.matches || busy || document.hidden || !C.d1Api) return;
    busy = true;
    try {
      const r = await fetch(C.d1Api + "/ticker", { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json();
      if (!Array.isArray(j.trades)) return;
      const cutoff = Math.floor(Date.now() / 1000) - 86400;
      const trades = j.trades.filter((t) => t && t.id && Number(t.time) >= cutoff);
      const additions = [];
      for (const t of trades) {
        const old = items.get(t.id);
        if (!old) additions.push(t);
      }
      if (items.size + additions.length > 90) {
        pendingTrim = trades;
      } else {
        // Oldest new trade first, so the newest ones appear later at the end of the strip.
        append(items.size ? additions.slice().reverse() : additions);
        fill();
      }
      updateTimes();
    } catch {
      // Keep the current ticker if a refresh fails.
    } finally {
      busy = false;
    }
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ticker-action]");
    if (!b) return;
    const t = items.get(b.dataset.id);
    if (!t) return;
    if (b.dataset.tickerAction === "streamer") {
      selectStreamer(t.streamerId);
      return;
    }
    // Open the token in the swap panel without executing a trade.
    if (!state.selected) selectStreamer(t.streamerId);
    state.current = { ...t };
    state.tokenPicked = true;
    renderTokenBar();
    swOpen({ ...t }, "buy", true);
  });
  root.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.closest(".trade-ticker-avatar")) return;
      const item = img.closest(".trade-ticker-item");
      const t = item && items.get(item.dataset.tickerId);
      img.parentElement.textContent = String((t && t.name) || "?")
        .slice(0, 1)
        .toUpperCase();
    },
    true
  );
  const pause = () => {
    if (animation) animation.pause();
  };
  const resume = () => {
    if (animation && !root.matches(":hover") && !root.contains(document.activeElement)) animation.play();
  };
  root.addEventListener("mouseenter", pause);
  root.addEventListener("mouseleave", resume);
  root.addEventListener("focusin", pause);
  root.addEventListener("focusout", () => setTimeout(resume, 0));

  // Track loop boundaries for occasional trimming.
  let lastTime = 0;
  setInterval(() => {
    if (!animation) return;
    const duration = Number(animation.effect.getTiming().duration) || 1;
    const phase = Number(animation.currentTime || 0) % duration;
    if (pendingTrim && phase < lastTime) {
      // Shift the phase at the boundary; the loop looks identical because both groups match.
      const overshoot = (phase / 1000) * SPEED;
      trimIfNeeded();
      restartAnimation(overshoot);
    }
    lastTime = phase;
  }, 100);

  function modeChanged() {
    if (!desktop.matches) {
      restartAnimation(0);
      clearInterval(timer);
      timer = null;
      return;
    }
    if (!timer) timer = setInterval(refresh, 30000);
    refresh();
    restartAnimation(currentOffset());
  }
  desktop.addEventListener("change", modeChanged);
  reduced.addEventListener("change", () => restartAnimation(currentOffset()));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  window.addEventListener("resize", () => {
    if (desktop.matches && items.size) {
      const before = groups[0].getBoundingClientRect().width;
      fill();
      if (before !== groups[0].getBoundingClientRect().width || Math.abs(before - width) > 1)
        restartAnimation(currentOffset());
    }
  });
  if (document.fonts && document.fonts.ready)
    document.fonts.ready.then(() => {
      if (items.size && desktop.matches) restartAnimation(currentOffset());
    });
  modeChanged();
}
