(() => {
  const C = window.COPYLIVE_CONFIG;
  const $ = (id) => document.getElementById(id);
  const state = { streamers: [], chain: "all", q: "", selected: null, feedChain: "solana", trades: [], current: null, seen: new Set(), wallet: null, loaded: false, side: "streamers", followOnly: false, follows: [], overview: null, overviewLoading: false, wallets: { solana: null, evm: null } };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const short = (a, n = 4) => (a && a.length > n * 2 + 2 ? a.slice(0, n) + "..." + a.slice(-n) : a || "");
  const chainLabel = (c) => (C.chains[c] ? C.chains[c].label : c);

  function fmtNum(n) {
    if (n == null || !isFinite(n)) return "";
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
    if (a >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (a === 0) return "0";
    return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  }
  function fmtViewers(n) { return n == null ? "" : fmtNum(n); }
  function ago(ts) {
    const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (s < 60) return s + "s ago";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return Math.floor(s / 86400) + "d ago";
  }
  const TOAST_ICONS = {
    success: '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    error: '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    pending: '<span class="toast-spin"></span>',
    info: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  };
  function toast(msg, type, opts) {
    type = type || "info";
    let stack = $("toastStack");
    if (!stack) { stack = document.createElement("div"); stack.id = "toastStack"; stack.className = "toast-stack"; stack.setAttribute("aria-live", "polite"); document.body.appendChild(stack); }
    const t = document.createElement("div");
    t.className = "toast toast-" + type;
    t.innerHTML = '<span class="toast-ic">' + (TOAST_ICONS[type] || TOAST_ICONS.info) + '</span><span class="toast-msg"></span>' + (opts && opts.link ? '<a class="toast-link" target="_blank" rel="noopener" href="' + esc(opts.link) + '">View tx</a>' : "") + '<button class="toast-x" aria-label="Dismiss"><svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>';
    t.querySelector(".toast-msg").textContent = msg;
    t.querySelector(".toast-x").onclick = () => t.remove();
    stack.appendChild(t);
    while (stack.children.length > 3) stack.firstElementChild.remove();
    const close = () => { t.classList.add("is-out"); setTimeout(() => t.remove(), 180); };
    if (!(opts && opts.sticky)) setTimeout(close, (opts && opts.ms) || 2800);
    return { el: t, close, update(m, ty, o) { t.querySelector(".toast-msg").textContent = m; t.className = "toast toast-" + (ty || "info"); t.querySelector(".toast-ic").innerHTML = TOAST_ICONS[ty] || TOAST_ICONS.info; if (o && o.link && !t.querySelector(".toast-link")) { const a = document.createElement("a"); a.className = "toast-link"; a.target = "_blank"; a.rel = "noopener"; a.href = o.link; a.textContent = "View tx"; t.insertBefore(a, t.querySelector(".toast-x")); } if (!(o && o.sticky)) setTimeout(close, 3200); } };
  }
  function toastOld(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200); }
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  let feedLoading = false;
  state.follows = store.get("copylive.follows", []) || [];
  const isFollowed = (id) => state.follows.includes(id);
  function toggleFollow(id) {
    const s = state.streamers.find((x) => x.id === id);
    if (isFollowed(id)) { state.follows = state.follows.filter((x) => x !== id); toast("Unfollowed " + (s ? s.name : "streamer")); }
    else { state.follows = [...state.follows, id]; toast("Following " + (s ? s.name : "streamer"), "success"); }
    store.set("copylive.follows", state.follows);
    renderSidebar();
    document.dispatchEvent(new CustomEvent("copylive:follows"));
  }
  const STAR = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  function starHtml(id) {
    const on = isFollowed(id);
    return '<span class="star' + (on ? " is-on" : "") + '" role="button" tabindex="0" data-follow="' + id + '" aria-pressed="' + on + '" aria-label="' + (on ? "Unfollow" : "Follow") + '" title="' + (on ? "Unfollow" : "Follow") + '">' + STAR + "</span>";
  }
  function fmtUsd(n) {
    if (n == null || !isFinite(n)) return "—";
    const a = Math.abs(n);
    const sign = n > 0 ? "+" : n < 0 ? "-" : "";
    if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return sign + "$" + (a / 1e3).toFixed(1) + "K";
    return sign + "$" + a.toFixed(2);
  }
  function tokenUnknown(t) {
    if (!t) return true;
    const m = String(t.mint || ""), sym = t.symbol == null ? "" : String(t.symbol);
    return !!t.unknownSymbol || !sym || sym === "?" || (!!m && sym === m.slice(0, 4) + "..");
  }
  function tokenText(t) {
    if (!tokenUnknown(t)) return String(t.symbol);
    const m = String((t && t.mint) || "");
    return m && m !== "native" ? short(m, 3).replace("...", "…") : "Unknown token";
  }
  function tokenLabel(t) { return tokenUnknown(t) ? tokenText(t) : "$" + t.symbol; }

  function initials(name) { return esc((name || "?").replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase()); }
  function avatarHtml(s) { return s.avatar ? '<img src="' + esc(s.avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : initials(s.name); }
  function displayChains(s) {
    const out = s.chains.filter((c) => c !== "ethereum");
    if (s.wallets.evm.length && s.chains.includes("ethereum")) { if (!out.includes("base")) out.push("base"); if (!out.includes("bnb")) out.push("bnb"); }
    return out;
  }
  function chainBadges(chains) {
    return chains.filter((c) => C.chains[c]).map((c) => '<span class="cbadge"><i class="cdot c-' + c + '"></i>' + C.chains[c].short + "</span>").join("");
  }
  function platformName(p) { return p === "spark" ? "Spark" : p === "kick" ? "Kick" : p === "youtube" ? "YouTube" : "Twitch"; }

  // ---------- data ----------

  // ---------- shared loading states and stale cache ----------
  const LD = { sections: new Map(), progress: null, ovStart: 0 };
  const ldPrefix = "copylive.data.v1:";
  function ldCacheGet(key) {
    try {
      const v = JSON.parse(localStorage.getItem(ldPrefix + key) || "null");
      return v && Date.now() - v.at < 7 * 86400000 ? v.data : null;
    } catch (e) { return null; }
  }
  function ldCacheSet(key, data) {
    try {
      localStorage.setItem(ldPrefix + key, JSON.stringify({ at: Date.now(), data }));
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(ldPrefix)) keys.push(k); }
      if (keys.length > 40) {
        keys.sort((a, b) => {
          try { return JSON.parse(localStorage.getItem(a)).at - JSON.parse(localStorage.getItem(b)).at; } catch (e) { return 0; }
        });
        keys.slice(0, keys.length - 40).forEach((k) => localStorage.removeItem(k));
      }
    } catch (e) {
      try {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(ldPrefix)) keys.push(k); }
        keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
      } catch (_) {}
    }
  }
  async function ldGet(url) {
    const r = await fetch(url, { cache: "no-store" });
    let j;
    try { j = await r.json(); } catch (e) { throw new Error("Invalid server response"); }
    if (!r.ok) throw new Error(j.error || "Request failed");
    if (!j || typeof j !== "object") throw new Error("Invalid server response");
    if (!j.error) ldCacheSet(url, j);
    return j;
  }
  function ldLabel(text) {
    return '<span class="ld-label" aria-label="' + esc(text) + '"><span class="ld-spin" aria-hidden="true"></span></span>';
  }
  function ldRows(kind = "streamers", n = 5) {
    const rich = kind === "streamers" || kind === "pnl" || kind === "trending";
    return '<div class="ld-list ld-' + kind + '" role="status" aria-busy="true" aria-label="Loading">' +
      Array.from({ length: n }, (_, i) => '<div class="ld-row"><span class="skel ld-avatar"></span><span class="ld-lines"><span class="skel ld-line" style="width:' + [62, 48, 70, 55][i % 4] + '%"></span><span class="skel ld-line short"></span>' +
        (rich ? '<span class="skel ld-line tiny"></span><span class="ld-metrics"><span class="skel"></span><span class="skel"></span><span class="skel"></span><span class="skel"></span></span>' : "") +
        '</span>' + (rich ? "" : '<span class="ld-values"><span class="skel"></span><span class="skel"></span></span>') + "</div>").join("") + "</div>";
  }
  function ldError(text, key) {
    return '<div class="ld-error" role="alert"><span class="ld-error-icon" aria-hidden="true">!</span><span class="ld-error-text">' + esc(text) + '</span><button class="btn btn-ghost btn-sm" data-ld-retry="' + esc(key) + '">Retry</button></div>';
  }
  const ldRetries = new Map();
  function ldFail(text, key, fn) { ldRetries.set(key, fn); return ldError(text, key); }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ld-retry]");
    if (!b) return;
    const fn = ldRetries.get(b.dataset.ldRetry);
    if (fn) fn();
  });
  function ldSet(key, header, text, options = {}) {
    if (!text) {
      const old = LD.sections.get(key);
      if (old && old.el) old.el.remove();
      LD.sections.delete(key);
      return;
    }
    let st = LD.sections.get(key);
    if (!st) { st = { start: Date.now(), el: null }; LD.sections.set(key, st); }
    st.header = header; st.text = text; st.options = options;
    ldPaint(key, st);
  }
  function ldResolve(header) { return typeof header === "function" ? header() : typeof header === "string" ? document.querySelector(header) : header; }
  function ldPaint(key, st) {
    const h = ldResolve(st.header);
    if (!h) return;
    if (!st.el) { st.el = document.createElement("span"); st.el.className = "ld-status"; st.el.setAttribute("role", "status"); st.el.dataset.ld = key; }
    if (st.el.parentElement !== h) {
      const title = h.querySelector(":scope > .panel-title, :scope > .hl-title");
      if (title) title.appendChild(st.el); else h.appendChild(st.el);
    }
    const overviewData = st.options.overview && state.overview && !state.overview.error;
    const hasData = overviewData && (
      key === "recap" ? !!(state.overview.recap && state.overview.recap.length) :
      !document.querySelector("#playlist .ld-list") || !!(state.overview.pnl && state.overview.pnl.some((r) => r.status === "ok" || r.status === "partial_history"))
    );
    const background = st.text.startsWith("Updating") || hasData;
    const html = background
      ? '<span class="ld-label" aria-label="Updating"><span class="ld-dot" aria-hidden="true"></span></span>'
      : ldLabel(st.text);
    if (st.el._html !== html) { st.el.innerHTML = html; st.el._html = html; }
  }
  function ldOverviewActive() {
    return !state.loaded ? false : (state.overviewLoading || (!state.overview && !state.overviewFailed) || !!(state.overview && state.overview.pending > 0));
  }
  function ldSync() {
    if (!state.loaded) {
      if (state.streamersFailed) ldSet("side", ".side-head", "");
      else ldSet("side", ".side-head", "Loading streamers…");
    } else if (ldOverviewActive() && !(state.overview && state.overview.error)) {
      const label = state.side === "pnl" ? "Loading PnL…" : state.side === "trending" ? "Loading trending tokens…" : "Loading streamer stats…";
      ldSet("side", ".side-head", state.overview ? (state.overview.pending > 0 ? label : "Updating stats…") : label, { overview: true });
    } else ldSet("side", ".side-head", "");
    const recapHead = document.querySelector(".hl-recap .hl-head");
    if (recapHead && (!state.loaded || ldOverviewActive()) && !state.streamersFailed && !(state.overview && state.overview.error)) {
      ldSet("recap", ".hl-recap .hl-head", state.overview && !state.overview.pending ? "Updating recap…" : "Loading recap…", { overview: true });
    } else ldSet("recap", "", "");
    for (const [key, st] of LD.sections) ldPaint(key, st);
  }
  setInterval(() => {
    ldSync();
    const ovBusy = state.overviewLoading || (state.overview && state.overview.pending > 0);
    if (!ovBusy) LD.ovStart = 0;
    else if (!LD.ovStart) LD.ovStart = Date.now();
  }, 1000);

  function applyStreamers(j) {
    const prevLive = new Map(state.streamers.map((s) => [s.id, s.live]));
    state.streamers = j.streamers || [];
    state.loaded = true;
    state.streamersFailed = false;
    if (!state.selected) {
      const want = new URLSearchParams(location.search).get("s");
      const pick = state.streamers.find((s) => s.id === want) || sorted(state.streamers).find((s) => s.live) || sorted(state.streamers)[0];
      if (pick) selectStreamer(pick.id, true);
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
  async function loadStreamers() {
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
        $("player").innerHTML = '<div class="ld-player">' + ldLabel("Loading stream…") + '<div class="skel ld-video"></div><div class="ld-strip"><span class="skel"></span><span class="skel"></span><span class="skel"></span></div></div>';
        feedSkeleton();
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
        $("stageAvatar").innerHTML = ""; $("stageSub").innerHTML = "";
        $("player").innerHTML = ldFail("Could not load streams.", "streamers-player", retry);
        $("feedList").innerHTML = ldFail("Could not load trades.", "streamers-feed", retry);
        ldSet("feed", "", "");
        document.dispatchEvent(new CustomEvent("copylive:streamers"));
      }
    }
    ldSync();
  }
  function sorted(list) {
    const alpha = (a, b) => {
      const an = String(a.name || "").toLowerCase(), bn = String(b.name || "").toLowerCase();
      if (an !== bn) return an < bn ? -1 : 1;
      const ai = String(a.id || ""), bi = String(b.id || "");
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    };
    const last = (s) => Number(s.lastLive) > 0 && isFinite(Number(s.lastLive)) ? Number(s.lastLive) : 0;
    return [...list].sort((a, b) => {
      if (!!a.live !== !!b.live) return a.live ? -1 : 1;
      if (a.live && b.live) return ((Number(b.viewers) || 0) - (Number(a.viewers) || 0)) || alpha(a, b);
      const al = last(a), bl = last(b);
      if (!!al !== !!bl) return al ? -1 : 1;
      return (bl - al) || alpha(a, b);
    });
  }
  let sidebarOrder = null, sidebarLiveKey = "";
  function stableStreamerList(list) {
    const all = state.streamers || [];
    const key = all.map((s) => s.id + ":" + (s.live ? "1" : "0")).sort().join("|");
    if (!sidebarOrder || key !== sidebarLiveKey) {
      sidebarOrder = new Map(sorted(all).map((s, i) => [s.id, i]));
      sidebarLiveKey = key;
    }
    return [...list].sort((a, b) => sidebarOrder.get(a.id) - sidebarOrder.get(b.id));
  }
  function matchesChain(s, chain) {
    if (chain === "all") return true;
    if (chain === "solana") return s.chains.includes("solana") || s.wallets.solana.length > 0;
    return s.wallets.evm.length > 0 && (s.chains.includes(chain) || s.chains.includes("ethereum") || !s.chains.some((c) => ["base", "bnb", "ethereum"].includes(c)));
  }

  // ---------- playlist ----------
  function renderPlaylist() { renderSidebar(); }
  function baseList() {
    return state.streamers.filter((s) => matchesChain(s, state.chain) && (!state.q || (s.name + " " + s.x).toLowerCase().includes(state.q)) && (!state.followOnly || isFollowed(s.id)));
  }
  function pinFollowed(list) {
    if (!state.followOnly) return list;
    return [...list.filter((s) => isFollowed(s.id)), ...list.filter((s) => !isFollowed(s.id))];
  }
  function renderSidebar() {
    const liveN = state.streamers.filter((s) => s.live).length;
    $("liveCount").querySelector("span").textContent = liveN + " live";
    document.querySelectorAll(".side-tab").forEach((b) => { const on = b.dataset.side === state.side; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", on); });
    const fb = $("followFilter");
    fb.classList.toggle("is-on", state.followOnly);
    fb.setAttribute("aria-pressed", state.followOnly);
    fb.hidden = state.side === "trending";
    $("searchInput").parentElement.hidden = state.side === "trending";
    if (!state.loaded) {
      if (!state.streamersFailed) $("playlist").innerHTML = ldRows(state.side, 6);
      ldSync(); return;
    }
    queueMicrotask(ldSync);
    if (state.side === "pnl") return renderPnl();
    if (state.side === "trending") return renderTrending();
    const list = pinFollowed(stableStreamerList(baseList()));
    $("sideTitle").textContent = "Streamers";
    if (!list.length) { $("playlist").innerHTML = '<div class="feed-empty">' + (state.followOnly ? "You are not following any streamers yet. Tap the star next to a streamer to follow." : "No streamers match.") + "</div>"; return; }
    $("playlist").innerHTML = list.map((s) => {

      const r = ovRow(s.id);
      return streamerOpen(s, "") + streamerTop(s, "", "") + streamerEnd().replace("</span></button>", tooltipData(streamerStatsText(r, r && r.windows ? r.windows["7d"] : null, "7d")) + "</span></button>");
    }).join("");
  }
  let ovFailures = 0;
  async function loadOverview(force) {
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
    if (state.overview && !state.overview.error && !state.overviewRefreshError && state.overview.pending > 0) state.ovTimer = setTimeout(() => loadOverview(), 800);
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
  function retryOverview() {
    if (!state.overview || state.overview.error) state.overview = null;
    state.overviewFailed = false;
    state.overviewRefreshError = false;
    loadOverview(true);
    renderSidebar();
    renderRecap();
  }
  function overviewSkeleton(kind) {
    return ldRows(kind || (state.side === "trending" ? "trending" : "pnl"), 5);
  }

  function ovRow(id) { return ((state.overview && state.overview.pnl) || []).find((r) => r.id === id) || null; }
  function usd(n) {
    if (n == null || !isFinite(n)) return "—";
    if (n === 0) return "$0";
    const a = Math.abs(n);
    if (a < 0.01) return "$" + a.toLocaleString("en-US", { maximumSignificantDigits: 2 });
    if (a < 1) return "$" + a.toFixed(2);
    return "$" + fmtNum(a);
  }
  function priceText(n) {
    if (n == null || !isFinite(n)) return "—";
    if (n === 0) return "$0";
    if (n >= 1) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (n >= 0.0001) return "$" + Number(n.toPrecision(4)).toFixed(Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(n))))).replace(/0+$/, "");
    const [m, e] = n.toExponential(2).split("e");
    const exp = -Number(e);
    const sub = String(exp - 1).split("").map((d) => "₀₁₂₃₄₅₆₇₈₉"[+d]).join("");
    return "$0.0" + sub + m.replace(".", "").replace(/0+$/, "");
  }
  function pnlClass(n) { return n == null ? "pnl-na" : n > 0 ? "pnl-up" : n < 0 ? "pnl-down" : ""; }
  function metric(label, value, cls = "", title = "") {
    return '<span class="metric"' + (title ? ' title="' + esc(title) + '"' : "") + '><span class="metric-l">' + label + '</span><span class="metric-v ' + cls + '">' + value + "</span></span>";
  }
  function pctText(n) { return n == null ? "—" : (n > 0 ? "+" : "") + Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%"; }
  function winText(w) { return w && w.winRate != null ? Math.round(w.winRate) + "%" : "—"; }
  function periodBar(kind) {
    const cur = state[kind] || "7d";
    const opts = kind === "pnlWin"
      ? [["24h", "24H"], ["7d", "7D"], ["30d", "30D"], ["all", "All"]]
      : [["24h", "24h"], ["7d", "7d"], ["30d", "30d"]];
    return '<div class="period-bar"><div class="seg" role="group" aria-label="Time period">' + opts.map(([w, lbl]) => '<button class="seg-btn' + (cur === w ? " is-active" : "") + '" data-period="' + kind + '" data-value="' + w + '" aria-pressed="' + (cur === w) + '">' + lbl + "</button>").join("") + "</div></div>";
  }
  function tooltipData(text) {
    return '<span hidden class="sr-info" data-info="' + esc(text) + '"></span>';
  }
  function streamerStatsText(r, w, win) {
    const lines = [];
    if (w && w.trades > 0) {
      lines.push(win + " realized PnL: " + fmtUsd(w.pnl));
      lines.push("Volume: " + usd(w.volume) + " · Trades: " + w.trades + " · Win rate: " + winText(w));
      if (w.best) lines.push("Best trade: " + tokenLabel(w.best) + " " + fmtUsd(w.best.pnl) + (w.best.pct != null ? " (" + pctText(w.best.pct) + ")" : ""));
      if (w.top && w.top.length) lines.push("Top tokens: " + w.top.map((t) => tokenLabel(t)).join(", "));
      if (w.partial) lines.push("Some cost basis is missing");
    } else if (r) lines.push(noDataText(r) || "No trades in the last " + win);
    if (r && r.lastToken) lines.push("Last trade: " + tokenLabel(r.lastToken) + " · " + ago(r.lastToken.time));
    return lines.join("\n");
  }
  function streamerTop(s, right, extra, detail, info) {
    const main = (s.live && s.liveChannel) || s.channels[0];
    const live = '<span class="badge-live"><i class="live-dot"></i>LIVE</span>' + (s.viewers != null ? '<span class="viewers" title="Viewers">' + fmtViewers(s.viewers) + "</span>" : "");
    const status = right || (s.live ? live : '<span class="sr-live" title="' + esc(s.lastLive ? "Last live " + new Date(s.lastLive * 1000).toLocaleString("en-US") : "Offline") + '">' + (s.lastLive ? "Last live " + ago(s.lastLive) : "Offline") + "</span>");
    return '<span class="avatar">' + avatarHtml(s) + '</span><span class="sr-body">' +
      '<span class="sr-line sr-title">' + (extra || "") + '<span class="s-name"><span class="ellipsis">' + esc(s.name) + '</span></span></span>' +
      '<span class="sr-star">' + starHtml(s.id) + '</span>' +
      '<span class="sr-line sr-social' + ((main ? main.platform : s.platform) === "spark" ? ' sr-spark">' + STAGE_PLATFORM_ICONS.spark : '">') + '<span class="ellipsis">' + esc(platformName(main ? main.platform : s.platform)) + (s.x ? " · @" + esc(s.x) : "") + '</span></span>' +
      '<span class="sr-status">' + status + "</span>" +
      '<span class="sr-line sr-chainline"><span class="s-chains">' + chainBadges(displayChains(s)) + '</span></span>' +
      (info ? tooltipData(info) : "");
  }
  function streamerEnd() { return "</span></button>"; }
  function streamerOpen(s, cls) {
    return '<button class="s-item sr tidy-row ' + (cls || "") + (s.live ? " is-live" : "") + (s.id === state.selected ? " is-active" : "") + '" data-id="' + esc(s.id) + '">';
  }
  function noDataText(r) {
    if (!r) return state.overview && state.overview.pending ? "Loading trades…" : "—";
    if (r.status === "loading") return "Loading trades…";
    if (r.status === "no_wallet") return "No public wallet";
    if (r.status === "unverified_wallet") return "Wallet not verified";
    if (r.status === "unavailable") return "Trade data unavailable";
    return "";
  }
  const d1PnlCache = new Map();
  const d1PnlInFlight = new Set();
  async function loadD1Pnl(range, chain) {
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
  function renderPnl() {
    const win = state.pnlWin || "7d";
    const winLabel = win === "all" ? "All" : win.toUpperCase();
    $("sideTitle").innerHTML = 'PnL <span class="count">' + winLabel + "</span>";
    const d1Key = win + "|" + state.chain;
    const d1Entry = d1PnlCache.get(d1Key);
    const d1Fresh = d1Entry && (Date.now() - d1Entry.at < 60000);
    if (C.d1Api && !d1Fresh && !d1PnlInFlight.has(d1Key)) {
      loadD1Pnl(win, state.chain);
    }

    // Use D1 persisted leaderboard when available and populated
    if (d1Entry && d1Entry.ok && Array.isArray(d1Entry.data) && d1Entry.data.length > 0) {
      const d1ById = new Map(d1Entry.data.map((r) => [r.id, r]));
      const rows = baseList().map((s) => ({ s, d: d1ById.get(s.id) || null }));
      if (!rows.length) {
        $("playlist").innerHTML = periodBar("pnlWin") + '<div class="feed-empty">' + (state.followOnly ? "You are not following any streamers yet." : "No streamers match.") + "</div>";
        return;
      }
      const active = rows.filter((x) => x.d && x.d.trades > 0);
      const inactive = rows.filter((x) => !(x.d && x.d.trades > 0));
      active.sort((a, b) => {
        const diff = (b.d.realizedPnlUsd || 0) - (a.d.realizedPnlUsd || 0);
        if (diff !== 0) return diff;
        return (b.d.volumeUsd || 0) - (a.d.volumeUsd || 0);
      });
      const top = active.map(({ s, d }, i) => {
        const wObj = { pnl: d.realizedPnlUsd, volume: d.volumeUsd, trades: d.trades, winRate: d.winRate, wins: d.wins, closed: (d.wins || 0) + (d.losses || 0) };
        const extra = '<span class="sr-visible-details">' +
          '<span class="metric-grid four">' +
            metric("Realized PnL", '<span class="' + pnlClass(d.realizedPnlUsd) + '">' + fmtUsd(d.realizedPnlUsd) + "</span>", "", "Realized PnL from matched buys and sells") +
            metric("Volume", usd(d.volumeUsd)) +
            metric("Trades", String(d.trades)) +
            metric("Win rate", winText(wObj), "", (d.wins || 0) + " winning / " + ((d.wins || 0) + (d.losses || 0)) + " closed") +
          "</span>" +
          '<span class="sr-visible-line"><span class="detail-l">Activity</span><span class="ellipsis">' +
            (d.buys || 0) + " buys · " + (d.sells || 0) + " sells" + (d.lastTradeAt ? " · " + ago(d.lastTradeAt) : "") +
          "</span></span></span>";
        return streamerOpen(s, "p-rich") + streamerTop(s, "", '<span class="sr-rank">' + (i + 1) + "</span>", "", streamerStatsText(null, wObj, winLabel)) + extra + streamerEnd();
      }).join("");
      const bottom = inactive.map(({ s }) => streamerOpen(s, "sr-muted") + streamerTop(s, "", "", "", "") + streamerEnd()).join("");
      $("playlist").innerHTML = periodBar("pnlWin") + top + (inactive.length ? '<div class="sr-group">No trades in this period <span class="count">' + inactive.length + "</span></div>" + bottom : "");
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
    if (ov.error) { $("playlist").innerHTML = periodBar("pnlWin") + '<div class="feed-empty">No trades recorded for this period yet.</div>'; return; }

    // Graceful fallback to live overview windows
    const ovWin = win === "all" ? "30d" : win;
    const byId = new Map((ov.pnl || []).map((r) => [r.id, r]));
    const rows = baseList().map((s) => { const r = byId.get(s.id); return { s, r, w: r && r.windows ? (r.windows[ovWin] || r.windows["7d"]) : null }; });
    if (!rows.length) { $("playlist").innerHTML = periodBar("pnlWin") + '<div class="feed-empty">' + (state.followOnly ? "You are not following any streamers yet." : "No streamers match.") + "</div>"; return; }
    const active = rows.filter((x) => x.w && x.w.trades > 0);
    const pendingRows = rows.filter((x) => !(x.w && x.w.trades > 0) && ((x.r && x.r.status === "loading") || (!x.r && ov.pending > 0)));
    const inactive = rows.filter((x) => !(x.w && x.w.trades > 0) && !pendingRows.includes(x));
    active.sort((a, b) => {
      const ap = a.w.pnl, bp = b.w.pnl;
      if (ap == null && bp != null) return 1;
      if (bp == null && ap != null) return -1;
      if (ap != null && bp != null && ap !== bp) return bp - ap;
      return (b.w.volume || 0) - (a.w.volume || 0);
    });
    const top = active.map(({ s, r, w }, i) => {
      const best = w.best;
      const extra = '<span class="sr-visible-details">' +
        '<span class="metric-grid four">' +
          metric("Realized PnL", '<span class="' + pnlClass(w.pnl) + '">' + fmtUsd(w.pnl) + "</span>", "", w.partial ? "Calculated from matched buys and sells; some cost basis is missing" : "Realized PnL from matched buys and sells") +
          metric("Volume", usd(w.volume)) +
          metric("Trades", String(w.trades)) +
          metric("Win rate", winText(w), "", w.closed + " matched sells, " + w.wins + " profitable") +
        "</span>" +
        '<span class="sr-visible-line"><span class="detail-l">Best trade</span><span class="ellipsis">' +
          (best ? '<b>' + esc(tokenLabel(best)) + '</b> <span class="' + pnlClass(best.pnl) + '">' + fmtUsd(best.pnl) + (best.pct != null ? " (" + pctText(best.pct) + ")" : "") + "</span>" : "—") +
        "</span></span></span>";
      return streamerOpen(s, "p-rich") + streamerTop(s, "", '<span class="sr-rank">' + (i + 1) + "</span>", "", streamerStatsText(r, w, winLabel)) + extra + streamerEnd();
    }).join("");
    const bottom = inactive.map(({ s, r }) => streamerOpen(s, "sr-muted") + streamerTop(s, "", "", "", streamerStatsText(r, null, winLabel)) + streamerEnd()).join("");
    $("playlist").innerHTML = periodBar("pnlWin") + top + (pendingRows.length ? ldRows("pnl", Math.min(3, pendingRows.length)) : "") + (inactive.length ? '<div class="sr-group">No trades in this period <span class="count">' + inactive.length + "</span></div>" + bottom : "");
  }
  function renderTrending() {
    const win = state.trendWin || "7d";
    $("sideTitle").innerHTML = 'Trending <span class="count">' + win + "</span>";
    const ov = state.overview;
    if (!ov) { $("playlist").innerHTML = periodBar(state.side === "trending" ? "trendWin" : "pnlWin") + overviewSkeleton(); loadOverview(); return; }
    if (ov.error) { $("playlist").innerHTML = ldFail("Could not load trending tokens.", "trending", retryOverview); return; }
    const source = ov.trendingWindows ? ov.trendingWindows[win] || [] : ov.trending || [];
    const list = source.filter((t) => state.chain === "all" || t.chain === state.chain);
    if (!list.length && ov.pending > 0) { $("playlist").innerHTML = periodBar("trendWin") + ldRows("trending", 5); return; }
    if (!list.length) { $("playlist").innerHTML = periodBar("trendWin") + '<div class="feed-empty">No streamer buys recorded in the last ' + win + (state.chain !== "all" ? " on " + chainLabel(state.chain) : "") + ".</div>"; return; }
    $("playlist").innerHTML = periodBar("trendWin") + list.map((t, i) => {
      const icon = t.icon ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : esc(tokenText(t).slice(0, 2));
      const m = t.market || {};
      const buyers = (t.buyerIds || []).map((id) => state.streamers.find((s) => s.id === id)).filter(Boolean);
      const avatars = buyers.slice(0, 3).map((s) => '<span class="buyer-avatar" title="' + esc(s.name) + '">' + avatarHtml(s) + "</span>").join("") + (buyers.length > 5 ? '<span class="buyer-more">+' + (buyers.length - 5) + "</span>" : "");
      const info = [
        tokenLabel(t) + " · " + chainLabel(t.chain),
        t.buyerCount + (t.buyerCount === 1 ? " streamer bought · " : " streamers bought · ") + t.buys + (t.buys === 1 ? " buy" : " buys"),
        "Buy volume: " + usd(t.buyVolume),
        "First in: " + (t.firstName || "—") + (t.firstBuy ? " · " + ago(t.firstBuy) : ""),
        "Price: " + priceText(m.price) + " · 24h: " + pctText(m.change24h),
        (m.fdv ? "FDV: " : "Market cap: ") + usd(m.marketCap) + " · Liquidity: " + usd(m.liquidity),
        buyers.length ? "Buyers: " + buyers.map((x) => x.name).join(", ") : ""
      ].filter(Boolean).join("\n");
      return '<div class="t-item sr tr-rich tidy-row tidy-trend" data-trend="' + i + '">' +
        '<span class="avatar tr-avatar">' + icon + '</span><span class="sr-body">' +
        '<span class="sr-line sr-title"><span class="s-name"><span class="ellipsis">' + esc(tokenLabel(t)) + '</span></span></span>' +
        '<span class="sr-line sr-social"><span class="ellipsis">' + t.buyerCount + (t.buyerCount === 1 ? " streamer bought" : " streamers bought") + " · " + usd(t.buyVolume) + "</span></span>" +
        '<span class="sr-line sr-chainline"><span class="s-chains"><span class="cbadge"><i class="cdot c-' + t.chain + '"></i>' + esc(C.chains[t.chain].short) + '</span></span><span class="buyer-stack" title="' + esc((t.streamers || []).join(", ")) + '">' + avatars + "</span></span>" +
        '<span class="sr-trend-action"><button class="btn btn-buy btn-sm" data-trend-buy="' + i + '">Buy</button></span>' +
        '<span class="sr-visible-details">' +
          '<span class="sr-visible-line"><span class="detail-l">First buyer</span><span class="ellipsis">' + esc(t.firstName || "—") + (t.firstBuy ? " · " + ago(t.firstBuy) : "") + "</span></span>" +
          '<span class="metric-grid four">' +
            metric("Price", '<span title="' + esc(m.price != null ? String(m.price) : "") + '">' + priceText(m.price) + "</span>") +
            metric("24h", pctText(m.change24h), pnlClass(m.change24h)) +
            metric(m.fdv ? "FDV" : "Mkt cap", usd(m.marketCap)) +
            metric("Liquidity", usd(m.liquidity)) +
          "</span></span>" +
        "</span></div>";
    }).join("");
    $("playlist")._trend = list;
  }

  let srTip = null;
  function hideSrTip() { if (srTip) srTip.hidden = true; }
  $("playlist").addEventListener("mouseover", (e) => {
    const row = e.target.closest(".tidy-row");
    const data = row && row.querySelector(".sr-info");
    if (!data || !data.dataset.info) { hideSrTip(); return; }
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

  // ---------- stage ----------
  function embedUrl(c) {
    if (!c) return null;
    if (c.platform === "spark") return "https://embed.tryspark.live/embed/player?uid=" + encodeURIComponent(c.channel) + "&parent=" + encodeURIComponent(location.hostname) + "&lang=en";
    if (c.platform === "kick") return "https://player.kick.com/" + encodeURIComponent(c.channel) + "?autoplay=true&muted=true";
    if (c.platform === "twitch") return "https://player.twitch.tv/?channel=" + encodeURIComponent(c.channel) + C.twitchParents.map((p) => "&parent=" + encodeURIComponent(p)).join("") + "&autoplay=true&muted=true";
    if (c.platform === "youtube") return null;
    return null;
  }
  const STAGE_PLATFORM_ICONS = {"twitch": "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path d=\"M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z\"/></svg>", "kick": "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path d=\"M1.333 0h8v5.333H12V2.667h2.667V0h8v8H20v2.667h-2.667v2.666H20V16h2.667v8h-8v-2.667H12v-2.666H9.333V24h-8Z\"/></svg>", "youtube": "<svg viewBox=\"0 0 24 24\" fill=\"currentColor\" aria-hidden=\"true\"><path d=\"M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z\"/></svg>", "spark": "<svg class=\"spark-icon\" aria-hidden=\"true\" focusable=\"false\" viewBox=\"0 0 40 40\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"> <g transform=\"matrix(-1 0 0 1 40 0)\"> <path d=\"M31.6977 12.267C33.6339 14.1139 34.4694 16.4988 34.7825 18.9882C36.7705 34.6443 16.0925 40.259 10.0717 26.9622C7.56629 21.4118 10.1474 16.1323 14.1929 12.2429C16.9966 9.55278 19.736 7.39874 20.941 3.16684C26.286 6.63906 27.1492 13.5835 27.1492 17.0557C27.1492 17.0557 30.804 13.5292 31.6977 12.267Z\" fill=\"#FF3860\"/> <path d=\"M28.6977 13.267C30.6339 15.1139 31.4694 17.4988 31.7825 19.9882C33.7705 35.6443 13.0925 41.259 7.07174 27.9622C4.56629 22.4118 7.14744 17.1323 11.1929 13.2429C13.9966 10.5528 16.736 8.39874 17.941 4.16684C23.286 7.63906 24.1492 14.5835 24.1492 18.0557C24.1492 18.0557 27.804 14.5292 28.6977 13.267Z\" fill=\"#FFE53A\"/> <path d=\"M19.8909 5.77246C23.5037 9.47754 24.1497 15.0588 24.1497 18.0557C24.1712 18.0348 25.7349 16.52 27.0618 15.127C27.1223 15.8413 27.1497 16.4938 27.1497 17.0557C27.1696 17.0364 28.4986 15.7502 29.7454 14.459C30.95 16.0903 31.533 18.0054 31.7825 19.9883C32.6641 26.932 29.0861 31.8977 24.3069 34.1172C18.9002 35.2585 12.8853 33.1761 10.0715 26.9619C7.56638 21.4118 10.1474 16.1325 14.1926 12.2432C16.3557 10.1677 18.4794 8.41021 19.8909 5.77246Z\" fill=\"white\"/> <path d=\"M14.2309 20.0768C14.0698 19.6415 13.4541 19.6415 13.293 20.0768L12.4913 22.2434C12.4407 22.3803 12.3327 22.4882 12.1959 22.5389L10.0292 23.3406C9.59391 23.5017 9.59391 24.1174 10.0292 24.2785L12.1959 25.0802C12.3327 25.1308 12.4407 25.2387 12.4913 25.3756L13.293 27.5423C13.4541 27.9776 14.0698 27.9776 14.2309 27.5423L15.0326 25.3756C15.0833 25.2387 15.1912 25.1308 15.328 25.0802L17.4947 24.2785C17.93 24.1174 17.93 23.5017 17.4947 23.3406L15.328 22.5389C15.1912 22.4882 15.0833 22.3803 15.0326 22.2434L14.2309 20.0768Z\" fill=\"#141414\"/> <path d=\"M24.1219 27.1327C24.4394 27.4826 24.9894 27.4826 25.3068 27.1327L28.264 23.8733C28.7304 23.3592 28.3656 22.5357 27.6715 22.5357L21.7572 22.5357C21.0631 22.5357 20.6983 23.3592 21.1647 23.8733L24.1219 27.1327Z\" fill=\"#141414\"/> </g> </svg>"};
  function stageDuration(s) {
    const start = Number(s && s.startedAt || (s && s.live && s.liveChannel && s.liveChannel.platform === "twitch" ? s.lastLive : 0));
    if (!s || !s.live || !start || !isFinite(start)) return "";
    const mins = Math.floor((Date.now() / 1000 - start) / 60);
    if (mins < 0) return "";
    const h = Math.floor(mins / 60), m = mins % 60;
    return "Live for " + (h ? h + "h " + m + "m" : m + "m");
  }
  function renderStageActions(s) {
    const box = $("stageLinks");
    if (!s) { box.innerHTML = ""; return; }
    const on = isFollowed(s.id);
    box.innerHTML = '<button type="button" class="btn btn-ghost stage-action' + (on ? ' is-following' : '') + '" id="stageFollow" aria-pressed="' + on + '" aria-label="' + (on ? 'Unfollow ' : 'Follow ') + esc(s.name) + '" data-ti-tip="' + (on ? 'Unfollow' : 'Follow') + '">' + STAR + '<span>' + (on ? 'Following' : 'Follow') + '</span></button>' +
      '<button type="button" class="btn btn-ghost stage-action" id="stageShare" aria-label="Copy link to ' + esc(s.name) + '" data-ti-tip="Copy link"><svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-1 1"/><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l1-1"/></svg><span>Share</span></button>';
    $("stageFollow").onclick = () => toggleFollow(s.id);
    $("stageShare").onclick = async () => {
      const u = new URL("/", location.origin);
      u.searchParams.set("s", s.id);
      try {
        await navigator.clipboard.writeText(u.href);
        toast("Link copied", "success");
      } catch (e) { toast("Could not copy link", "error"); }
    };
  }

  function renderStageHead(s) {
    if (typeof livePlayer !== "undefined" && livePlayer && livePlayer.s === s.id) livePlayer.update(s);
    const av = $("stageAvatar"), currentImg = av.querySelector("img");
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
            setTimeout(() => { if (img.parentElement === av) { img.referrerPolicy = "strict-origin-when-cross-origin"; img.src = s.avatar; } }, 500);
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
    $("stageViewers").innerHTML = hasViewers ? '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/></svg><span>' + esc(fmtNum(s.viewers)) + "</span>" : "";
    $("stageViewers").setAttribute("aria-label", hasViewers ? fmtNum(s.viewers) + " viewers" : "");
    const main = (s.live && s.liveChannel) || s.channels[0];
    let identity = "";
    if (main) {
      const handle = main.platform === "spark" ? String(s.x || s.name) : String(main.channel || main.url || "").replace(/^channel\//, "").replace(/^@/, "");
      identity = '<span class="who-platform"><a class="who-channel" href="' + esc(main.url) + '" target="_blank" rel="noopener" aria-label="' + esc(platformName(main.platform) + " @" + handle) + '">' +
        (STAGE_PLATFORM_ICONS[main.platform] || "") + '<span class="ellipsis">' + (main.platform === "spark" && !s.x ? "" : "@") + esc(handle) + "</span></a></span>";
    }
    const chains = displayChains(s).filter((c) => C.chains[c]);
    const logos = chains.map((c) => '<i class="cdot c-' + esc(c) + '" role="img" aria-label="' + esc(C.chains[c].label || C.chains[c].short) + '" data-ti-tip="' + esc(C.chains[c].label || C.chains[c].short) + '"></i>').join("");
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
    if (streamTitle) titleEl.dataset.tiTip = streamTitle; else delete titleEl.dataset.tiTip;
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
  // ---------- highlights (offline state) ----------
  const HL = { items: null, idx: 0, timer: null, recapWin: "24h", loading: false };
  function stopReel() { if (typeof destroyLivePlayer === "function") destroyLivePlayer(); clearTimeout(HL.timer); HL.timer = null; if (HL.hls) { try { HL.hls.destroy(); } catch (e) {} HL.hls = null; } }
  let hlsLoaded = null;
  function loadHls() {
    if (window.Hls) return Promise.resolve();
    if (hlsLoaded) return hlsLoaded;
    hlsLoaded = new Promise((res, rej) => { const el = document.createElement("script"); el.src = "https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js"; el.onload = res; el.onerror = rej; document.head.appendChild(el); });
    return hlsLoaded;
  }
  function hlTypeLabel(t) { return t === "youtube" ? "YouTube" : t === "kick-clip" ? "Kick clip" : t === "kick-vod" ? "Kick VOD" : t === "twitch-clip" ? "Twitch clip" : "Replay"; }
  function fmtDur(d) { if (!d) return ""; d = Math.round(d); const h = Math.floor(d / 3600), m = Math.floor((d % 3600) / 60), s = d % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); }
  function renderHighlights(s) {
    const p = $("player");
    stopReel();
    p.innerHTML = '<div class="hl">' +
      '<div class="hl-main"><div class="hl-head"><div class="hl-title"><span class="hl-kicker">Highlights</span><span class="hl-sub">' + 'Offline' + (s.lastLive ? " · last live " + ago(s.lastLive) : "") + '</span></div>' +
      '<div class="hl-nav"><button class="icon-btn" id="hlPrev" aria-label="Previous highlight"><svg viewBox="0 0 16 16"><path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button><span class="hl-count" id="hlCount"></span><button class="icon-btn" id="hlNext" aria-label="Next highlight"><svg viewBox="0 0 16 16"><path d="M6.5 3.5 11 8l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></div>' +
      '<div class="hl-stage" id="hlStage"><div class="skel ld-highlight"></div></div>' +
      '<div class="hl-strip" id="hlStrip"><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span><span class="skel ld-thumb"></span></div></div>' +
      '<div class="hl-recap"><div class="hl-head"><div class="hl-title"><span class="hl-kicker">Best live trades</span></div><div class="seg" id="recapWin"><button class="seg-btn is-active" data-win="24h">24h</button><button class="seg-btn" data-win="7d">7d</button></div></div><div class="hl-recap-list" id="recapList"></div></div>' +
      "</div>";
    $("hlPrev").onclick = () => showReel(HL.idx - 1, true);
    $("hlNext").onclick = () => showReel(HL.idx + 1, true);
    $("recapWin").onclick = (e) => { const b = e.target.closest(".seg-btn"); if (!b) return; HL.recapWin = b.dataset.win; document.querySelectorAll("#recapWin .seg-btn").forEach((x) => x.classList.toggle("is-active", x === b)); renderRecap(); };
    $("hlStrip").onclick = (e) => { const b = e.target.closest("[data-hl]"); if (b) showReel(+b.dataset.hl, true); };
    loadHighlights(s);
    renderRecap();
  }
  let hlSeq = 0;
  async function loadHighlights(s) {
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
      $("hlStrip").innerHTML = HL.reel.map((m, i) => '<button class="hl-thumb" data-hl="' + i + '" title="' + esc(m.title) + '">' + (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : "") + '<span class="hl-thumb-name">' + esc(m.streamerName) + "</span></button>").join("");
    };
    const co = ldCacheGet(ownUrl), ca = ldCacheGet(allUrl);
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
        ldGet(ownUrl)
      ]);
      if (!valid()) return;
      if (a.status === "rejected" && b.status === "rejected") throw new Error("Highlights unavailable");
      const own = b.status === "fulfilled" ? (b.value.items || []) : (co && co.items || []);
      const all = a.status === "fulfilled" ? (a.value.items || []) : (ca && ca.items || []);
      if (a.status === "fulfilled") HL.items = all;
      if ((a.status === "rejected" || b.status === "rejected") && !own.length && !all.length) throw new Error("Highlights unavailable");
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
  function showReel(i, manual) {
    const reel = HL.reel || [];
    if (!reel.length || !$("hlStage")) return;
    stopReel();
    HL.idx = (i + reel.length) % reel.length;
    const m = HL.reel[HL.idx];
    HL.currentKey = m.type + m.id;
    $("hlCount").textContent = (HL.idx + 1) + " / " + reel.length;
    document.querySelectorAll("#hlStrip .hl-thumb").forEach((b, k) => b.classList.toggle("is-active", k === HL.idx));
    const active = document.querySelector("#hlStrip .hl-thumb.is-active"); if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
    const stage = $("hlStage");
    const meta = '<div class="hl-meta"><span class="hl-meta-title">' + esc(m.title || "") + '</span><span class="hl-meta-sub"><a href="#/s/' + esc(m.streamer) + '">' + esc(m.streamerName) + "</a> · " + hlTypeLabel(m.type) + (m.views != null ? " · " + fmtNum(m.views) + " views" : "") + (m.time ? " · " + ago(m.time) : "") + (m.duration ? " · " + fmtDur(m.duration) : "") + '</span></div>';
    let dur = 20000;
    stage.classList.remove("has-brand-title");
    if (m.type === "youtube") {
      stage.innerHTML = '<iframe src="' + esc(m.embed) + '?autoplay=1&mute=1&rel=0&playsinline=1&fs=0" allow="autoplay; encrypted-media; picture-in-picture" title="' + esc(m.title) + '"></iframe>' + meta;
      dur = 45000;
    } else if (m.type === "twitch-clip") {
      stage.innerHTML = '<iframe src="' + esc(m.embed) + C.twitchParents.map((p) => "&parent=" + encodeURIComponent(p)).join("") + '&autoplay=true&muted=true" title="' + esc(m.title) + '"></iframe>' + meta;
      dur = 45000;
    } else if (m.hls) {
      stage.innerHTML = '<video id="hlVideo" muted autoplay playsinline controls controlslist="nofullscreen" poster="' + esc(m.thumb || "") + '"></video>' + meta;
      const v = $("hlVideo");
      dur = Math.min(90000, Math.max(15000, ((m.duration || 30) + 1) * 1000));
      if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = m.hls;
      else loadHls().then(() => { if ($("hlVideo") !== v) return; if (window.Hls && Hls.isSupported()) { HL.hls = new Hls(); HL.hls.loadSource(m.hls); HL.hls.attachMedia(v); v.play().catch(() => {}); } }).catch(() => {});
      v.onended = () => showReel(HL.idx + 1);
    } else {
      stage.innerHTML = '<a class="hl-poster" href="' + esc(m.url) + '" target="_blank" rel="noopener">' + (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="" referrerpolicy="no-referrer">' : "") + '<span class="btn btn-ghost">Watch on ' + hlTypeLabel(m.type).split(" ")[0] + "</span></a>" + meta;
    }
    HL.timer = setTimeout(() => showReel(HL.idx + 1), dur);
  }
  function renderRecap() {
    const box = $("recapList"); if (!box) return;
    const ov = state.overview;
    if (!ov) { box.innerHTML = ldRows("recap", 6); loadOverview(); ldSync(); return; }
    if (ov.error) { box.innerHTML = ldFail("Could not load the recap.", "recap", retryOverview); return; }
    const since = Date.now() / 1000 - (HL.recapWin === "24h" ? 86400 : 7 * 86400);
    const list = (ov.recap || []).filter((t) => t.exitTime >= since && (state.chain === "all" || t.chain === state.chain)).slice(0, 12);
    if (!list.length && ov.pending > 0) { box.innerHTML = ldRows("recap", 6); return; }
    if (!list.length) { box.innerHTML = '<div class="feed-empty">No completed trades (buy followed by sell) in the last ' + HL.recapWin + ".</div>"; return; }
    const px = (n) => n >= 1 ? n.toFixed(3) : n.toPrecision(3);
    box.innerHTML = list.map((t, i) => {
      const s = state.streamers.find((x) => x.id === t.streamer);
      const icon = t.icon ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : esc((t.symbol || "?").slice(0, 2));
      return '<div class="rc-item"><span class="rank">' + (i + 1) + '</span><span class="t-icon"><span class="token-icon">' + icon + '</span><i class="cdot c-' + t.chain + '"></i></span>' +
        '<span class="s-main"><span class="s-name">' + esc(tokenLabel(t)) + '<span class="cbadge"><i class="cdot c-' + t.chain + '"></i>' + C.chains[t.chain].short + "</span></span>" +
        '<span class="s-meta"><span class="s-sub"><a href="#/s/' + esc(t.streamer) + '">' + esc(t.streamerName) + "</a> · " + px(t.entry) + " to " + px(t.exit) + " " + esc(t.quote) + " · " + ago(t.exitTime) + "</span></span></span>" +
        '<span class="rc-right"><span class="pnl ' + (t.pct > 0 ? "pnl-up" : t.pct < 0 ? "pnl-down" : "") + '">' + (t.pct > 0 ? "+" : "") + t.pct + '%</span><button class="btn btn-buy btn-sm" data-rc="' + i + '">Buy</button></span></div>';
    }).join("");
    box._list = list;
    box.onclick = (e) => { const b = e.target.closest("[data-rc]"); if (b) { const t = box._list[+b.dataset.rc]; tradeAction({ chain: t.chain, mint: t.mint, symbol: t.symbol, icon: t.icon, side: "buy", time: t.exitTime }, "buy"); } };
  }


  let twitchSdk = null, livePlayer = null, liveSeq = 0;
  function loadTwitchSdk() {
    if (window.Twitch && window.Twitch.Player) return Promise.resolve();
    if (twitchSdk) return twitchSdk;
    twitchSdk = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = "https://player.twitch.tv/js/embed/v1.js";
      el.onload = () => window.Twitch && window.Twitch.Player ? resolve() : reject(new Error("Twitch player unavailable"));
      el.onerror = () => { el.remove(); twitchSdk = null; reject(new Error("Twitch player unavailable")); };
      document.head.appendChild(el);
    });
    return twitchSdk;
  }
  const PI = {
    play: '<svg viewBox="0 0 20 20"><path d="M6 4.5v11l9-5.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 20 20"><path d="M6 4.5h3v11H6zM11.5 4.5h3v11h-3z" fill="currentColor"/></svg>',
    sound: '<svg viewBox="0 0 20 20"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="M13 7a4 4 0 0 1 0 6M15.5 4.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    mute: '<svg viewBox="0 0 20 20"><path d="M3 8h3l4-3.5v11L6 12H3z" fill="currentColor"/><path d="m13 7.5 4 5m0-5-4 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'
  };
  function destroyLivePlayer() {
    if (livePlayer) { const old = livePlayer; livePlayer = null; old.destroy(); }
  }
  const twitchSessionChannels = new Set();
  function renderLivePlayer(s, c, url) {
    const p = $("player");
    const twitch = c.platform === "twitch";
    const id = "livePlayerMount" + (++liveSeq);
    p.innerHTML = '<div class="lp">' +
      '<div class="lp-screen">' +
      '<div class="lp-video">' + (twitch ? '<div class="lp-twitch-frame"><div id="' + id + '" class="lp-mount"></div></div>' : '<iframe src="' + esc(url) + '" allow="autoplay; encrypted-media; picture-in-picture"' + (c.platform === "spark" ? ' class="lp-spark" referrerpolicy="strict-origin-when-cross-origin"' : '') + ' title="' + esc(s.name) + ' live stream"></iframe>') + "</div>" +
      '<div class="lp-controls">' + (twitch ?
        '<button class="lp-btn" data-lp="play" aria-label="Pause" title="Play / pause" disabled>' + PI.play + "</button>" +
        '<button class="lp-btn" data-lp="mute" aria-label="Unmute" title="Unmute" disabled>' + PI.mute + "</button>" +
        '<input class="lp-volume" type="range" min="0" max="100" step="1" value="50" aria-label="Volume" disabled>' +
        '<div class="lp-quality-wrap"><button class="lp-btn lp-quality" data-lp="quality" aria-haspopup="menu" aria-expanded="false" disabled>Auto</button><div class="lp-menu" role="menu" aria-label="Video quality" hidden></div></div>' : "") +
      "</div></div>" +
      "</div>";
    const root = p.querySelector(".lp");
    if (c.platform === "spark") {
      root.classList.add("lp-spark-player");
      if (s.sparkEmbedBlocked) {
        root.querySelector(".lp-video").innerHTML = '<div class="player-empty spark-fallback"><span class="avatar">' + avatarHtml(s) + '</span>' +
          '<span class="pe-name">' + esc(s.name) + '</span>' +
          '<span class="pe-msg">Embedded playback is not available for this Spark stream.</span>' +
          '<a class="btn btn-primary spark-watch" href="' + esc(c.url) + '" target="_blank" rel="noopener">' + STAGE_PLATFORM_ICONS.spark + '<span>Watch on Spark</span></a></div>';
      }
      const bar = root.querySelector(".lp-controls");
      const label = document.createElement("div");
      label.className = "lp-spark-meta";
      bar.prepend(label);
      const update = (ns) => {
        const title = ns.title || ns.name;
        label.innerHTML = '<span class="badge-live"><i class="live-dot"></i>LIVE</span>' + STAGE_PLATFORM_ICONS.spark +
          '<span class="ellipsis" title="' + esc(title) + '">Spark</span>';
      };
      update(s);
      livePlayer = { s: s.id, update, destroy() {} };
      return;
    }
    if (!twitch) {
      livePlayer = { s: s.id, update(ns) {}, destroy() {} };
      return;
    }

    let player = null, ready = false, destroyed = false, playing = false, muted = true, volume = .5, timer = null;
    let trades = [], lastSig = "", fetching = false, waitDone = false, waitLoaded = false;
    let waitBuys = [];
    const q = (sel) => root.querySelector(sel);
    const wait = document.createElement("section");
    wait.className = "wait-card";
    wait.setAttribute("aria-label", "Stream starting");
    wait.innerHTML = '<div class="wait-inner"><div class="wait-top"><div class="wait-who"><span class="wait-avatar">' + initials(s.name) + (s.avatar ? '<img src="' + esc(s.avatar) + '" alt="" referrerpolicy="no-referrer">' : "") + '</span><strong class="wait-name">' + esc(s.name) + '</strong><span class="badge-live"><i class="live-dot"></i>LIVE</span></div><span class="wait-brand">CopyLive</span></div>' +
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
    try { seenChannels = JSON.parse(sessionStorage.getItem("copylive.twitchSeen") || "[]"); } catch (_) { seenChannels = []; }
    if (!Array.isArray(seenChannels)) seenChannels = [];
    const firstChannelLoad = twitchSessionChannels.size === 0 && seenChannels.length === 0;
    twitchSessionChannels.add(channelKey);
    try { sessionStorage.setItem("copylive.twitchSeen", JSON.stringify([...new Set([...seenChannels, channelKey])])); } catch (_) {}

    let waitFallback = null, waitFade = null, adTimer = null, adPoll = null, firstPlayAt = 0, streamSamples = 0;
    function hideWait(immediate) {
      if (waitDone && !immediate) return;
      waitDone = true;
      clearTimeout(shrinkTimer);
      clearTimeout(waitFallback); clearTimeout(adTimer); clearInterval(adPoll);
      if (video.classList.contains("is-preroll")) video.classList.add("mini-separated");
      video.classList.remove("is-preroll", "is-initial");
      wait.setAttribute("aria-hidden", "true");
      if (immediate) { clearTimeout(waitFade); wait.hidden = true; adLabel.hidden = true; return; }
      wait.classList.add("is-leaving");
      adLabel.classList.add("is-leaving");
      waitFade = setTimeout(() => { wait.hidden = true; adLabel.hidden = true; }, 300);
    }
    // Keep the actual Twitch iframe at full size until playback begins.
    // The waiting card covers Twitch's own controls during initialization.
    // Twitch requires at least 400x300 for automatic playback.
    video.classList.add("mini-400x300");
    let resumePending = false;
    let manualPause = false, pauseCheck = null, miniStep = 2, autoplayWatch = null, shrunkAt = 0;
    const startOverlay = document.createElement("div");
    startOverlay.className = "lp-start-overlay";
    startOverlay.hidden = true;
    startOverlay.innerHTML = '<button type="button" class="btn btn-primary lp-start-btn">' + PI.play + '<span>Start stream</span></button>';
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
    let shrinkTimer = null, recoveryStep = 0, keepFull = false;
    function scheduleShrink() {
      if (destroyed || waitDone || keepFull || shrinkTimer) return;
      // Let the first moments of video play at full size before resizing.
      shrinkTimer = setTimeout(() => {
        shrinkTimer = null;
        if (!destroyed && !waitDone && playing && !keepFull) shrink();
      }, Math.max(0, 1200 - (Date.now() - firstPlayAt)));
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
        return !player.isPaused() && Number(player.getCurrentTime()) > 0 &&
          Number(stats.hlsLatencyBroadcaster) > 0 && Number(stats.fps) > 0;
      } catch (_) { return false; }
    }
    function timeFallbackNeeded() {
      try {
        const stats = player && player.getPlaybackStats();
        return !stats || typeof stats.hlsLatencyBroadcaster !== "number";
      } catch (_) { return true; }
    }
    function checkStream() {
      if (destroyed || waitDone || !firstPlayAt) return;
      streamSamples = actualStreamPlaying() ? streamSamples + 1 : 0;
      if (streamSamples >= 2) { hideWait(false); return; }
      if (firstChannelLoad && Date.now() - firstPlayAt >= 15000 && timeFallbackNeeded()) hideWait(false);
    }

    const playBtn = q('[data-lp="play"]'), muteBtn = q('[data-lp="mute"]'), vol = q(".lp-volume"), qualityBtn = q('[data-lp="quality"]');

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
        qualityBtn.textContent = found ? (typeof found === "string" ? found : found.name || found.group) : (cur && cur !== "auto" ? String(cur) : "Auto");
      }
    }
    function started() {
      if (destroyed) return;
      const wasBlocked = video.classList.contains("is-blocked") || resumePending;
      resumePending = false;
      playing = true;
      manualPause = false;
      clearTimeout(pauseCheck); clearTimeout(autoplayWatch);
      clearStart();
      if (wasBlocked && !waitDone && firstPlayAt) {
        if (keepFull) { wait.hidden = true; adLabel.hidden = true; }
        else if (!video.classList.contains("is-preroll")) shrink();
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
            if (!waitDone && !firstChannelLoad && Date.now() - firstPlayAt >= 1000 && !video.classList.contains("is-preroll")) {
              let stats = {};
              try { stats = player.getPlaybackStats() || {}; } catch (_) {}
              if (Number(stats.hlsLatencyBroadcaster) > 0) hideWait(false);
              else {
                shrink();
              }
            }
            if (!waitDone && Date.now() - firstPlayAt >= 15000 && timeFallbackNeeded()) hideWait(false);
          }, 250);
        } else {
          adTimer = setTimeout(() => { if (!destroyed && !waitDone && timeFallbackNeeded()) hideWait(false); }, 15000);
          adPoll = setInterval(checkStream, 250);
        }
      }
      sync();
    }
    function closeMenu() { menu.hidden = true; qualityBtn.setAttribute("aria-expanded", "false"); }
    function renderMenu() {
      const qs = player && ready ? (player.getQualities() || []) : [];
      let cur = player && ready ? player.getQuality() : "auto";
      const list = qs.map((x) => typeof x === "string" ? { value: x, name: x } : { value: x.group || x.name, name: x.name || x.group });
      if (!list.some((x) => x.value === "auto")) list.unshift({ value: "auto", name: "Auto" });
      menu.innerHTML = list.map((x, i) => '<button role="menuitemradio" aria-checked="' + ((cur || "auto") === x.value) + '" data-quality="' + i + '">' + esc(x.name) + "</button>").join("");
      menu._list = list;
    }
    function waitIcon(t) {
      const label = tokenText(t);
      return '<span class="wait-icon"><span>' + esc(String(label || "?").slice(0, 1).toUpperCase()) + '</span>' +
        (t.icon && /^https:\/\//i.test(t.icon) ? '<img src="' + esc(t.icon) + '" alt="" referrerpolicy="no-referrer">' : "") + '</span>';
    }
    wait.addEventListener("error", (e) => {
      if (e.target instanceof HTMLImageElement) e.target.remove();
    }, true);

    function updateWait() {
      if (destroyed || waitDone) return;
      const r = ovRow(s.id), w = r && r.windows && r.windows["7d"];
      const buy = [trades.find((t) => t.side === "buy"), ...waitBuys, r && r.lastBuy].filter(Boolean).sort((a, b) => (b.time || 0) - (a.time || 0))[0] || null;
      const pnlText = w && w.trades ? fmtUsd(w.pnl) : "—";
      const sig = JSON.stringify([pnlText, winText(w), !!r, (!r && (!state.overview || (!state.overview.error && state.overview.pending))), buy && [buy.tx, buy.symbol, buy.mint, buy.icon], trades.slice(0, 3).map((t) => [t.tx, t.symbol, t.side, t.icon]), waitLoaded]);
      if (sig === lastSig) return;
      lastSig = sig;
      const stat = (label, value, cls = "") => '<div class="wait-stat"><span class="wait-k">' + label + '</span><div class="wait-v ' + cls + '">' + value + "</div></div>";
      q(".wait-summary").innerHTML =
        stat("7d PnL", (!r && (!state.overview || (!state.overview.error && state.overview.pending))) ? '<span class="skel wait-skel"></span>' : esc(pnlText), pnlClass(w && w.trades ? w.pnl : null)) +
        stat("Win rate", (!r && (!state.overview || (!state.overview.error && state.overview.pending))) ? '<span class="skel wait-skel"></span>' : esc(winText(w))) +
        stat("Last buy", buy ? waitIcon(buy) + '<strong class="wait-buy-name">' + esc(tokenLabel(buy)) + '</strong><span class="wait-time">' + ago(buy.time) + "</span>" : (!waitLoaded ? '<span class="skel wait-skel"></span>' : "—"), "wait-last");
      q(".wait-trades").innerHTML = trades.length ? trades.slice(0, 3).map((t, i) =>
        '<div class="wait-trade" style="animation-delay:' + (i * 140) + 'ms">' + waitIcon(t) +
        '<span class="t-side ' + (t.side === "buy" ? "side-buy" : t.side === "sell" ? "side-sell" : "side-swap") + '">' + esc(t.side ? t.side.charAt(0).toUpperCase() + t.side.slice(1) : "") + '</span><strong class="ellipsis">' + esc(tokenLabel(t)) + '</strong><span class="wait-time">' + ago(t.time) + "</span></div>"
      ).join("") : waitLoaded ? '<div class="wait-empty">No recent trades</div>' :
        '<div class="wait-trade"><span class="skel wait-trade-skel"></span></div>'.repeat(3);
    }
    async function loadWaitTrades() {
      if (fetching || destroyed || waitDone) return;
      fetching = true;
      const chains = feedChainsFor(s).filter((ch) => ch === "solana" ? s.wallets.solana.length : s.wallets.evm.length);
      const results = await Promise.all(chains.map(async (ch) => {
        try { const r = await fetch(C.api + "?action=trades&feed=1&id=" + encodeURIComponent(s.id) + "&chain=" + ch); return await r.json(); }
        catch (e) { return {}; }
      }));
      fetching = false;
      if (destroyed || waitDone) return;
      trades = results.flatMap((r) => Array.isArray(r.trades) ? r.trades : []).sort((a, b) => b.time - a.time);
      waitBuys = results.map((r) => r.lastBuy).filter(Boolean);
      waitLoaded = true;
      updateWait();
    }
    function outside(e) { if (!e.target.closest(".lp-quality-wrap")) closeMenu(); }
    function escape(e) { if (e.key === "Escape") closeMenu(); }
    document.addEventListener("click", outside);
    document.addEventListener("keydown", escape);
    document.addEventListener("copylive:overview", updateWait);

    playBtn.onclick = () => {
      if (!player || !ready) return;
      if (playing) { manualPause = true; player.pause(); playing = false; showStart(); }
      else resumePlayback();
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
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (!destroyed && resumePending && !playing) {
            try { player.play(); } catch (_) { showStart(); }
          }
        }));
      } catch (_) { showStart(); }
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
        try { paused = !player || player.isPaused(); } catch (_) {}
        if (paused) { showStart(); return; }
        autoplayWatch = setTimeout(() => {
          if (!destroyed && !playing) showStart();
        }, 6000);
      }, 4000);
    }
    muteBtn.onclick = () => {
      if (!player || !ready) return;
      muted = !muted;
      if (!muted && volume === 0) volume = .5;
      player.setVolume(volume); player.setMuted(muted); sync();
    };
    vol.oninput = () => {
      if (!player || !ready) return;
      volume = Number(vol.value) / 100; muted = volume === 0;
      player.setVolume(volume); player.setMuted(muted); sync();
    };
    qualityBtn.onclick = () => { if (menu.hidden) { renderMenu(); menu.hidden = false; qualityBtn.setAttribute("aria-expanded", "true"); } else closeMenu(); };
    menu.onclick = (e) => {
      const b = e.target.closest("[data-quality]"); if (!b || !player) return;
      const item = menu._list[+b.dataset.quality];
      player.setQuality(item.value); qualityBtn.textContent = item.name; closeMenu(); qualityBtn.focus();
    };


    livePlayer = {
      s: s.id,
      update(ns) { updateWait(); },
      destroy() {
        destroyed = true; clearTimeout(shrinkTimer); clearTimeout(pauseCheck); clearTimeout(autoplayWatch); clearInterval(timer); clearInterval(adPoll); clearTimeout(adTimer); clearTimeout(waitFallback); clearTimeout(waitFade);
        document.removeEventListener("click", outside);
        document.removeEventListener("keydown", escape);
        document.removeEventListener("copylive:overview", updateWait);
        try { if (player) player.pause(); } catch (e) {}
      }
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

    loadTwitchSdk().then(() => {
      if (destroyed || !document.getElementById(id)) return;
      // Force layout before creating Twitch so it measures the full stage.
      void document.getElementById(id).getBoundingClientRect();
      player = new window.Twitch.Player(id, {
        channel: c.channel, parent: [location.hostname], width: "100%", height: "100%",
        controls: false, autoplay: true, muted: true, volume: .5
      });
      const disableFrameFullscreen = () => {
        video.querySelectorAll("iframe").forEach((f) => {
          f.removeAttribute("allowfullscreen");
          const allow = f.getAttribute("allow") || "";
          const parts = allow.split(";").map((x) => x.trim()).filter((x) => x && !/^fullscreen(?:\s|$)/i.test(x));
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
        player.setMuted(muted); player.setVolume(volume);
        root.querySelectorAll(".lp-controls button, .lp-controls input").forEach((el) => { el.disabled = false; });
        startBtn.disabled = false;
        sync();
        player.play();
        armBeforeStart();
      });
      const onPlay = () => { if (!destroyed) started(); };
      player.addEventListener(P.PLAY, onPlay);
      player.addEventListener(P.VIDEO_PLAY, onPlay);
      player.addEventListener(P.PLAYING, onPlay);

      function recover(blocked) {
        if (destroyed) return;
        playing = false; sync();
        clearTimeout(pauseCheck);
        if (manualPause) { showStart(); return; }

        // If Twitch interrupts playback while shrinking, retry once at 400x300,
        // then restore the full-size, uncovered player and retry there.
        if (firstPlayAt && !waitDone && recoveryStep < 2 &&
            (video.classList.contains("is-preroll") || recoveryStep > 0)) {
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
            try { player.setMuted(true); muted = true; player.play(); } catch (_) {}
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
        try { isPaused = player.isPaused(); } catch (_) {}
        if (playing) { pausedPolls = 0; return; }
        if (firstPlayAt && isPaused) {
          pausedPolls++;
          if (pausedPolls >= 2 && !video.classList.contains("is-blocked") && Date.now() - shrunkAt >= 2500) {
            pausedPolls = 0;
            recover(false);
          }
        } else pausedPolls = 0;
      }, 1000);
    }).catch(() => {
      if (destroyed) return;
      q(".lp-video").innerHTML = '<div class="player-empty"><span class="avatar">' + avatarHtml(s) + '</span><span class="pe-name">' + esc(s.name) + '</span><span class="pe-msg">Twitch player unavailable.</span></div>';
    });
    // Keep the waiting card current while the viewer waits.
    const refresh = setInterval(() => {
      if (destroyed || waitDone) { clearInterval(refresh); return; }
      loadWaitTrades();
    }, 15000);
  }

  function renderPlayer(s) {
    const c = (s.live && s.liveChannel) || s.channels[0];
    const url = embedUrl(c);
    const p = $("player");
    if (!s.live) { renderHighlights(s); return; }
    stopReel();
    if (url) {
      renderLivePlayer(s, c, url);
    } else {
      p.innerHTML = '<div class="player-empty"><span class="avatar">' + avatarHtml(s) + '</span><span class="pe-name">' + esc(s.name) + '</span><span class="pe-msg">' + (c ? "Stream unavailable here." : "No channel linked.") + "</span>" + "</div>";
    }
  }
  function selectStreamer(id, initial) {
    const s = state.streamers.find((x) => x.id === id);
    if (!s) return;
    const changed = state.selected !== id;
    state.selected = id;
    if (changed || initial) {
      SW.feedReadyFor = null; SW.feedSeenFor = null;
      state.trades = []; state.current = null; state.tokenPicked = false; state.feedSession = null; state.seen = new Set(); feedLoading = true;
      if (changed && typeof SW !== "undefined" && $("tradePanel") && !SW.busy) {
        SW.token = null; SW.quote = null; SW.seq++; SW.tokenSeq++; SW.explicitSelection = false;
        ldSet("feed", ".feed-head", "Loading trades…");
        swBuild();
      }
      renderStageHead(s);
      renderPlayer(s);
      const chains = feedChainsFor(s);
      const latestChain = s.platform === "spark" && s.defaultChain ? (ovRow(s.id)?.lastToken?.chain || s.defaultChain) : null;
      state.feedChain = state.chain !== "all" && chains.includes(state.chain) ? state.chain : latestChain && chains.includes(latestChain) ? latestChain : chains[0] || "solana";
      renderFeedChains(s);
      const savedToken = !state.current ? swSavedToken(s.id) : null;
      if (savedToken && (state.chain === "all" || savedToken.chain === state.chain)) state.current = savedToken;
      renderTokenBar();
      if (SW_PRE.id !== s.id) swPreload(s.id, true);
      loadTrades();
      swRememberToken();
    }
    renderSidebar();
    if (!initial && window.innerWidth <= 900) showPanel("stage");
    if (!initial && document.body.classList.contains("page-open")) location.hash = "";
  }

  // ---------- feed ----------
  function feedChainsFor(s) {
    const out = [];
    if (s.wallets.solana.length || s.chains.includes("solana")) out.push("solana");
    if (s.wallets.evm.length) {
      if (s.platform === "spark" && s.chains.includes("bnb") && !s.chains.includes("base")) out.push("bnb");
      else { out.push("base"); out.push("bnb"); }
    }
    return out.length ? out : ["solana"];
  }
  function renderFeedChains(s) {
    const chains = feedChainsFor(s);
    $("feedChains").innerHTML = chains.length > 1 ? chains.map((c) => '<button class="f-tab' + (c === state.feedChain ? " is-active" : "") + '" data-chain="' + c + '" role="tab"><i class="cdot c-' + c + '"></i>' + chainLabel(c) + "</button>").join("") : "";
    const ws = state.feedChain === "solana" ? s.wallets.solana : s.wallets.evm;
    $("feedWallets").innerHTML = ws.slice(0, 2).map((w) => fullWalletHtml(s, state.feedChain, w)).join("");
  }

  function fullWalletHtml(s, chain, w, extraLinks) {
    const scanner = chain === "solana" ? ["Solscan", "https://solscan.io/account/" + w] : chain === "bnb" ? ["BscScan", "https://bscscan.com/address/" + w] : ["Basescan", "https://basescan.org/address/" + w];
    const links = [scanner].concat((extraLinks || []).filter((l) => l[0] !== scanner[0]));
    const label = chain === "evm" ? "EVM" : chainLabel(chain);
    const chips = chain === "evm" ? displayChains(s).filter((c) => c !== "solana") : [chain];
    return '<div class="full-wallet"><div class="full-wallet-head"><strong>' + esc(s.name) + " · " + esc(label) + " wallet</strong>" + chainBadges(chips) + "</div>" +
      '<div class="full-wallet-addr">' + esc(w) + "</div>" +
      '<div class="full-wallet-actions"><button class="wallet-action" data-copy-wallet="' + esc(w) + '"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>Copy</button>' +
      links.map(([n, u]) => '<a class="wallet-action" href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(n) + '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3 4 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></a>').join("") +
      "</div></div>";
  }

  function feedSkeleton() {
    $("feedList").innerHTML = ldRows("trades", 6);
    ldSet("feed", ".feed-head", "Loading trades…");
  }
  let feedReq = 0;
  async function loadTrades(silent) {
    const s = state.streamers.find((x) => x.id === state.selected);
    if (!s) return;
    const my = ++feedReq;
    const room = s.id + ":" + state.feedChain;
    if (!state.feedSession || state.feedSession.room !== room || !silent) state.feedSession = { room, initialized: false, seen: new Set(), live: new Set() };
    const session = state.feedSession;
    const url = C.api + "?action=trades&feed=1&id=" + encodeURIComponent(s.id) + "&chain=" + state.feedChain;
    const applyFeed = (j, cached = false) => {
      const trades = (j.trades || []).map((t) => ({ ...t }));
      const key = (t) => t.chain + "|" + t.tx + "|" + t.mint + "|" + t.side;
      trades.forEach((t) => {
        const k = key(t);
        if (session.initialized && !session.seen.has(k) && state.feedSession === session) {
          // Only transactions newer than the initial snapshot count as live.
          if (t.time >= (session.started || 0) - 60) { session.live.add(k); t._new = true; }
        }
        if (session.live.has(k)) t._live = true;
        session.seen.add(k);
        state.seen.add(t.tx);
      });
      if (!cached && !session.initialized && !j.error) {
        session.initialized = true;
        session.started = Math.floor(Date.now() / 1000);
      }
      trades.sort((a, b) => (Number(!!b._live) - Number(!!a._live)) || (b.time - a.time));
      state.trades = trades;
      if (!cached && !(j && false)) feedLoading = false;
      if (!cached) $("feedStatus").innerHTML = j.error ? "" : '<i class="ok"></i>Live';
      if (j.fallback && trades.length) {
        const fc = (j.lastBuy || trades[0]).chain;
        const fw = fc === "solana" ? s.wallets.solana : s.wallets.evm;
        if (fw && fw.length) $("feedWallets").innerHTML = fw.slice(0, 2).map((w) => fullWalletHtml(s, fc, w)).join("");
      }
      renderFeed(j);
      const lastBuy = j.lastBuy || trades.filter((t) => t.side === "buy").sort((a, b) => b.time - a.time)[0];
      if (!SW.feedSeenFor || SW.feedSeenFor !== room) {
        if (!state.tokenPicked && lastBuy) { state.current = lastBuy; renderTokenBar(); }
      }
      if (lastBuy || trades.length) SW.feedSeenFor = room;
      if (!cached) SW.feedReadyFor = s.id;
      if (!state.current && (lastBuy || trades.length)) { state.current = lastBuy || trades[0]; renderTokenBar(); }
      else if (state.current && !state.tokenPicked && lastBuy) {
        const newestLiveBuy = trades.find((t) => t._live && t.side === "buy");
        if (state.current.side !== "buy") { state.current = lastBuy; renderTokenBar(); }
        else if (newestLiveBuy && newestLiveBuy.time > state.current.time) { state.current = newestLiveBuy; renderTokenBar(); }
      }
      if (!state.current) {
        if (!cached) feedLoading = false;
        renderTokenBar();
        if (!cached && !SW.token && !SW.busy) { ldSet("feed", "", ""); swBuild(); }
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
      if (j.error && ((silent && state.trades.length) || (ldCacheGet(url) && ldCacheGet(url).trades && ldCacheGet(url).trades.length))) throw new Error(j.error);
      applyFeed(j);
      ldSet("feed", "", "");
      if (!state.current) SW && swRoot() && (swRoot().innerHTML.includes("ld-swap") ? swBuild() : null);
    } catch (e) {
      if (my !== feedReq) return;
      ldSet("feed", "", "");
      if (state.trades.length) {
        document.querySelectorAll("#feedList > .ld-error").forEach((x) => x.remove());
        $("feedList").insertAdjacentHTML("afterbegin", ldFail("Could not refresh trades.", "feed", () => loadTrades()));
        return;
      }
      $("feedList").innerHTML = ldFail("Could not load trades.", "feed", () => loadTrades());
      if (!state.current && !SW.busy) swBuild();
    }
  }
  function renderFeed(j) {
    const s = state.streamers.find((x) => x.id === state.selected);
    if (!s.wallets.solana.length && !s.wallets.evm.length) { $("feedList").innerHTML = '<div class="feed-empty">No public wallet linked for this streamer.</div>'; return; }
    if (!state.trades.length) {
      $("feedList").innerHTML = j && j.error ? ldFail("Could not load trades.", "feed", () => loadTrades()) : '<div class="feed-empty">No swaps found for this streamer\'s wallets.</div>';
      if ($("retryFeed")) $("retryFeed").onclick = () => loadTrades();
      return;
    }
    const row = (t, i) => {
      const sideCls = t.side === "buy" ? "side-buy" : t.side === "sell" ? "side-sell" : "side-swap";
      const quote = t.quoteAmount != null && t.quoteSymbol ? fmtNum(t.quoteAmount) + " " + esc(t.quoteSymbol) : "";
      const icon = t.icon ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : esc(tokenText(t).slice(0, 2));
      return '<div class="trade' + (t._new ? " is-new feed-enter" : "") + '" data-i="' + i + '">' +
        '<span class="t-icon"><span class="token-icon">' + icon + '</span><i class="cdot c-' + t.chain + '"></i></span>' +
        '<span class="t-main"><span class="t-line"><span class="t-side ' + sideCls + '">' + esc(t.side) + '</span><span class="t-sym">' + esc(tokenLabel(t)) + "</span></span>" +
        '<span class="t-sub">' + fmtNum(t.amount) + " " + esc(tokenText(t)) + (quote ? " · " + quote : "") + " · " + ago(t.time) + ' · <a href="' + esc(t.txUrl) + '" target="_blank" rel="noopener">Tx</a></span></span>' +
        '<span class="t-actions"><button class="btn btn-buy btn-sm" data-act="buy" data-i="' + i + '">Buy</button><button class="btn btn-sell btn-sm" data-act="sell" data-i="' + i + '">Sell</button></span>' +
        "</div>";
    };
    const live = [], recent = [];
    state.trades.forEach((t, i) => (t._live ? live : recent).push(row(t, i)));
    $("feedList").innerHTML =
      (live.length ? '<div class="feed-section">Live</div>' + live.join("") : "") +
      (recent.length ? '<div class="feed-section">Recent activity</div>' + recent.join("") : "");
    state.trades.forEach((t) => { t._new = false; });
  }

  // ---------- current token ----------
  const TI = { key: "", seq: 0, at: 0, data: null, error: false };
  function tiAge(ts) {
    if (!ts) return "—";
    const sec = Math.max(0, Date.now() / 1000 - Number(ts));
    if (sec < 3600) return Math.max(1, Math.floor(sec / 60)) + "m";
    if (sec < 86400) return Math.floor(sec / 3600) + "h";
    if (sec < 365 * 86400) return Math.floor(sec / 86400) + "d";
    return Math.floor(sec / (365 * 86400)) + "y";
  }
  function tiSafe(u) {
    if (typeof u !== "string") return null;
    try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch (e) { return null; }
  }
  const TI_BRAND_SVG = {"basescan":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\" viewBox=\"0 0 140 122\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M25.222 57.583C25.222 56.905 25.356 56.234 25.616 55.609C25.877 54.983 26.258 54.415 26.738 53.937C27.218 53.459 27.788 53.081 28.415 52.824C29.041 52.567 29.713 52.436 30.390 52.44L38.958 52.468C40.324 52.468 41.635 53.010 42.601 53.976C43.567 54.942 44.109 56.252 44.109 57.619V90.019C45.074 89.733 46.309 89.428 47.668 89.108C48.610 88.886 49.449 88.353 50.05 87.595C50.650 86.837 50.977 85.898 50.977 84.931V44.744C50.977 43.377 51.520 42.067 52.486 41.101C53.452 40.135 54.762 39.592 56.128 39.592H64.722C66.089 39.592 67.399 40.135 68.365 41.101C69.331 42.067 69.873 43.377 69.873 44.744V82.044C69.873 82.044 72.023 81.174 74.116 80.29C74.894 79.961 75.558 79.410 76.025 78.706C76.491 78.003 76.741 77.177 76.741 76.333V31.866C76.741 30.500 77.284 29.190 78.250 28.224C79.215 27.258 80.525 26.715 81.891 26.715H90.476C91.842 26.716 93.150 27.259 94.115 28.225C95.080 29.191 95.622 30.500 95.622 31.866V68.483C103.066 63.089 110.609 56.601 116.595 48.8C117.463 47.667 118.038 46.338 118.268 44.929C118.497 43.521 118.375 42.077 117.911 40.728C115.14 32.756 110.735 25.450 104.979 19.278C99.222 13.106 92.241 8.204 84.481 4.885C76.721 1.566 68.354 -0.096 59.915 0.004C51.476 0.104 43.150 1.965 35.472 5.467C27.793 8.970 20.930 14.037 15.322 20.344C9.714 26.651 5.484 34.059 2.904 42.095C0.323 50.130 -0.551 58.616 0.335 67.009C1.222 75.402 3.852 83.517 8.055 90.836C8.788 92.098 9.865 93.125 11.161 93.797C12.457 94.468 13.918 94.756 15.371 94.626C16.995 94.483 19.017 94.281 21.421 93.999C22.468 93.88 23.434 93.380 24.135 92.595C24.837 91.809 25.225 90.794 25.226 89.741V57.583\" fill=\"white\" /><path d=\"M25.04 109.544C34.089 116.127 44.783 120.079 55.938 120.961C67.094 121.844 78.276 119.623 88.248 114.545C98.220 109.467 106.593 101.729 112.44 92.187C118.287 82.646 121.381 71.673 121.379 60.483C121.379 59.083 121.314 57.705 121.221 56.331C99.058 89.386 58.136 104.839 25.04 109.544Z\" fill=\"#0052FF\" /></svg>","birdeye":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\" viewBox=\"0 0 57 57\" fill=\"none\" aria-hidden=\"true\" focusable=\"false\"><path opacity=\"0.91\" d=\"M36.734 22.795C34.974 21.747 34.227 19.127 34.99 17.338C35.597 15.935 37.792 10.925 37.792 10.925H30.194L13.268 44.485C13.268 44.485 18.017 41.310 25.024 44.362C27.220 45.318 29.524 46.212 32.125 46.058C38.244 45.703 43.133 41.017 43.678 34.974C44.176 29.640 41.125 25.416 36.734 22.795ZM38.742 34.589C38.400 38.042 35.581 40.817 32.109 41.156C27.407 41.618 23.498 37.749 23.950 33.078C24.292 29.625 27.111 26.850 30.583 26.511C35.285 26.048 39.209 29.933 38.742 34.589Z\" fill=\"#e9edf2\" /><path d=\"M34.926 34.128C34.771 35.769 33.441 37.100 31.785 37.270C29.556 37.487 27.714 35.645 27.931 33.416C28.086 31.776 29.417 30.445 31.073 30.275C33.301 30.058 35.143 31.900 34.926 34.128Z\" fill=\"#e9edf2\" /></svg>","bscscan":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\" viewBox=\"0 0 140 122\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M25.222 57.583C25.222 56.905 25.356 56.234 25.616 55.609C25.877 54.983 26.258 54.415 26.738 53.937C27.218 53.459 27.788 53.081 28.415 52.824C29.041 52.567 29.713 52.436 30.390 52.44L38.958 52.468C40.324 52.468 41.635 53.010 42.601 53.976C43.567 54.942 44.109 56.252 44.109 57.619V90.019C45.074 89.733 46.309 89.428 47.668 89.108C48.610 88.886 49.449 88.353 50.05 87.595C50.650 86.837 50.977 85.898 50.977 84.931V44.744C50.977 43.377 51.520 42.067 52.486 41.101C53.452 40.135 54.762 39.592 56.128 39.592H64.722C66.089 39.592 67.399 40.135 68.365 41.101C69.331 42.067 69.873 43.377 69.873 44.744V82.044C69.873 82.044 72.023 81.174 74.116 80.29C74.894 79.961 75.558 79.410 76.025 78.706C76.491 78.003 76.741 77.177 76.741 76.333V31.866C76.741 30.500 77.284 29.190 78.250 28.224C79.215 27.258 80.525 26.715 81.891 26.715H90.476C91.842 26.716 93.150 27.259 94.115 28.225C95.080 29.191 95.622 30.500 95.622 31.866V68.483C103.066 63.089 110.609 56.601 116.595 48.8C117.463 47.667 118.038 46.338 118.268 44.929C118.497 43.521 118.375 42.077 117.911 40.728C115.14 32.756 110.735 25.450 104.979 19.278C99.222 13.106 92.241 8.204 84.481 4.885C76.721 1.566 68.354 -0.096 59.915 0.004C51.476 0.104 43.150 1.965 35.472 5.467C27.793 8.970 20.930 14.037 15.322 20.344C9.714 26.651 5.484 34.059 2.904 42.095C0.323 50.130 -0.551 58.616 0.335 67.009C1.222 75.402 3.852 83.517 8.055 90.836C8.788 92.098 9.865 93.125 11.161 93.797C12.457 94.468 13.918 94.756 15.371 94.626C16.995 94.483 19.017 94.281 21.421 93.999C22.468 93.88 23.434 93.380 24.135 92.595C24.837 91.809 25.225 90.794 25.226 89.741V57.583\" fill=\"white\" /><path d=\"M25.039 109.544C34.088 116.127 44.782 120.079 55.937 120.961C67.093 121.844 78.275 119.623 88.247 114.545C98.219 109.467 106.592 101.729 112.439 92.187C118.286 82.646 121.38 71.673 121.378 60.483C121.378 59.083 121.313 57.705 121.22 56.331C99.057 89.386 58.135 104.839 25.039 109.544Z\" fill=\"#F0B90B\" /></svg>","dexscreener":"<svg xmlns=\"http://www.w3.org/2000/svg\" version=\"1.1\" width=\"18\" height=\"18\" viewBox=\"0 0 96 96\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M0,0 L96,0 L96,96 L0,96 Z \" fill=\"#09090B\" transform=\"translate(0,0)\" /><path d=\"M0,0 L10,0 L19,4 L27,10 L30,10 L33,8 L36,8 L35,13 L33,13 L31,17 L30,19 L33,19 L34,25 L35,41 L37,43 L38,54 L35,53 L35,51 L32,51 L35,60 L35,63 L30,61 L27,60 L25,69 L22,72 L19,67 L16,67 L9,78 L6,81 L2,80 L-6,71 L-8,65 L-12,67 L-14,71 L-17,68 L-20,63 L-20,60 L-24,61 L-26,65 L-31,67 L-29,63 L-27,54 L-30,54 L-30,50 L-28,50 L-25,26 L-24,21 L-19,23 L-18,24 L-17,31 L-15,24 L-19,22 L-27,13 L-27,9 L-23,10 L-22,13 L-19,12 L-14,6 L-7,2 Z \" fill=\"#28282A\" transform=\"translate(44,6)\" /><path d=\"M0,0 L3,1 L5,4 L6,15 L14,19 L18,20 L17,25 L12,27 L17,32 L23,39 L27,50 L29,50 L32,43 L34,43 L36,37 L43,30 L45,29 L44,26 L39,23 L39,21 L47,18 L51,13 L52,5 L55,2 L58,25 L62,29 L62,33 L59,32 L59,30 L56,30 L59,39 L59,42 L54,40 L51,39 L49,48 L46,51 L43,46 L40,46 L33,57 L30,60 L26,59 L18,50 L16,44 L12,46 L10,50 L7,47 L4,42 L4,39 L0,40 L-2,44 L-7,46 L-5,42 L-3,33 L-6,33 L-6,29 L-4,29 L-1,5 Z \" fill=\"#F2F2F2\" transform=\"translate(20,27)\" /><path d=\"M0,0 L10,0 L19,4 L26,12 L31,14 L28,20 L19,28 L13,30 L10,33 L2,33 L-3,34 L-10,28 L-15,23 L-23,15 L-19,14 L-18,10 L-11,4 Z \" fill=\"#F7F7F7\" transform=\"translate(44,6)\" /><path d=\"M0,0 L5,0 L9,4 L9,13 L11,13 L9,18 L4,29 L0,28 L-4,18 L-8,15 L-5,6 Z \" fill=\"#E8E8E8\" transform=\"translate(46,41)\" /><path d=\"M0,0 L1,0 L1,5 L-3,5 L-1,12 L1,12 L2,18 L-3,17 L-9,13 L-9,18 L-13,25 L-17,24 L-21,19 L-27,28 L-31,33 L-36,33 L-41,28 L-45,23 L-46,20 L-49,19 L-51,23 L-54,24 L-58,15 L-57,13 L-53,20 L-49,15 L-46,15 L-41,23 L-35,30 L-31,29 L-24,19 L-22,16 L-18,17 L-15,21 L-11,10 L-6,11 L-3,13 L-6,5 L-6,1 L-3,1 L0,4 Z \" fill=\"#818182\" transform=\"translate(82,56)\" /><path d=\"M0,0 L4,1 L5,4 L8,5 L5,6 L12,13 L17,17 L17,19 L19,20 L16,20 L17,23 L22,25 L22,29 L18,29 L18,31 L22,31 L21,34 L21,32 L14,31 L8,27 L7,16 L7,13 L9,15 L10,22 L12,15 L8,13 L0,4 Z \" fill=\"#424243\" transform=\"translate(17,15)\" /><path d=\"M0,0 L4,1 L5,3 L6,19 L8,21 L8,28 L4,24 L1,3 L0,4 L-2,14 L-7,19 L-14,20 L-11,23 L-7,26 L-8,29 L-16,36 L-19,42 L-20,38 L-14,30 L-9,28 L-12,25 L-15,23 L-15,19 L-7,16 L-4,13 L-3,4 Z \" fill=\"#9A9A9B\" transform=\"translate(73,28)\" /><path d=\"M0,0 L1,3 L-5,6 L-6,9 L2,8 L4,4 L7,3 L6,8 L3,11 L-5,12 L-6,16 L-9,9 L-12,6 L-17,5 L-16,3 L-7,4 Z \" fill=\"#1D1D1F\" transform=\"translate(62,35)\" /><path d=\"M0,0 L3,3 L6,7 L9,2 L12,2 L17,10 L23,17 L26,18 L26,20 L22,20 L17,15 L13,10 L12,7 L9,6 L7,10 L4,11 L0,2 Z \" fill=\"#737375\" transform=\"translate(24,69)\" /><path d=\"M0,0 L1,3 L-4,8 L-11,9 L-8,12 L-4,15 L-5,18 L-13,25 L-16,31 L-17,27 L-11,19 L-6,17 L-9,14 L-12,12 L-12,8 L-4,5 Z \" fill=\"#959596\" transform=\"translate(70,39)\" /><path d=\"M0,0 L4,1 L5,4 L8,5 L5,6 L12,13 L17,17 L16,19 L7,12 L0,4 Z \" fill=\"#909091\" transform=\"translate(17,15)\" /><path d=\"M0,0 L5,2 L10,6 L14,3 L17,3 L16,8 L14,8 L12,12 L10,13 L11,10 L6,7 Z \" fill=\"#3A3A3C\" transform=\"translate(63,11)\" /><path d=\"M0,0 L5,4 L9,13 L10,17 L12,17 L15,10 L16,10 L16,15 L12,21 L9,20 L4,9 L4,6 L2,6 Z \" fill=\"#9C9C9C\" transform=\"translate(37,60)\" /><path d=\"M0,0 L3,0 L2,6 L0,8 L-8,8 L-7,4 Z \" fill=\"#606061\" transform=\"translate(64,36)\" /><path d=\"M0,0 L5,0 L9,4 L9,10 L7,6 L5,2 L0,3 L-2,6 L-4,14 L-6,14 L-7,16 L-7,12 L-3,3 Z \" fill=\"#989899\" transform=\"translate(46,41)\" /><path d=\"M0,0 L4,1 L6,4 L5,8 L1,3 L-5,12 L-10,17 L-9,13 L-2,3 Z \" fill=\"#656566\" transform=\"translate(60,72)\" /><path d=\"M0,0 L1,0 L1,5 L-3,5 L-1,12 L1,12 L2,18 L-3,17 L-4,15 L-1,15 L-4,10 L-6,5 L-6,1 L-3,1 L0,4 Z \" fill=\"#535354\" transform=\"translate(82,56)\" /><path d=\"M0,0 L3,0 L4,3 L8,4 L7,11 L3,11 Z \" fill=\"#1A1A1C\" transform=\"translate(43,66)\" /><path d=\"M0,0 L2,0 L0,22 L-2,28 L-3,28 L-2,18 L-1,1 Z \" fill=\"#5F5F60\" transform=\"translate(18,28)\" /><path d=\"M0,0 L3,3 L6,7 L9,2 L12,2 L12,4 L9,4 L8,9 L4,11 L0,2 Z \" fill=\"#A0A0A1\" transform=\"translate(24,69)\" /><path d=\"M0,0 L17,0 L23,3 L21,4 L15,2 L5,2 L-4,4 Z \" fill=\"#565657\" transform=\"translate(39,5)\" /><path d=\"M0,0 L4,1 L4,9 L2,7 L1,3 L0,4 L-1,12 L-3,11 L-3,4 Z \" fill=\"#B5B5B6\" transform=\"translate(73,28)\" /><path d=\"M0,0 L2,0 L3,8 L1,6 L0,3 L-7,9 L-11,9 L-10,5 L-9,7 L-3,3 Z \" fill=\"#555556\" transform=\"translate(22,66)\" /><path d=\"M0,0 L3,1 L3,3 L1,3 L0,15 L-1,23 L-2,23 L-2,10 Z \" fill=\"#BEBEBE\" transform=\"translate(20,27)\" /><path d=\"M0,0 L4,1 L8,3 L8,6 L2,6 L0,4 Z \" fill=\"#C0C0C0\" transform=\"translate(30,37)\" /><path d=\"M0,0 L7,5 L8,8 L6,8 L6,13 L4,12 L3,5 L-2,3 L-3,1 Z \" fill=\"#1F1F21\" transform=\"translate(22,25)\" /><path d=\"M0,0 L3,1 L1,1 L0,8 L-2,15 L-5,15 L-4,11 Z \" fill=\"#A6A6A7\" transform=\"translate(71,66)\" /><path d=\"M0,0 L1,2 L4,0 L7,0 L7,5 L3,9 L3,4 L0,4 Z \" fill=\"#909091\" transform=\"translate(14,56)\" /><path d=\"M0,0 L10,1 L6,3 L0,3 L-5,4 L-7,1 Z \" fill=\"#A7A7A8\" transform=\"translate(46,36)\" /><path d=\"M0,0 L0,3 L-6,10 L-9,14 L-8,9 L-4,3 Z \" fill=\"#808082\" transform=\"translate(62,56)\" /><path d=\"M0,0 L3,0 L2,4 L0,6 L-5,6 Z \" fill=\"#D4D4D5\" transform=\"translate(64,36)\" /><path d=\"M0,0 L5,1 L8,4 L8,6 L1,4 Z \" fill=\"#1B1B1C\" transform=\"translate(33,35)\" /><path d=\"M0,0 L2,1 L-5,8 L-10,11 L-12,10 L-9,9 L-8,6 L-3,3 Z \" fill=\"#ABABAC\" transform=\"translate(71,24)\" /><path d=\"M0,0 L2,4 L4,6 L2,6 L1,10 L-1,9 L0,7 L-2,7 L-1,3 Z \" fill=\"#404041\" transform=\"translate(57,47)\" /><path d=\"M0,0 L1,4 L-2,7 L-10,7 L-10,6 L-3,4 L-2,1 Z \" fill=\"#101012\" transform=\"translate(68,38)\" /><path d=\"M0,0 L3,0 L2,4 L-2,5 L-4,8 L-6,7 Z \" fill=\"#505051\" transform=\"translate(74,25)\" /><path d=\"M0,0 L2,0 L1,5 L-3,8 L-2,5 L-5,3 Z \" fill=\"#8C8C8D\" transform=\"translate(76,16)\" /><path d=\"M0,0 L3,2 L4,12 L5,15 L2,14 L1,3 Z \" fill=\"#727274\" transform=\"translate(23,28)\" /><path d=\"M0,0 L4,1 L-2,5 L-7,4 L-3,3 L-1,3 Z \" fill=\"#6C6C6D\" transform=\"translate(57,35)\" /><path d=\"M0,0 L0,3 L-5,9 L-7,9 L-5,5 Z M-8,9 Z \" fill=\"#28282A\" transform=\"translate(73,24)\" /><path d=\"M0,0 L5,2 L8,5 L7,8 L0,1 Z \" fill=\"#979798\" transform=\"translate(63,11)\" /><path d=\"M0,0 L1,2 L7,0 L3,4 L-1,4 Z \" fill=\"#373739\" transform=\"translate(12,71)\" /><path d=\"M0,0 L3,3 L4,8 L1,8 L0,4 Z \" fill=\"#555556\" transform=\"translate(41,58)\" /><path d=\"M0,0 L4,1 L5,6 L1,4 Z \" fill=\"#1B1B1C\" transform=\"translate(37,57)\" /><path d=\"M0,0 L8,6 L7,8 L0,3 Z \" fill=\"#9E9E9F\" transform=\"translate(26,26)\" /><path d=\"M0,0 L5,4 L5,10 L3,6 L0,2 Z \" fill=\"#787879\" transform=\"translate(50,41)\" /></svg>","discord":"<svg xmlns=\"http://www.w3.org/2000/svg\" fill=\"#e9edf2\" role=\"img\" viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M20.317 4.369a19.791 19.791 0 00-4.885-1.515.0741.074 0 00-.0785.037c-.211.375-.4447.864-.6083 1.249-1.844-.2762-3.68-.2762-5.486 0-.1636-.3933-.4058-.8742-.6177-1.249a.077.077 0 00-.0785-.037 19.736 19.736 0 00-4.885 1.515.069.0699 0 00-.0321.027C.5334 9.045-.319 13.579.0992 18.057a.0824.082 0 00.031.0561c2.052 1.507 4.041 2.422 5.992 3.029a.0777.077 0 00.084-.0276c.4616-.6304.873-1.295 1.226-1.994a.076.076 0 00-.0416-.1057c-.6528-.2476-1.274-.5495-1.872-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.251-.1923.371-.2914a.0743.074 0 01.077-.0105c3.927 1.793 8.18 1.793 12.061 0a.0739.073 0 01.078.0095c.1202.099.246.198.3728.292a.077.077 0 01-.0066.127 12.298 12.298 0 01-1.873.891.0766.076 0 00-.0407.106c.3604.698.771 1.362 1.225 1.993a.076.076 0 00.084.0286c1.961-.6067 3.949-1.521 6.002-3.029a.077.077 0 00.031-.0552c.5004-5.177-.8382-9.673-3.548-13.660a.061.061 0 00-.0312-.0286zM8.02 15.331c-1.182 0-2.156-1.085-2.156-2.419 0-1.333.9555-2.418 2.157-2.418 1.210 0 2.175 1.095 2.156 2.419 0 1.333-.9555 2.418-2.156 2.418zm7.974 0c-1.182 0-2.156-1.085-2.156-2.419 0-1.333.9554-2.418 2.156-2.418 1.210 0 2.175 1.095 2.156 2.419 0 1.333-.946 2.418-2.156 2.418Z\" /></svg>","gmgn":"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\" viewBox=\"0 0 32 32\" fill=\"none\" aria-hidden=\"true\" focusable=\"false\"><path fill=\"#A3E050\" d=\"M10 0h4v2h-4zM22 0h4v2h-4zM14 2h2v2h-2zM26 2h2v2h-2zM14 4h2v2h-2zM14 6h2v2h-2zM14 8h6v2h-6zM10 10h20v2h-20zM2 12h2v2h-2zM10 12h18v2h-18zM2 14h26v2h-26zM12 16h14v2h-14zM14 18h10v2h-10zM16 20h4v2h-4zM20 22h2v2h-2zM22 24h2v2h-2zM22 26h2v2h-2zM12 28h2v2h-2zM22 28h4v2h-4zM12 30h2v2h-2zM22 30h4v2h-4z\" /><path fill=\"#457F2C\" d=\"M14 0h2v2h-2zM26 0h2v2h-2zM10 2h2v2h-2zM18 2h2v2h-2zM22 2h2v2h-2zM30 2h2v2h-2zM10 4h2v2h-2zM18 4h2v2h-2zM22 4h2v2h-2zM30 4h2v2h-2zM10 6h2v2h-2zM18 6h2v2h-2zM18 6h2v2h-2zM22 6h2v2h-2zM30 6h2v2h-2zM2 8h4v2h-4zM10 8h2v2h-2zM30 8h2v2h-2zM2 10h2v2h-2zM6 10h2v2h-2zM32 10h2v2h-2zM2 12h2v2h-2zM32 12h2v2h-2zM2 14h2v2h-2zM32 14h2v2h-2zM2 16h2v2h-2zM32 16h2v2h-2zM2 18h6v2h-6zM30 18h2v2h-2zM8 20h4v2h-4zM28 20h2v2h-2zM12 22h2v2h-2zM26 22h2v2h-2zM10 24h2v2h-2zM26 24h2v2h-2zM10 26h2v2h-2zM26 26h2v2h-2zM8 28h2v2h-2zM28 28h2v2h-2zM8 30h2v2h-2zM28 30h2v2h-2z\" /><path fill=\"#D5F86B\" d=\"M10 2h4v2h-4zM22 2h4v2h-4zM2 10h4v2h-4zM4 12h6v2h-6z\" /><path fill=\"white\" d=\"M10 4h4v2h-4zM22 4h4v2h-4zM12 6h2v2h-2zM24 6h2v2h-2zM12 8h2v2h-2zM24 8h2v2h-2z\" /><path fill=\"#5DA040\" d=\"M26 4h2v2h-2zM26 6h2v2h-2zM20 8h2v2h-2zM26 8h2v2h-2zM8 10h2v2h-2zM28 12h2v2h-2zM28 14h2v2h-2zM2 16h4v2h-4zM26 16h4v2h-4zM8 18h6v2h-6zM24 18h4v2h-4zM12 20h4v2h-4zM20 20h4v2h-4zM26 20h2v2h-2zM14 22h2v2h-2zM22 22h2v2h-2zM12 24h2v2h-2zM24 24h2v2h-2zM12 26h2v2h-2zM24 26h2v2h-2zM10 28h2v2h-2zM26 28h2v2h-2zM10 30h2v2h-2zM26 30h2v2h-2z\" /><path fill=\"black\" d=\"M10 6h2v2h-2zM22 6h2v2h-2zM10 8h2v2h-2zM22 8h2v2h-2zM6 16h6v2h-6z\" /><path fill=\"#DFC855\" d=\"M16 22h4v2h-4zM14 24h8v2h-8zM14 26h8v2h-8zM14 28h8v2h-8zM14 30h8v2h-8z\" /></svg>","solscan":"<svg xmlns=\"http://www.w3.org/2000/svg\" version=\"1.1\" width=\"18\" height=\"18\" viewBox=\"0 0 96 96\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M0,0 L24,0 L35,4 L46,12 L53,20 L57,26 L59,31 L60,37 L60,60 L59,66 L57,66 L55,74 L50,80 L46,79 L40,74 L39,71 L35,68 L36,64 L39,58 L41,45 L37,34 L32,26 L23,21 L19,20 L4,20 L-5,23 L-5,25 L-10,29 L-14,36 L-16,42 L-16,54 L-12,64 L-7,70 L-5,71 L-5,73 L1,75 L3,76 L20,76 L25,75 L30,79 L34,83 L34,85 L38,87 L38,90 L25,96 L1,96 L-8,93 L-17,88 L-30,76 L-35,65 L-36,60 L-36,36 L-35,30 L-33,30 L-32,24 L-29,19 L-27,19 L-25,15 L-16,7 L-5,1 Z \" fill=\"#00E8B5\" transform=\"translate(36,0)\" /><path d=\"M0,0 L7,0 L16,4 L21,9 L23,14 L24,21 L21,31 L18,32 L16,36 L14,36 L14,38 L7,40 L-1,40 L-8,37 L-14,33 L-17,27 L-17,13 L-14,7 L-5,1 Z \" fill=\"#C648E3\" transform=\"translate(45,28)\" /></svg>","telegram":"<svg xmlns=\"http://www.w3.org/2000/svg\" fill=\"#e9edf2\" role=\"img\" viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z\" /></svg>","website":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#e9edf2\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20\" /></svg>","x":"<svg xmlns=\"http://www.w3.org/2000/svg\" fill=\"#e9edf2\" role=\"img\" viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z\" /></svg>"};
  function tiPaint() {
    const t = state.current;
    if (!t) {
      const bar = $("tokenBar"); bar.hidden = false; bar.classList.add("ti-initial");
      $("tokenIcon").innerHTML = '<span class="skel ld-fill"></span>';
      $("tokenName").innerHTML = '<span class="skel ti-skel-name"></span>';
      $("tokenSymbol").textContent = ""; $("tokenChain").innerHTML = ""; $("tokenChain").hidden = true;
      $("tokenMint").innerHTML = '<span class="skel ti-skel-ca"></span>';
      $("copyMint").hidden = true;
    } else {
      $("tokenBar").classList.remove("ti-initial");
      $("tokenChain").hidden = false;
      $("copyMint").hidden = t.mint === "native";
    }
    const d = TI.data, loading = !d && !TI.error;
    const info = d || {};
    if (t) {
      const symbol = tokenUnknown(t) && info.symbol ? "$" + info.symbol : tokenLabel(t);
      const name = info.name || t.tokenName || "";
      $("tokenName").textContent = name;
      $("tokenName").title = name;
      $("tokenName").hidden = !name || ("$" + name).toLowerCase() === symbol.toLowerCase();
      $("tokenSymbol").style.color = name && ("$" + name).toLowerCase() !== symbol.toLowerCase() ? "" : "var(--text)";
      $("tokenSymbol").textContent = symbol;
      $("tokenChain").innerHTML = '<i class="cdot c-' + esc(t.chain) + '"></i>' + esc(chainLabel(t.chain));
      $("tokenMint").textContent = t.mint === "native" ? "Native" : t.mint;
      $("tokenMint").title = t.mint;
      const icon = t.icon || info.image;
      const iconKey = t.chain + ":" + t.mint + ":" + (icon || "");
      if ($("tokenIcon").dataset.key !== iconKey) {
        $("tokenIcon").innerHTML = icon ? '<img src="' + esc(icon) + '" alt="" referrerpolicy="no-referrer">' : esc(tokenText(t).slice(0, 2));
        $("tokenIcon").dataset.key = iconKey;
      }
    } else {
      $("tokenName").hidden = false;
      delete $("tokenIcon").dataset.key;
    }
    const stats = [
      ["Price", priceText(info.price)],
      ["24h", pctText(info.change24h), pnlClass(info.change24h)],
      [info.isFdv ? "FDV" : "Mkt cap", info.marketCap == null ? "—" : usd(info.marketCap)],
      ["Liquidity", info.liquidity == null ? "—" : usd(info.liquidity)],
      ["24h volume", info.volume24h == null ? "—" : usd(info.volume24h)]
    ];
    if (info.holders != null) stats.push(["Holders", Number(info.holders).toLocaleString("en-US", { notation: Number(info.holders) >= 100000 ? "compact" : "standard", maximumFractionDigits: 1 })]);
    stats.push(["Age", tiAge(info.createdAt), "", info.createdAt ? new Date(info.createdAt * 1000).toLocaleString("en-US") : ""]);
    $("tokenStats").style.setProperty("--ti-count", String(stats.length));
    $("tokenStats").setAttribute("aria-busy", loading ? "true" : "false");
    $("tokenStats").innerHTML = stats.map(([label, value, cls, title]) =>
      '<div class="ti-stat"' + (title ? ' title="' + esc(title) + '"' : '') + '><span class="ti-label">' + label + '</span><span class="ti-value ' + (cls || "") + '">' +
      (loading ? '<span class="skel ti-skel-value"></span>' : esc(value)) + '</span></div>').join("");
    const box = $("tokenLinks");
    if (loading || !t) {
      box.innerHTML = Array.from({ length: 4 }, () => '<span class="skel ti-link-skel"></span>').join("");
      return;
    }
    const mint = encodeURIComponent(t.mint);
    const dex = t.chain === "bnb" ? "bsc" : t.chain;
    const links = [];
    const add = (icon, label, url, group) => { const safe = tiSafe(url); if (safe) links.push({ icon, label, url: safe, group }); };
    const social = info.links || {};
    add("x", "X", social.x, "social");
    add("website", "Website", social.website, "social");
    add("telegram", "Telegram", social.telegram, "social");
    add("discord", "Discord", social.discord, "social");
    if (t.mint !== "native") {
      add("dexscreener", "DexScreener", "https://dexscreener.com/" + dex + "/" + mint, "chart");
      add("gmgn", "GMGN", "https://gmgn.ai/" + (t.chain === "solana" ? "sol" : dex) + "/token/" + mint, "chart");
      if (t.chain === "solana") {
        add("birdeye", "Birdeye", "https://birdeye.so/token/" + mint + "?chain=solana", "chart");
        add("solscan", "Solscan", "https://solscan.io/token/" + mint, "chart");
      } else if (t.chain === "base") add("basescan", "BaseScan", "https://basescan.org/token/" + mint, "chart");
      else if (t.chain === "bnb") add("bscscan", "BscScan", "https://bscscan.com/token/" + mint, "chart");
    }
    box.innerHTML = links.map((l, i) => (i > 0 && l.group !== links[i - 1].group ? '<span class="ti-sep" aria-hidden="true"></span>' : "") +
      '<a class="ti-link" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(l.label) + '" data-ti-tip="' + esc(l.label) + '">' + (TI_BRAND_SVG[l.icon] || '') + '</a>').join("") +
      (TI.error ? '<button class="ti-retry" id="tiRetry" aria-label="Retry token information" data-ti-tip="Retry token information">Retry</button>' : "");
    if ($("tiRetry")) $("tiRetry").onclick = () => { TI.key = ""; renderTokenBar(); };
  }
  function tiLoad(t, key) {
    const seq = ++TI.seq;
    TI.at = Date.now();
    const url = C.api + "?action=tokeninfo&chain=" + encodeURIComponent(t.chain) + "&token=" + encodeURIComponent(t.mint);
    fetch(url, { cache: "no-store" }).then(async (r) => {
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || "Token information unavailable");
      return j;
    }).then((j) => {
      ldCacheSet(url, j);
      if (seq !== TI.seq || TI.key !== key) return;
      TI.data = j; TI.error = false; tiPaint();
    }).catch(() => {
      if (seq !== TI.seq || TI.key !== key) return;
      if (!TI.data) TI.error = true;
      tiPaint();
    });
  }
  function renderTokenBar() {
    const t = state.current;
    const bar = $("tokenBar");
    bar.hidden = false;
    if (!t) {
      if (TI.key !== "") { TI.key = ""; TI.seq++; TI.data = null; TI.error = false; }
      if (!feedLoading && state.loaded) {
        bar.hidden = true;
        return;
      }
      tiPaint(); return;
    }
    if (typeof SW !== "undefined" && $("tradePanel") && !SW.busy) {
      const changedToken = !SW.token || SW.token.chain !== t.chain || SW.token.mint.toLowerCase() !== String(t.mint).toLowerCase();
      if (changedToken && (!SW.token || !SW.explicitSelection || SW.room !== state.selected)) swOpen(t, "buy", false);
    }
    const key = t.chain + ":" + t.mint;
    if (typeof swRememberToken === "function") swRememberToken();
    if (TI.key !== key) {
      TI.key = key; TI.seq++; TI.error = false;
      const url = C.api + "?action=tokeninfo&chain=" + encodeURIComponent(t.chain) + "&token=" + encodeURIComponent(t.mint);
      TI.data = t.mint === "native" ? { links: {} } : ldCacheGet(url);
      tiPaint();
      if (t.mint !== "native") tiLoad(t, key);
    } else {
      tiPaint();
      if (t.mint !== "native" && Date.now() - TI.at > 60000) tiLoad(t, key);
    }
  }

  // ---------- swaps ----------
  const DEFAULT_SETTINGS = { buy: { solana: 0.1, base: 0.01, bnb: 0.02 }, slippage: 1, quickBuy: false };
  function getSettings() { const v = store.get("copylive.settings", {}) || {}; return { ...DEFAULT_SETTINGS, ...v, buy: { ...DEFAULT_SETTINGS.buy, ...(v.buy || {}) } }; }
  function recordCopyTrade(t) {
    const list = store.get("copylive.copytrades", []) || [];
    list.unshift(t);
    store.set("copylive.copytrades", list.slice(0, 200));
    document.dispatchEvent(new CustomEvent("copylive:copytrades"));
  }
  const txLink = (chain, tx) => chain === "solana" ? "https://solscan.io/tx/" + tx : chain === "bnb" ? "https://bscscan.com/tx/" + tx : "https://basescan.org/tx/" + tx;

  async function openSolSwap(mint, side, meta) { swOpen({ chain: 'solana', mint, ...(meta || {}) }, side, true); }

  const EVM_CHAINS = {
    base: { chainId: "0x2105", chainName: "Base", rpcUrls: ["https://mainnet.base.org"], blockExplorerUrls: ["https://basescan.org"], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } },
    bnb: { chainId: "0x38", chainName: "BNB Smart Chain", rpcUrls: ["https://bsc-dataseed.bnbchain.org"], blockExplorerUrls: ["https://bscscan.com"], nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 } },
  };
  async function ensureEvmChain(chain) {
    const w = state.wallets.evm;
    if (!w || !w.provider) return false;
    const want = EVM_CHAINS[chain];
    try {
      const cur = await w.provider.request({ method: "eth_chainId" });
      if (cur && cur.toLowerCase() === want.chainId) return true;
      await w.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want.chainId }] });
      toast("Switched wallet to " + chainLabel(chain), "success");
      return true;
    } catch (e) {
      if (e && (e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902))) {
        try { await w.provider.request({ method: "wallet_addEthereumChain", params: [want] }); return true; } catch (e2) {}
      }
      toast("Could not switch wallet to " + chainLabel(chain), "error");
      return false;
    }
  }
  async function openEvmSwap(t, side) { swOpen(t, side, true); }
  function tradeAction(t, side) {
    if (!t) return;
    const s = state.streamers.find((x) => x.id === state.selected);
    if (s) { state.current = t; state.tokenPicked = true; renderTokenBar(); }
    swOpen(t, side, true);
  }

  // ---------- wallets ----------
  const eip6963 = [];
  window.addEventListener("eip6963:announceProvider", (e) => { if (e.detail && !eip6963.some((d) => d.info.uuid === e.detail.info.uuid)) eip6963.push(e.detail); });
  try { window.dispatchEvent(new Event("eip6963:requestProvider")); } catch (e) {}

  const WALLET_DEFS = [
    { id: "phantom", name: "Phantom", kind: "solana", url: "https://phantom.com/download" },
    { id: "solflare", name: "Solflare", kind: "solana", url: "https://solflare.com/download" },
    { id: "backpack", name: "Backpack", kind: "solana", url: "https://backpack.app/download" },
    { id: "metamask", name: "MetaMask", kind: "evm", url: "https://metamask.io/download/" },
    { id: "coinbase", name: "Coinbase Wallet", kind: "evm", url: "https://www.coinbase.com/wallet/downloads" },
    { id: "rabby", name: "Rabby", kind: "evm", url: "https://rabby.io/" },
  ];
  function evmProviders() {
    const out = [];
    for (const d of eip6963) out.push({ name: d.info.name, rdns: d.info.rdns || "", icon: d.info.icon, provider: d.provider });
    const eth = window.ethereum;
    const list = eth && Array.isArray(eth.providers) ? eth.providers : eth ? [eth] : [];
    for (const p of list) {
      if (out.some((o) => o.provider === p)) continue;
      const name = p.isRabby ? "Rabby" : p.isCoinbaseWallet ? "Coinbase Wallet" : p.isMetaMask ? "MetaMask" : "Browser wallet";
      out.push({ name, rdns: "", provider: p });
    }
    return out;
  }
  function walletProvider(id) {
    if (id === "phantom") return window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
    if (id === "solflare") return window.solflare?.isSolflare ? window.solflare : null;
    if (id === "backpack") return window.backpack?.isBackpack ? window.backpack : (window.backpack?.solana || null);
    const evm = evmProviders();
    if (id === "metamask") return (evm.find((o) => /metamask/i.test(o.rdns + o.name) && !/rabby/i.test(o.name)) || {}).provider || null;
    if (id === "coinbase") return (evm.find((o) => /coinbase/i.test(o.rdns + o.name) || o.provider.isCoinbaseWallet) || {}).provider || null;
    if (id === "rabby") return (evm.find((o) => /rabby/i.test(o.rdns + o.name) || o.provider.isRabby) || {}).provider || null;
    return null;
  }
  const WALLET_LOGOS = {
    phantom: "assets/wallets/phantom.svg?v=16", solflare: "assets/wallets/solflare.svg?v=16",
    backpack: "assets/wallets/backpack.png?v=16", metamask: "assets/wallets/metamask.svg?v=16",
    coinbase: "assets/wallets/coinbase.svg?v=16", rabby: "assets/wallets/rabby.png?v=16"
  };
  const standardWallets = [];
  function refreshWalletIcons() {
    if ($("walletModal") && !$("walletModal").hidden) openWalletModal();
    if (state.wallets.solana || state.wallets.evm) {
      renderWallet();
      document.dispatchEvent(new CustomEvent("copylive:wallet-icons"));
    }
  }
  function registerStandardWallet(...ws) {
    for (const w of ws) if (w && !standardWallets.includes(w)) standardWallets.push(w);
    queueMicrotask(refreshWalletIcons);
    return () => {
      for (const w of ws) { const i = standardWallets.indexOf(w); if (i >= 0) standardWallets.splice(i, 1); }
      queueMicrotask(refreshWalletIcons);
    };
  }
  window.addEventListener("wallet-standard:register-wallet", (e) => {
    try { if (typeof e.detail === "function") e.detail({ register: registerStandardWallet }); } catch (_) {}
  });
  try {
    window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: Object.freeze({ register: registerStandardWallet }) }));
  } catch (_) {}
  window.addEventListener("eip6963:announceProvider", () => queueMicrotask(refreshWalletIcons));

  function walletIcon(id, icon, provider) {
    let reported = "";
    if (provider || (WALLET_LOGOS[id] && walletProvider(id))) {
      const p = provider || walletProvider(id);
      const evm = eip6963.find((d) => d.provider === p);
      if (evm && evm.info && evm.info.icon) reported = evm.info.icon;
      if (!reported) {
        const def = WALLET_DEFS.find((d) => d.id === id);
        const standard = standardWallets.find((w) => {
          const n = String(w.name || "").toLowerCase();
          return n === id || (def && n === def.name.toLowerCase()) || (id === "solflare" && n === "solflare");
        });
        if (standard && standard.icon) reported = standard.icon;
      }
      if (!reported && p && typeof p.icon === "string") reported = p.icon;
    }
    if (!reported && icon) reported = icon;
    const safe = typeof reported === "string" && /^(data:image\/(?:png|svg\+xml|webp|jpeg|gif);|https:\/\/)/i.test(reported) ? reported : "";
    const fallback = WALLET_LOGOS[id] || "";
    const src = safe || fallback;
    if (src) return '<img class="w-ic w-logo w-ic-' + esc(id) + '" src="' + esc(src) + '" data-wallet-fallback="' + esc(fallback) + '" alt="" width="28" height="28">';
    return '<span class="w-ic w-ic-browser" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M16 10h5v5h-5z"/></svg></span>';
  }
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("w-logo")) return;
    const fallback = img.dataset.walletFallback;
    if (fallback && img.getAttribute("src") !== fallback) img.src = fallback;
  }, true);

  async function connectWallet(id, name, provider, kind) {
    const pending = toast("Confirm in " + name, "pending", { sticky: true });
    try {
      let addr;
      if (kind === "solana") { const r = await provider.connect(); addr = (r?.publicKey || provider.publicKey).toString(); }
      else { const acc = await provider.request({ method: "eth_requestAccounts" }); addr = acc[0]; }
      state.wallets[kind] = { kind, id, name, address: addr, provider };
      state.wallet = state.wallets[kind];
      store.set("copylive.wallets", { solana: state.wallets.solana ? { id, name } : savedWallets().solana, evm: state.wallets.evm ? { id, name } : savedWallets().evm, [kind]: { id, name } });
      $("walletModal").hidden = true;
      renderWallet();
      pending.update(name + " connected", "success");
      document.dispatchEvent(new CustomEvent("copylive:wallet"));
    } catch (e) { pending.update("Connection to " + name + " cancelled", "error"); }
  }
  function savedWallets() { return store.get("copylive.wallets", {}) || {}; }
  function openWalletModal(prefer) {
    const box = $("walletOptions");
    const rows = [];
    const groups = [["solana", "Solana"], ["evm", "Base and BNB Chain"]];
    if (prefer === "evm") groups.reverse();
    for (const [kind, label] of groups) {
      rows.push('<div class="w-group">' + (kind === "solana" ? '<i class="cdot c-solana"></i>' : '<i class="cdot c-base"></i><i class="cdot c-bnb"></i>') + "<span>" + label + "</span></div>");
      for (const d of WALLET_DEFS.filter((x) => x.kind === kind)) {
        const p = walletProvider(d.id);
        const cur = state.wallets[kind];
        const connected = cur && cur.id === d.id;
        rows.push(p
          ? '<button class="w-opt" data-id="' + d.id + '">' + walletIcon(d.id) + '<span>' + d.name + "</span><small>" + (connected ? "Connected" : "Detected") + "</small></button>"
          : '<a class="w-opt is-missing" href="' + d.url + '" target="_blank" rel="noopener">' + walletIcon(d.id) + "<span>" + d.name + "</span><small>Install</small></a>");
      }
      if (kind === "evm") {
        const known = /metamask|coinbase|rabby/i;
        evmProviders().filter((o) => !known.test(o.rdns + " " + o.name)).forEach((o, i) => {
          rows.push('<button class="w-opt" data-other="' + i + '">' + walletIcon("browser", o.icon) + "<span>" + esc(o.name) + "</span><small>Detected</small></button>");
        });
      }
    }
    box.innerHTML = rows.join("");
    box.querySelectorAll(".w-opt[data-id]").forEach((b) => (b.onclick = () => {
      const d = WALLET_DEFS.find((x) => x.id === b.dataset.id);
      connectWallet(d.id, d.name, walletProvider(d.id), d.kind);
    }));
    const others = evmProviders().filter((o) => !/metamask|coinbase|rabby/i.test(o.rdns + " " + o.name));
    box.querySelectorAll(".w-opt[data-other]").forEach((b) => (b.onclick = () => { const o = others[+b.dataset.other]; connectWallet("injected", o.name, o.provider, "evm"); }));
    $("walletModal").hidden = false;
  }
  function disconnectWallet(kind) {
    const w = state.wallets[kind];
    if (!w) return;
    try { if (kind === "solana") w.provider?.disconnect?.(); } catch (e) {}
    state.wallets[kind] = null;
    state.wallet = state.wallets.solana || state.wallets.evm;
    const sv = savedWallets(); delete sv[kind]; store.set("copylive.wallets", sv);
    renderWallet();
    toast(w.name + " disconnected", "info");
    document.dispatchEvent(new CustomEvent("copylive:wallet"));
  }
  function renderWallet() {
    const sol = state.wallets.solana, evm = state.wallets.evm;
    const any = sol || evm;
    $("connectBtn").hidden = !!any;
    $("walletChip").hidden = !any;
    if (!any) return;
    const chip = $("walletChip");
    let html = "";
    if (sol) html += '<span class="chip-part">' + walletIcon(sol.id, null, sol.provider || null) + '<span class="chip-addr">' + esc(short(sol.address)) + "</span></span>";
    if (evm) html += '<span class="chip-part">' + walletIcon(evm.id, null, evm.provider || null) + '<span class="chip-addr">' + esc(short(evm.address)) + "</span></span>";
    chip.innerHTML = html;
    chip.title = "Open profile";
  }
  function openProfile() { location.hash = "#/profile"; }
  // silent reconnect for previously connected wallets
  setTimeout(async () => {
    const sv = savedWallets();
    for (const kind of ["solana", "evm"]) {
      if (!sv[kind] || state.wallets[kind]) continue;
      const id = sv[kind].id;
      let p = id === "injected" ? (evmProviders()[0] || {}).provider : walletProvider(id);
      if (!p) continue;
      try {
        let addr;
        if (kind === "solana") { const r = await p.connect({ onlyIfTrusted: true }); addr = (r?.publicKey || p.publicKey)?.toString(); }
        else { const acc = await p.request({ method: "eth_accounts" }); addr = acc && acc[0]; }
        if (addr) { state.wallets[kind] = { kind, id, name: sv[kind].name, address: addr, provider: p }; state.wallet = state.wallets.solana || state.wallets.evm; renderWallet(); document.dispatchEvent(new CustomEvent("copylive:wallet")); }
      } catch (e) {}
    }
  }, 800);

  // ---------- mobile ----------
  function showPanel(p) {
    const l = document.querySelector(".layout");
    l.classList.remove("show-stage", "show-feed", "show-playlist");
    l.classList.add("show-" + p);
    document.querySelectorAll(".m-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.panel === p));
  }


  // ---------- CopyLive swap panel ----------
  const SW = {
    token: null, side: "buy", amount: "", rawOverride: null, slippage: 1,
    seq: 0, tokenSeq: 0, balanceSeq: 0, quote: null, market: null, decimals: null,
    balance: null, busy: false, review: false, error: "", loading: false, timer: null, result: null
  };
  const ABI_S = {
 "decimals": "0x313ce567",
 "balanceOf": "0x70a08231",
 "allowance": "0xdd62ed3e",
 "approve": "0x095ea7b3",
 "quoteV3": "0xcdca1753",
 "quoteV2": "0xd06ca61f",
 "quoteAero": "0x5509a1ac",
 "v2Buy": "0x7ff36ab5",
 "v2Sell": "0x18cbafe5",
 "aeroBuy": "0x903638a4",
 "aeroSell": "0xc6b7f1b6",
 "baseV3": "0xb858183f",
 "bnbV3": "0xc04b8d59",
 "multiBase": "0x5ae401dc",
 "multiBnb": "0xac9650d8",
 "unwrap": "0x49404b7c",
 "refund": "0x12210e8a",
 "WETH": "0x4aa4a4fc",
 "weth": "0x3fc8cef3",
 "v4quote": "0xaa9d21cb",
 "execute": "0x3593564c",
 "permitAllowance": "0x927da105",
 "permitApprove": "0x87517c45"
};
  const DEX = {
    base: { wrapped: "0x4200000000000000000000000000000000000006", stable: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", native: "ETH", wrappedName: "WETH", stableName: "USDC",
      v2: "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24", v3: "0x2626664c2603336E57B271c5C0b26F421741e481", quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
      fees: [500, 3000, 100, 10000], bridgeFee: 500, name: "Uniswap" },
    bnb: { wrapped: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", stable: "0x55d398326f99059fF775485246999027B3197955", native: "BNB", wrappedName: "WBNB", stableName: "USDT",
      v2: "0x10ED43C718714eb63d5aA57B78B54704E256024E", v3: "0x1b81D678ffb9C0263b24A97847620C99d213eB14", quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      fees: [2500, 500, 100, 10000], bridgeFee: 100, name: "PancakeSwap" }
  };
  const abWord = (v) => {
    if (typeof v === "boolean") v = v ? 1 : 0;
    if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) return v.slice(2).toLowerCase().padStart(64, "0");
    return BigInt(v).toString(16).padStart(64, "0");
  };
  const abBytes = (h) => { h = h.replace(/^0x/, ""); return abWord(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, "0"); };
  const abAddrs = (a) => abWord(a.length) + a.map(abWord).join("");
  const abWords = (h) => { h = (h || "0x").replace(/^0x/, ""); const a = []; for (let i = 0; i + 64 <= h.length; i += 64) a.push(BigInt("0x" + h.slice(i, i + 64))); return a; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function toUnits(value, decimals) {
    const s = String(value ?? "").trim();
    if (!/^\d*\.?\d*$/.test(s) || !s || s === ".") throw new Error("Enter a valid amount");
    const [a, b = ""] = s.split(".");
    if (b.length > decimals && /[1-9]/.test(b.slice(decimals))) throw new Error("Too many decimal places");
    return BigInt(a || "0") * (10n ** BigInt(decimals)) + BigInt((b.slice(0, decimals) || "").padEnd(decimals, "0") || "0");
  }
  function fromUnits(v, decimals, max = 8) {
    if (v == null) return "";
    const neg = v < 0n; if (neg) v = -v;
    const base = 10n ** BigInt(decimals);
    const whole = v / base;
    const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
    let f = frac.slice(0, max);
    if (whole === 0n && !/[1-9]/.test(f) && frac) {
      const first = frac.search(/[1-9]/);
      f = frac.slice(0, first + 4);
    }
    f = f.replace(/0+$/, "");
    return (neg ? "-" : "") + whole.toString() + (f ? "." + f : "");
  }
  function swapNum(v) {
    if (v == null || !isFinite(Number(v))) return "—";
    const n = Number(v);
    if (n === 0) return "0";
    if (Math.abs(n) >= 1000) return fmtNum(n);
    return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
  }
  async function swApi(op, data) {
    const r = await fetch(C.api + "?action=swap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op, ...data }), cache: "no-store" });
    let j; try { j = await r.json(); } catch (e) { throw new Error("Swap service unavailable"); }
    if (!r.ok || j.error) throw new Error(j.error || "Swap service unavailable");
    return j;
  }
  const evCall = (to, data) => ({ method: "eth_call", params: [{ to, data }, "latest"] });
  async function swRpc(chain, calls) {
    const chunks = [];
    for (let i = 0; i < calls.length; i += 40) chunks.push(calls.slice(i, i + 40));
    const out = await Promise.all(chunks.map((c) => swApi("rpc", { chain, calls: c })));
    return out.flatMap((x) => x.results);
  }
  function swWallet(chain = SW.token && SW.token.chain) { return chain === "solana" ? state.wallets.solana : state.wallets.evm; }
  function swKind() { return SW.token && SW.token.chain === "solana" ? "solana" : "evm"; }
  function swNative(chain) { return chain === "solana" ? "SOL" : chain === "bnb" ? "BNB" : "ETH"; }
  function swNativeDec(chain) { return chain === "solana" ? 9 : 18; }
  function swRoot() { return $("tradePanel"); }
  function swQ(s) { return swRoot().querySelector(s); }

  function swPlace() {
    const p = swRoot(), modal = $("evmModal");
    if (!p) return;
    const mobile = window.innerWidth <= 900;
    if (mobile) {
      if (p.parentElement !== $("evmBody")) { p.hidden = true; $("evmBody").replaceChildren(p); }
    } else {
      const dock = $("tradeDock");
      if (p.parentElement !== dock) { dock.appendChild(p); p.hidden = false; }
      modal.hidden = true;
    }
  }
  function swOpen(t, side = "buy", explicit = true) {
    if (!t || !t.mint || t.mint === "native" || !C.chains[t.chain]) return;
    if (SW.busy) {
      if (window.innerWidth <= 900) { swPlace(); swRoot().hidden = false; $("evmModal").hidden = false; }
      return;
    }
    const same = SW.token && SW.token.chain === t.chain && SW.token.mint.toLowerCase() === t.mint.toLowerCase();
    const st = getSettings();
    if (!same || SW.side !== side) {
      SW.side = side === "sell" ? "sell" : "buy";
      SW.amount = SW.side === "buy" ? String(st.buy[t.chain] || "") : "";
      SW.rawOverride = null; SW.quote = null; SW.error = ""; SW.review = false; SW.result = null;
    }
    if (!same) {
      const early = swRoot();
      if (early && early.dataset.early) {
        const ea = $("swAmount"), es = $("swSlippage");
        if (ea && ea.value !== early.dataset.defaultAmount) SW.draftAmount = ea.value.trim();
        if (es && es.value !== "1") SW.draftSlippage = es.value.trim();
        delete early.dataset.early;
      }
      SW.token = { ...t }; SW.market = null; SW.decimals = null; SW.balance = null;
      SW.slippage = Number(st.slippage ?? 1);
      SW.loading = SW.side === "buy"; SW.error = "";
      if (SW.draftAmount != null && SW.side === "buy") { SW.amount = SW.draftAmount; SW.draftAmount = null; }
      if (SW.draftSlippage != null) { SW.slippage = SW.draftSlippage; SW.draftSlippage = null; }
      const known = store.get("copylive.decimals:" + t.chain + ":" + t.mint, null);
      if (Number.isInteger(known)) SW.decimals = known;
      SW.tokenSeq++; SW.seq++;
      swPrefetchQuote(SW.token);
      swBuild();
      swLoadToken();
    } else {
      SW.token = { ...SW.token, ...t };
      swBuild();
      swLoadBalances();
      swSchedule(0);
    }
    if (explicit) { SW.explicitSelection = true; SW.room = state.selected; }
    else if (SW.room !== state.selected) { SW.explicitSelection = false; SW.room = state.selected; }
    swPlace();
    if (explicit) {
      if (window.innerWidth <= 900) {
        swRoot().hidden = false; $("evmModal").hidden = false;
      } else {
        swRoot().hidden = false;
        $("tradeDock").classList.toggle("profile-dock", !!document.body.classList.contains("page-open"));
      }
    }
  }
  const SW_PRE = { seq: 0, id: null };
  function swSavedToken(id) {
    if (!id) return null;
    const v = store.get("copylive.lastToken:" + id, null);
    if (v && v.mint && C.chains[v.chain]) return v;
    const cached = ldCacheGet(C.api + "?action=streamers");
    const s = state.streamers.find((x) => x.id === id) || (cached && cached.streamers || []).find((x) => x.id === id);
    const chains = s && s.wallets ? feedChainsFor(s) : ["solana", "base", "bnb"];
    for (const c of chains) {
      const j = ldCacheGet(C.api + "?action=trades&feed=1&id=" + encodeURIComponent(id) + "&chain=" + c);
      if (j && !j.error) {
        const t = j.lastBuy || (j.trades || []).find((x) => x.side === "buy") || (j.trades || [])[0];
        if (t && t.mint && C.chains[t.chain]) return t;
      }
    }
    const ov = state.overview || ldCacheGet(C.api + "?action=overview");
    const row = ov && ov.pnl && ov.pnl.find((x) => x.id === id);
    const t = row && (row.lastBuy || row.lastToken);
    return t && t.mint && C.chains[t.chain] ? t : null;
  }
  function swRememberToken() {
    if (!state.selected) return;
    store.set("copylive.lastStreamer", state.selected);
    const t = state.current;
    if (t && t.mint && t.mint !== "native") {
      store.set("copylive.lastToken:" + state.selected, {
        chain: t.chain, mint: t.mint, symbol: t.symbol, icon: t.icon || null,
        tokenName: t.tokenName || null, side: t.side || "buy", time: t.time || 0,
        unknownSymbol: !!t.unknownSymbol
      });
    }
  }
  function swPreload(id, explicitId = true) {
    const seq = ++SW_PRE.seq;
    SW_PRE.id = id || null;
    const local = swSavedToken(id);
    if (local && !SW.busy) {
      swOpen(local, "buy", false);
      if (state.selected === id && !state.current) { state.current = local; renderTokenBar(); }
    }
    const params = new URLSearchParams({ action: "preload" });
    if (explicitId && id) params.set("id", id);
    if (state.chain !== "all") params.set("chain", state.chain);
    fetch(C.api + "?" + params.toString(), { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((j) => {
      if (seq !== SW_PRE.seq || !j || !j.token || !j.token.mint || SW.busy) return;
      if (state.selected && state.selected !== j.id) return;
      if (SW.feedReadyFor === j.id && state.selected === j.id) return;
      if (SW.explicitSelection) return;
      const t = j.token;
      if (!state.selected) {
        if (!SW.token) swOpen(t, "buy", false);
        return;
      }
      if (!state.tokenPicked) {
        // Prefer a newer saved token only if its timestamp is actually later.
        if (!state.current || (Number(t.time) || 0) >= (Number(state.current.time) || 0)) state.current = t;
        renderTokenBar();
      }
    }).catch(() => {});
  }
  function swPendingChain() {
    if (state.chain !== "all" && C.chains[state.chain]) return state.chain;
    return state.selected && C.chains[state.feedChain] ? state.feedChain : "solana";
  }
  function swPendingBuild() {
    const p = swRoot();
    const st = getSettings(), chain = swPendingChain();
    // Keep the initial static panel and any values the user already entered.
    const oldAmount = $("swAmount"), oldSlip = $("swSlippage");
    if (p.dataset.early) {
      if (oldAmount && oldAmount.value !== p.dataset.defaultAmount) SW.draftAmount = oldAmount.value.trim();
      if (oldSlip && oldSlip.value !== "1") SW.draftSlippage = oldSlip.value.trim();
      delete p.dataset.early;
    }
    const loading = (!state.loaded && !state.streamersFailed) || (feedLoading && LD.sections.has("feed"));
    const amount = SW.draftAmount != null ? SW.draftAmount : String(st.buy[chain] || "");
    SW.amount = amount;
    SW.slippage = SW.draftSlippage != null ? SW.draftSlippage : Number(st.slippage ?? 1);
    const w = state.wallets[chain === "solana" ? "solana" : "evm"];
    p.innerHTML =
      '<div class="sw-head"><div class="sw-token">' +
      (loading ? '<span class="skel sw-skel-icon"></span><span class="sw-token-text"><span class="skel sw-skel-name"></span><span class="skel sw-skel-price"></span></span>'
        : '<span class="sw-token-text"><strong class="ellipsis">Select a token to trade</strong><span class="sw-price" id="swPrice">—</span></span>') +
      '</div><div class="seg sw-sides" role="group" aria-label="Trade side"><button class="seg-btn is-active" data-sw-side="buy" aria-pressed="true">Buy</button><button class="seg-btn" data-sw-side="sell" aria-pressed="false">Sell</button></div></div>' +
      '<div class="sw-amount-row"><label class="sw-input"><input id="swAmount" type="text" inputmode="decimal" autocomplete="off" aria-label="Amount" placeholder="0.0" value="' + esc(amount) + '"><span>' + swNative(chain) + '</span></label>' +
      '<div class="sw-presets">' + ({ solana: ["0.1","0.5","1"], base: ["0.005","0.01","0.05"], bnb: ["0.02","0.05","0.1"] }[chain]).map((v) => '<button class="sw-preset" data-sw-preset="' + v + '">' + v + '</button>').join("") + '</div></div>' +
      '<div class="sw-meta"><span id="swBalance">Balance —</span><label class="sw-slip"><span>Slippage</span><span class="sw-slip-input"><input id="swSlippage" type="text" inputmode="decimal" aria-label="Slippage percentage" value="' + esc(SW.slippage) + '"><span>%</span></span></label></div>' +
      '<div class="sw-quote" id="swQuote" aria-live="polite">' + (loading ? swQuoteSkeleton : '<div class="sw-quote-empty">Select a token to get a quote</div>') + '</div>' +
      '<button class="btn sw-action btn-buy" id="swAction"' + (w ? ' disabled>Select a token' : '>Connect wallet') + '</button>' +
      '<div class="sw-result" id="swResult" hidden></div>';
  }

  function swBuild() {
    const p = swRoot(), t = SW.token;
    if (!t) { swPendingBuild(); return; }
    const buy = SW.side === "buy";
    const presets = buy
      ? ({ solana: ["0.1", "0.5", "1"], base: ["0.005", "0.01", "0.05"], bnb: ["0.02", "0.05", "0.1"] }[t.chain]).map((v) => '<button class="sw-preset" data-sw-preset="' + v + '">' + v + "</button>").join("")
      : [25, 50, 100].map((v) => '<button class="sw-preset" data-sw-pct="' + v + '">' + v + "%</button>").join("");
    const icon = (SW.market && SW.market.image) || t.icon;
    p.innerHTML =
      '<div class="sw-head"><div class="sw-token"><span class="t-icon"><span class="token-icon">' + (icon ? '<img src="' + esc(icon) + '" alt="" referrerpolicy="no-referrer">' : esc(tokenText(t).slice(0, 2))) + '</span><i class="cdot c-' + t.chain + '"></i></span>' +
      '<span class="sw-token-text"><strong class="ellipsis">' + esc(tokenLabel(t)) + '</strong><span class="sw-price" id="swPrice">' + (SW.market ? swMarketText() : '<span class="skel sw-skel-price"></span>') + "</span></span></div>" +
      '<div class="seg sw-sides" role="group" aria-label="Trade side"><button class="seg-btn' + (buy ? " is-active" : "") + '" data-sw-side="buy" aria-pressed="' + buy + '">Buy</button><button class="seg-btn' + (!buy ? " is-active" : "") + '" data-sw-side="sell" aria-pressed="' + !buy + '">Sell</button></div>' +
      '<button class="icon-btn sw-close" data-sw-close aria-label="Close trade panel"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>' +
      '<div class="sw-amount-row"><label class="sw-input"><input id="swAmount" type="text" inputmode="decimal" autocomplete="off" aria-label="Amount" placeholder="0.0" value="' + esc(SW.amount) + '"><span>' + esc(buy ? swNative(t.chain) : tokenText(t)) + "</span></label>" +
      '<div class="sw-presets">' + presets + "</div></div>" +
      '<div class="sw-meta"><span id="swBalance">' + swBalanceText() + '</span><label class="sw-slip"><span>Slippage</span><span class="sw-slip-input"><input id="swSlippage" type="text" inputmode="decimal" aria-label="Slippage percentage" value="' + esc(SW.slippage) + '"><span>%</span></span></label></div>' +
      '<div class="sw-quote" id="swQuote" aria-live="polite"></div>' +
      '<button class="btn sw-action ' + (buy ? "btn-buy" : "btn-sell") + '" id="swAction"></button>' +
      '<div class="sw-result" id="swResult" hidden></div>';
    swRender();
  }
  function swMarketText() {
    const m = SW.market || {};
    return priceText(m.price) + " · " + (m.isFdv ? "FDV " : "MC ") + usd(m.marketCap);
  }
  function swBalanceText() {
    if (!SW.token) return "";
    if (!swWallet()) return "Balance —";
    if (SW.balance == null) return "Balance …";
    const d = SW.side === "buy" ? swNativeDec(SW.token.chain) : SW.decimals;
    return "Balance " + (d == null ? "—" : swapNum(fromUnits(SW.balance, d))) + " " + esc(SW.side === "buy" ? swNative(SW.token.chain) : tokenText(SW.token));
  }
  function swInputAmount() {
    if (SW.decimals == null && SW.side === "sell") throw new Error("Token details are still loading");
    const d = SW.side === "buy" ? swNativeDec(SW.token.chain) : SW.decimals;
    const a = SW.rawOverride != null ? SW.rawOverride : toUnits(SW.amount, d);
    if (a <= 0n) throw new Error("Enter an amount");
    if (SW.token.chain !== "solana" && SW.side === "buy" && a <= 0n) throw new Error("Enter an amount");
    return a;
  }
  function swRender() {
    const p = swRoot(); if (!p || !SW.token || !$("swAction")) return;
    $("swBalance").innerHTML = swBalanceText();
    if (SW.market) {
      $("swPrice").textContent = swMarketText();
    }
    const t = SW.token, q = SW.quote, w = swWallet();
    const outSym = SW.side === "buy" ? tokenText(t) : swNative(t.chain);
    let html = "";
    if (SW.loading) html = swQuoteSkeleton;
    else if (SW.error) html = '<div class="sw-error"><span>' + esc(SW.error) + '</span><button class="sw-retry" data-sw-retry>Retry</button></div>';
    else if (q) {
      const out = fromUnits(BigInt(q.out), q.outDecimals);
      const fmt = (v) => {
        const n = Number(v);
        if (!isFinite(n)) return "—";
        if (n === 0) return "0";
        if (n >= 1) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (n >= .01) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
        return n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
      };
      const minimum = q.minOut != null ? BigInt(q.minOut) : BigInt(q.out) * BigInt(Math.max(0, 10000 - Number(q.bps || 0))) / 10000n;
      const minText = fmt(fromUnits(minimum, q.outDecimals)) + " " + outSym;
      const outText = fmt(out) + " " + outSym;
      const fee = typeof q.fee === "string" && /\d/.test(q.fee) && !/network fee/i.test(q.fee) ? q.fee : "";
      let route = "";
      if (q.via === "Jupiter") {
        const labels = [...new Set(((q.raw && q.raw.routePlan) || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean))].map((l) => String(l).replace(/\bamm\b/ig, "AMM"));
        route = "Jupiter" + (labels.length ? " · " + labels.join(" → ") : "");
      } else {
        route = q.via + (q.route ? " · " + (q.route.indexOf(" · ") >= 0 ? q.route.slice(q.route.indexOf(" · ") + 3) : q.route) : "");
      }
      const severity = q.impact == null ? "" : q.impact < 1 ? "sw-impact-low" : q.impact < 5 ? "sw-impact-mid" : "sw-impact-high";
      const row = (label, value, cls = "") => '<div class="sw-qline"><span class="sw-qk">' + label + '</span><span class="sw-qv ' + cls + '" title="' + esc(value) + '">' + esc(value) + "</span></div>";
      html = row(SW.review ? "You receive about" : "You receive", outText, "sw-qreceive") +
        row("Min received", minText) +
        row("Price impact", q.impact == null ? "—" : Number(q.impact).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%", severity) +
        (fee ? row("Fee", fee) : "") +
        row("Route", route);
    } else html = SW.decimals == null ? swQuoteSkeleton : '<div class="sw-quote-empty">Enter an amount to get a quote</div>';
    $("swQuote").innerHTML = html;
    const b = $("swAction");
    let label = SW.side === "buy" ? "Buy " + tokenLabel(t) : "Sell " + tokenLabel(t);
    let disabled = false;
    if (SW.busy) { label = SW.progress || "Processing…"; disabled = true; }
    else if (!w) label = "Connect wallet";
    else if (q && SW.balance != null && BigInt(q.amount) > SW.balance) { label = "Insufficient balance"; disabled = true; }
    else if (SW.review && q) label = "Confirm " + (SW.side === "buy" ? "buy" : "sell");
    else if (!q || SW.loading) disabled = true;
    b.textContent = label; b.disabled = disabled;
    p.querySelectorAll("input, [data-sw-side], [data-sw-preset], [data-sw-pct]").forEach((el) => { el.disabled = SW.busy; });
    const res = $("swResult");
    res.hidden = !SW.result;
    if (SW.result) res.innerHTML = '<span class="' + (SW.result.error ? "pnl-down" : "pnl-up") + '">' + esc(SW.result.text) + "</span>" + (SW.result.tx ? '<a target="_blank" rel="noopener" href="' + esc(txLink(SW.result.chain, SW.result.tx)) + '">View tx</a>' : "");
  }

  async function swLoadToken() {
    const t = SW.token, id = SW.tokenSeq;
    try {
      const marketP = swApi("market", { chain: t.chain, token: t.mint });
      if (t.chain === "solana") {
        const m = await marketP;
        if (id !== SW.tokenSeq) return;
        SW.market = m;
        if (m.decimals == null) throw new Error("Could not read this token's decimals");
        SW.decimals = m.decimals;
      } else {
        const r = await swRpc(t.chain, [evCall(t.mint, ABI_S.decimals)]);
        if (id !== SW.tokenSeq) return;
        if (!r[0].result || r[0].result === "0x") throw new Error("Could not read this token's decimals");
        SW.decimals = Number(BigInt(r[0].result));
        marketP.then((m) => { if (id === SW.tokenSeq) { SW.market = m; swRender(); } }).catch(() => {});
      }
      store.set("copylive.decimals:" + t.chain + ":" + t.mint, SW.decimals);
      if (!sameIcon()) swBuild(); else swRender();
      swLoadBalances();
      if (!(SW.quote && Date.now() - SW.quote.at < 12000)) swSchedule(0);
    } catch (e) {
      if (id !== SW.tokenSeq) return;
      SW.error = e.message || "Could not load token"; SW.loading = false;
      $("swPrice").textContent = "—";
      swRender();
    }
    function sameIcon() {
      const img = swQ(".sw-token .token-icon img");
      return !!img || !(SW.market && SW.market.image);
    }
  }
  async function swLoadBalances() {
    const t = SW.token; if (!t) return;
    const id = SW.tokenSeq, side = SW.side, bs = ++SW.balanceSeq, w = swWallet();
    SW.balance = null;
    if ($("swBalance")) $("swBalance").innerHTML = swBalanceText();
    if (!w || SW.decimals == null) { swRender(); return; }
    try {
      let call;
      if (t.chain === "solana") call = side === "buy"
        ? { method: "getBalance", params: [w.address, { commitment: "confirmed" }] }
        : { method: "getTokenAccountsByOwner", params: [w.address, { mint: t.mint }, { encoding: "jsonParsed", commitment: "confirmed" }] };
      else call = side === "buy" ? { method: "eth_getBalance", params: [w.address, "latest"] } : evCall(t.mint, ABI_S.balanceOf + abWord(w.address));
      const r = (await swRpc(t.chain, [call]))[0];
      if (r.error || r.result == null) throw new Error("Could not load balance");
      if (id !== SW.tokenSeq || side !== SW.side || bs !== SW.balanceSeq) return;
      if (t.chain === "solana") SW.balance = side === "buy" ? BigInt(r.result.value) : (r.result.value || []).reduce((a, x) => a + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n);
      else SW.balance = BigInt(r.result);
      swRender();
    } catch (e) {
      if (id === SW.tokenSeq && bs === SW.balanceSeq && $("swBalance")) $("swBalance").textContent = "Balance unavailable";
    }
  }

  function swSchedule(delay = 300) {
    clearTimeout(SW.timer);
    SW.seq++;
    if (SW.busy) return;
    SW.quote = null; SW.review = false; SW.error = "";
    if (!SW.token || SW.decimals == null) { swRender(); return; }
    try { swInputAmount(); } catch (e) {
      SW.loading = false;
      if (SW.amount) SW.error = e.message;
      swRender(); return;
    }
    const slip = Number(SW.slippage);
    if (!isFinite(slip) || slip < .01 || slip > 50) { SW.loading = false; SW.error = "Slippage must be between 0.01% and 50%"; swRender(); return; }
    SW.loading = true; swRender();
    const seq = SW.seq;
    SW.timer = setTimeout(async () => {
      try {
        const q = await swDisplayQuote(SW.token, SW.side, swInputAmount(), Math.round(slip * 100));
        if (seq !== SW.seq) return;
        SW.quote = q; SW.error = "";
      } catch (e) {
        if (seq !== SW.seq) return;
        SW.quote = null; SW.error = e.message || "Quote unavailable";
      }
      SW.loading = false; swRender();
    }, delay);
  }

  function swCandidates(t, side) {
    const d = DEX[t.chain], token = t.mint;
    const paths = [[d.wrapped, token]];
    if (token.toLowerCase() !== d.stable.toLowerCase()) paths.push([d.wrapped, d.stable, token]);
    const out = [];
    for (const p0 of paths) {
      const path = side === "buy" ? p0 : [...p0].reverse();
      const names = (a) => a.map((x) => x.toLowerCase() === d.wrapped.toLowerCase() ? swNative(t.chain) : x.toLowerCase() === d.stable.toLowerCase() ? d.stableName : tokenText(t)).join(" → ");
      out.push({ type: "v2", path, via: d.name, router: d.v2, fee: t.chain === "base" ? "0.30%" : "0.25%", route: d.name + " V2 · " + names(path) });
      for (const fee of d.fees) {
        const fees = path.slice(1).map((x, i) => {
          if (path.length === 2) return fee;
          const a = path[i].toLowerCase(), b = path[i + 1].toLowerCase();
          const bridge = (a === d.wrapped.toLowerCase() && b === d.stable.toLowerCase()) || (b === d.wrapped.toLowerCase() && a === d.stable.toLowerCase());
          return bridge ? d.bridgeFee : fee;
        });
        out.push({ type: "v3", path, fees, via: d.name, router: d.v3, fee: (fees.reduce((a, b) => a + b, 0) / 10000) + "%", route: d.name + " V3 · " + names(path) });
      }
    }
    if (t.chain === "base") for (const p0 of paths) for (const stable of [false, true]) {
      const path = side === "buy" ? p0 : [...p0].reverse();
      out.push({ type: "aero", path, stable, via: "Aerodrome", router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43", fee: "Pool fee", route: "Aerodrome · " + path.map((x) => x.toLowerCase() === d.wrapped.toLowerCase() ? "ETH" : x.toLowerCase() === d.stable.toLowerCase() ? "USDC" : tokenText(t)).join(" → ") });
    }
    return out;
  }
  function swRouteBytes(c) {
    return c.path.map((a, i) => a.slice(2).toLowerCase() + (i < c.path.length - 1 ? c.fees[i].toString(16).padStart(6, "0") : "")).join("");
  }
  function swAeroRoutes(c) {
    let s = abWord(c.path.length - 1);
    for (let i = 0; i < c.path.length - 1; i++) s += abWord(c.path[i]) + abWord(c.path[i + 1]) + abWord(!!c.stable) + abWord("0x420DD381b31aEf6683db6B902084cB0FFECe40Da");
    return s;
  }
  function swEvmQuoteCall(t, c, amount) {
    if (c.type === "v3") return evCall(DEX[t.chain].quoter, ABI_S.quoteV3 + abWord(64) + abWord(amount) + abBytes(swRouteBytes(c)));
    if (c.type === "v2") return evCall(c.router, ABI_S.quoteV2 + abWord(amount) + abWord(64) + abAddrs(c.path));
    return evCall(c.router, ABI_S.quoteAero + abWord(amount) + abWord(64) + swAeroRoutes(c));
  }
  function swEvmOutput(c, r) {
    if (!r || r.error || !r.result || r.result === "0x") return 0n;
    const w = abWords(r.result);
    if (c.type === "v3") return w[0] || 0n;
    const start = Number(w[0] || 0n) / 32;
    const len = Number(w[start] || 0n);
    return len > 0 ? (w[start + len] || 0n) : 0n;
  }
  function swSolFee(quote, t, side) {
    if (quote.platformFee && Number(quote.platformFee.feeBps) > 0) return (Number(quote.platformFee.feeBps) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
    const steps = (quote.routePlan || []).map((r) => r.swapInfo).filter(Boolean);
    const fees = new Map();
    for (const st of steps) {
      if (st.feeAmount == null || !st.feeMint || !/^\d+$/.test(String(st.feeAmount))) continue;
      const amount = BigInt(st.feeAmount);
      if (amount <= 0n) continue;
      fees.set(st.feeMint, (fees.get(st.feeMint) || 0n) + amount);
    }
    if (fees.size === 1) {
      const [mint, amount] = [...fees][0];
      let dec = null, sym = "";
      if (mint === C.solana.solMint) { dec = 9; sym = "SOL"; }
      else if (mint === C.solana.usdcMint) { dec = 6; sym = "USDC"; }
      else if (mint === t.mint && SW.token && SW.token.mint === t.mint && SW.decimals != null) { dec = SW.decimals; sym = tokenText(t); }
      if (dec != null) {
        const n = Number(fromUnits(amount, dec, 18));
        return "~" + n.toLocaleString("en-US", { maximumFractionDigits: 9, maximumSignificantDigits: 3 }) + " " + sym;
      }
    }
    return fees.size === 0 ? "~0.000005 SOL" : "";
  }
  function swFormatSolQuote(t, side, amount, bps, quote) {
    const tokenDecimals = SW.decimals;
    const outDecimals = side === "buy" ? tokenDecimals : swNativeDec(t.chain);
      const labels = [...new Set((quote.routePlan || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean))];
      const pf = quote.platformFee && quote.platformFee.feeBps;
      let fees = 0;
      for (const r of quote.routePlan || []) if (r.swapInfo && r.swapInfo.feeAmount != null) fees++;
      return { chain: t.chain, side, mint: t.mint, amount: amount.toString(), out: String(quote.outAmount), minOut: String(quote.otherAmountThreshold), outDecimals,
        impact: quote.priceImpactPct != null ? Math.abs(Number(quote.priceImpactPct)) * 100 : null,
        fee: swSolFee(quote, t, side), route: labels.join(" + ") || "Jupiter", via: "Jupiter", raw: quote, bps, at: Date.now() };
  }
  const swPreQuotes = new Map();
  const swQuoteSkeleton = '<div class="sw-quote-loading" role="status" aria-label="Loading quote"><span class="skel sw-skel-quote"></span></div>';
  function swQuoteKey(t, side, amount, bps) {
    return [t.chain, side, t.chain === "solana" ? t.mint : String(t.mint).toLowerCase(), amount.toString(), bps].join("|");
  }
  function swPrefetchQuote(t) {
    if (!t || !t.mint || t.mint === "native" || !C.chains[t.chain]) return;
    const st = getSettings();
    const side = SW.side === "sell" ? "sell" : "buy";
    let amount;
    try { amount = toUnits(SW.amount || String(st.buy[t.chain] || ""), side === "buy" ? swNativeDec(t.chain) : SW.decimals); }
    catch (e) { return; }
    if (amount <= 0n) return;
    const slip = Number(SW.slippage ?? st.slippage ?? 1);
    if (!isFinite(slip) || slip < .01 || slip > 50) return;
    const bps = Math.round(slip * 100);
    const key = swQuoteKey(t, side, amount, bps);
    const old = swPreQuotes.get(key);
    if (old && Date.now() - old.at < 12000) return;
    let promise;
    if (t.chain === "solana") {
      const inputMint = side === "buy" ? C.solana.solMint : t.mint;
      const outputMint = side === "buy" ? t.mint : C.solana.solMint;
      promise = swApi("quote", { chain: "solana", inputMint, outputMint, amount: amount.toString(), slippageBps: bps });
    } else {
      if (side !== "buy") return;
      promise = swGetQuote({ ...t }, side, amount, bps);
    }
    const entry = { at: Date.now(), promise };
    swPreQuotes.set(key, entry);
    promise.catch(() => { if (swPreQuotes.get(key) === entry) swPreQuotes.delete(key); });
    if (swPreQuotes.size > 30) swPreQuotes.delete(swPreQuotes.keys().next().value);
  }
  async function swDisplayQuote(t, side, amount, bps) {
    const key = swQuoteKey(t, side, amount, bps);
    const entry = swPreQuotes.get(key);
    if (!entry || Date.now() - entry.at >= 12000) {
      swPreQuotes.delete(key);
      return swGetQuote(t, side, amount, bps);
    }
    const q = await entry.promise;
    if (t.chain !== "solana") return { ...q, outDecimals: side === "buy" ? (SW.token && SW.token.chain === t.chain && SW.token.mint === t.mint ? SW.decimals : q.outDecimals) : swNativeDec(t.chain) };
    return swFormatSolQuote(t, side, amount, bps, q.quote);
  }

  async function swGetQuote(t, side, amount, bps) {
    const tokenDecimals = SW.decimals;
    const outDecimals = side === "buy" ? tokenDecimals : swNativeDec(t.chain);
    if (t.chain === "solana") {
      const inputMint = side === "buy" ? C.solana.solMint : t.mint;
      const outputMint = side === "buy" ? t.mint : C.solana.solMint;
      const { quote } = await swApi("quote", { chain: "solana", inputMint, outputMint, amount: amount.toString(), slippageBps: bps });
      return swFormatSolQuote(t, side, amount, bps, quote);
    }
    const candidates = swCandidates(t, side).filter((c) => t.mint.toLowerCase() !== DEX[t.chain].wrapped.toLowerCase());
    const primary = candidates.filter((c) => c.type !== "aero");
    async function run(list) {
      const res = await swRpc(t.chain, list.map((c) => swEvmQuoteCall(t, c, amount)));
      let best = null;
      list.forEach((c, i) => { const out = swEvmOutput(c, res[i]); if (out > 0n && (!best || out > best.out)) best = { c, out }; });
      return best;
    }
    let best = await run(primary);
    if (!best && candidates.some((c) => c.type === "aero")) best = await run(candidates.filter((c) => c.type === "aero"));
    if (!best) throw new Error("No liquidity found for this token on " + DEX[t.chain].name + (t.chain === "base" ? " or Aerodrome" : ""));
    let impact = null;
    const small = amount / 100n;
    if (small > 0n) {
      try {
        const r = (await swRpc(t.chain, [swEvmQuoteCall(t, best.c, small)]))[0];
        const so = swEvmOutput(best.c, r);
        if (so > 0n) {
          const ratio = Number(best.out * 1000000n / (so * 100n)) / 1000000;
          impact = Math.max(0, (1 - ratio) * 100);
        }
      } catch (e) {}
    }
    return { chain: t.chain, side, mint: t.mint, amount: amount.toString(), out: best.out.toString(), minOut: (best.out * BigInt(10000 - bps) / 10000n).toString(),
      outDecimals, impact, fee: best.c.fee, route: best.c.route, via: best.c.via, candidate: best.c, bps, at: Date.now() };
  }

  function swEncodeMulti(c, calls) {
    let heads = "", tails = "", offset = calls.length * 32;
    for (const call of calls) {
      const d = abBytes(call);
      heads += abWord(offset); tails += d; offset += d.length / 2;
    }
    const arr = abWord(calls.length) + heads + tails;
    const deadline = Math.floor(Date.now() / 1000) + 600;
    return c === "base" ? ABI_S.multiBase + abWord(deadline) + abWord(64) + arr : ABI_S.multiBnb + abWord(32) + arr;
  }
  function swEvmTx(q, user) {
    const c = q.candidate, buy = q.side === "buy", amount = BigInt(q.amount), min = BigInt(q.minOut);
    const deadline = Math.floor(Date.now() / 1000) + 600;
    let data;
    if (c.type === "v2" || c.type === "aero") {
      const routes = c.type === "v2" ? abAddrs(c.path) : swAeroRoutes(c);
      if (buy) data = (c.type === "v2" ? ABI_S.v2Buy : ABI_S.aeroBuy) + abWord(min) + abWord(128) + abWord(user) + abWord(deadline) + routes;
      else data = (c.type === "v2" ? ABI_S.v2Sell : ABI_S.aeroSell) + abWord(amount) + abWord(min) + abWord(160) + abWord(user) + abWord(deadline) + routes;
    } else {
      const recipient = buy ? user : c.router;
      let tuple;
      if (q.chain === "base") tuple = abWord(128) + abWord(recipient) + abWord(amount) + abWord(min) + abBytes(swRouteBytes(c));
      else tuple = abWord(160) + abWord(recipient) + abWord(deadline) + abWord(amount) + abWord(min) + abBytes(swRouteBytes(c));
      const swap = (q.chain === "base" ? ABI_S.baseV3 : ABI_S.bnbV3) + abWord(32) + tuple;
      const calls = [swap];
      if (!buy) calls.push(ABI_S.unwrap + abWord(min) + abWord(user));
      data = swEncodeMulti(q.chain, calls);
    }
    return { from: user, to: c.router, data, value: buy ? "0x" + amount.toString(16) : "0x0" };
  }

  let solWeb3Loading = null;
  function swSolWeb3() {
    if (window.solanaWeb3) return Promise.resolve(window.solanaWeb3);
    if (!solWeb3Loading) solWeb3Loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/@solana/web3.js@1.95.3/lib/index.iife.min.js";
      s.onload = () => window.solanaWeb3 ? resolve(window.solanaWeb3) : reject(new Error("Could not load transaction signer"));
      s.onerror = () => { s.remove(); solWeb3Loading = null; reject(new Error("Could not load transaction signer")); };
      document.head.appendChild(s);
    });
    return solWeb3Loading;
  }
  function from64(s) { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
  function to64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); }

  async function swEvmReceipt(chain, hash) {
    for (let i = 0; i < 60; i++) {
      await sleep(i === 0 ? 1200 : 2000);
      let r;
      try { r = (await swRpc(chain, [{ method: "eth_getTransactionReceipt", params: [hash] }]))[0].result; } catch (e) { continue; }
      if (r) {
        if (r.status !== "0x1") { const e = new Error("Transaction reverted on chain"); e.tx = hash; throw e; }
        return r;
      }
    }
    const e = new Error("Transaction is still pending. Check the transaction link before trying again."); e.tx = hash; e.pending = true; throw e;
  }
  async function swCheckEvm(w, chain) {
    if (!await ensureEvmChain(chain)) throw new Error("Switch to " + chainLabel(chain) + " to continue");
    const accounts = await w.provider.request({ method: "eth_accounts" });
    if (!accounts || !accounts[0] || accounts[0].toLowerCase() !== w.address.toLowerCase()) throw new Error("Connected wallet changed. Reconnect your wallet.");
  }

  async function swAction() {
    if (SW.busy || !SW.token) return;
    const w = swWallet();
    if (!w) {
      if (window.innerWidth <= 900) $("evmModal").hidden = true;
      openWalletModal(swKind());
      return;
    }
    if (!SW.quote || SW.loading) return;
    if (!SW.review) { SW.review = true; SW.result = null; swRender(); return; }

    const t = { ...SW.token }, side = SW.side, previous = SW.quote;
    SW.busy = true; SW.result = null; SW.progress = "Refreshing quote…"; swRender();
    const nt = toast("Preparing swap", "pending", { sticky: true });
    const progress = (msg, tx) => { SW.progress = msg; swRender(); nt.update(msg, "pending", { sticky: true, ...(tx ? { link: txLink(t.chain, tx) } : {}) }); };
    let hash = null;
    try {
      if (t.chain !== "solana") await swCheckEvm(w, t.chain);
      const q = await swGetQuote(t, side, BigInt(previous.amount), previous.bps);
      if (BigInt(q.out) < BigInt(previous.minOut)) {
        SW.quote = q; SW.review = true; SW.busy = false;
        nt.update("The price changed. Review the new quote.", "info");
        swRender(); return;
      }
      SW.quote = q;
      if (t.chain === "solana") {
        const provider = w.provider;
        if (!provider.publicKey || provider.publicKey.toString() !== w.address) throw new Error("Connected wallet changed. Reconnect your wallet.");
        const [built, web3] = await Promise.all([swApi("build", { chain: "solana", quote: q.raw, user: w.address }), swSolWeb3()]);
        const tx = web3.VersionedTransaction.deserialize(from64(built.transaction));
        progress("Confirm swap in " + w.name);
        if (typeof provider.signTransaction !== "function") throw new Error(w.name + " does not support transaction signing");
        const signedResult = await provider.signTransaction(tx);
        const signed = signedResult && signedResult.serialize ? signedResult : tx;
        progress("Sending swap…");
        const sent = (await swRpc("solana", [{ method: "sendTransaction", params: [to64(signed.serialize()), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }] }]))[0];
        if (sent.error || !sent.result) throw new Error("Solana rejected the transaction. No successful swap was recorded.");
        hash = sent.result;
        progress("Waiting for confirmation…", hash);
        let done = false;
        for (let i = 0; i < 45; i++) {
          await sleep(2000);
          let r;
          try { r = (await swRpc("solana", [{ method: "getSignatureStatuses", params: [[hash], { searchTransactionHistory: true }] }]))[0].result; } catch (e) { continue; }
          const st = r && r.value && r.value[0];
          if (st && st.err) throw new Error("Transaction failed on Solana");
          if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) { done = true; break; }
        }
        if (!done) { const e = new Error("Transaction is still pending. Check the transaction link before trying again."); e.pending = true; throw e; }
      } else {
        if (side === "sell") {
          const router = q.candidate.router;
          const allowanceCall = evCall(t.mint, ABI_S.allowance + abWord(w.address) + abWord(router));
          const a = (await swRpc(t.chain, [allowanceCall]))[0];
          if (a.error || !a.result) throw new Error("Could not check token approval");
          const allowance = BigInt(a.result);
          if (allowance < BigInt(q.amount)) {
            if (allowance > 0n) {
              progress("Reset token approval in " + w.name);
              const reset = await w.provider.request({ method: "eth_sendTransaction", params: [{ from: w.address, to: t.mint, data: ABI_S.approve + abWord(router) + abWord(0), value: "0x0" }] });
              progress("Waiting for approval reset…", reset);
              await swEvmReceipt(t.chain, reset);
            }
            await swCheckEvm(w, t.chain);
            progress("Approve " + tokenText(t) + " in " + w.name);
            const approval = await w.provider.request({ method: "eth_sendTransaction", params: [{ from: w.address, to: t.mint, data: ABI_S.approve + abWord(router) + abWord(BigInt(q.amount)), value: "0x0" }] });
            progress("Waiting for approval…", approval);
            await swEvmReceipt(t.chain, approval);
            nt.update("Token approved", "pending", { sticky: true });
          }
        }
        await swCheckEvm(w, t.chain);
        let finalQ = q;
        if (Date.now() - q.at > 20000) {
          finalQ = await swGetQuote(t, side, BigInt(q.amount), q.bps);
          if (BigInt(finalQ.out) < BigInt(previous.minOut)) {
            SW.quote = finalQ; SW.busy = false; SW.review = true;
            nt.update("The price changed. Review the new quote.", "info"); swRender(); return;
          }
          if (side === "sell" && finalQ.candidate.router.toLowerCase() !== q.candidate.router.toLowerCase()) {
            const a = (await swRpc(t.chain, [evCall(t.mint, ABI_S.allowance + abWord(w.address) + abWord(finalQ.candidate.router))]))[0];
            if (a.error || !a.result || BigInt(a.result) < BigInt(finalQ.amount)) {
              SW.quote = finalQ; SW.busy = false; SW.review = true;
              nt.update("The route changed. Confirm the new quote to approve it.", "info"); swRender(); return;
            }
          }
        }
        const tx = swEvmTx(finalQ, w.address);
        const sim = (await swRpc(t.chain, [{ method: "eth_call", params: [tx, "latest"] }]))[0];
        if (sim.error) throw new Error("Swap simulation failed. Refresh the quote or check your balance.");
        progress("Confirm swap in " + w.name);
        await swCheckEvm(w, t.chain);
        hash = await w.provider.request({ method: "eth_sendTransaction", params: [tx] });
        progress("Waiting for confirmation…", hash);
        await swEvmReceipt(t.chain, hash);
      }
      recordCopyTrade({ time: Math.floor(Date.now() / 1000), chain: t.chain, side, mint: t.mint, symbol: tokenText(t), tx: hash, wallet: w.address });
      SW.result = { text: side === "buy" ? "Buy confirmed" : "Sell confirmed", tx: hash, chain: t.chain };
      nt.update(SW.result.text, "success", { link: txLink(t.chain, hash) });
      SW.review = false; SW.quote = null;
      if (side === "sell") { SW.amount = ""; SW.rawOverride = null; }
    } catch (e) {
      hash = e.tx || hash;
      const msg = e && (e.code === 4001 || e.code === "ACTION_REJECTED") ? "Request rejected in wallet" : (e && e.message) || "Swap failed";
      SW.result = { text: msg, error: true, tx: hash, chain: t.chain };
      nt.update(msg, e && e.pending ? "info" : "error", hash ? { link: txLink(t.chain, hash) } : {});
      SW.review = false;
    } finally {
      if (SW.busy) {
        SW.busy = false; SW.progress = "";
        if (SW.result && !SW.result.error) { swBuild(); swLoadBalances(); }
        else { swRender(); swLoadBalances(); }
      }
    }
  }

  function swInit() {
    const p = swRoot();
    p.addEventListener("input", (e) => {
      if (SW.busy) return;
      if (e.target.id === "swAmount") { SW.amount = e.target.value.trim(); if (!SW.token) SW.draftAmount = SW.amount; SW.rawOverride = null; SW.result = null; swSchedule(); }
      if (e.target.id === "swSlippage") { SW.slippage = e.target.value.trim(); if (!SW.token) SW.draftSlippage = SW.slippage; swSchedule(); }
    });
    p.addEventListener("click", (e) => {
      if (e.target.closest("[data-sw-close]")) {
        if (window.innerWidth <= 900) $("evmModal").hidden = true;
        $("tradeDock").classList.remove("profile-dock");
        return;
      }
      if (SW.busy) return;
      const side = e.target.closest("[data-sw-side]");
      if (side) { swOpen(SW.token, side.dataset.swSide, false); return; }
      const preset = e.target.closest("[data-sw-preset]");
      if (preset) { SW.amount = preset.dataset.swPreset; if (!SW.token) SW.draftAmount = SW.amount; SW.rawOverride = null; $("swAmount").value = SW.amount; SW.result = null; swSchedule(0); return; }
      const pct = e.target.closest("[data-sw-pct]");
      if (pct) {
        if (SW.balance == null) { if (!swWallet()) { if (window.innerWidth <= 900) $("evmModal").hidden = true; openWalletModal(swKind()); } else toast("Balance is not available yet", "info"); return; }
        SW.rawOverride = SW.balance * BigInt(pct.dataset.swPct) / 100n;
        SW.amount = fromUnits(SW.rawOverride, SW.decimals, SW.decimals);
        $("swAmount").value = SW.amount; SW.result = null; swSchedule(0); return;
      }
      if (e.target.closest("[data-sw-retry]")) { if (SW.decimals == null) { SW.error = ""; swRender(); swLoadToken(); } else swSchedule(0); return; }
      if (e.target.closest("#swAction")) {
        if (!SW.token) { const c = swPendingChain(); openWalletModal(c === "solana" ? "solana" : "evm"); return; }
        swAction();
      }
    });
    document.addEventListener("copylive:wallet", () => {
      if (!SW.token) return;
      if (!SW.busy) swSchedule(0);
      swLoadBalances();
    });
    window.addEventListener("resize", swPlace);
    window.addEventListener("hashchange", () => { if (!location.hash || location.hash === "#") $("tradeDock").classList.remove("profile-dock"); });
    setInterval(() => {
      if (!SW.token || SW.busy || SW.loading || SW.review || document.hidden || !SW.quote) return;
      if (window.innerWidth <= 900 && $("evmModal").hidden) return;
      if (Date.now() - SW.quote.at < 15000) return;
      const seq = SW.seq, t = SW.token, side = SW.side;
      let amount; try { amount = swInputAmount(); } catch (e) { return; }
      swGetQuote(t, side, amount, Math.round(Number(SW.slippage) * 100)).then((q) => {
        if (seq === SW.seq && !SW.busy && !SW.review) { SW.quote = q; swRender(); }
      }).catch(() => {});
    }, 5000);
    swBuild(); swPlace();
  }

  // ---------- events ----------
  $("playlist").addEventListener("click", (e) => {
    const period = e.target.closest("[data-period]");
    if (period) { state[period.dataset.period] = period.dataset.value; renderSidebar(); $("playlist").scrollTop = 0; return; }
    const st = e.target.closest("[data-follow]");
    if (st) { e.stopPropagation(); toggleFollow(st.dataset.follow); return; }
    const tb = e.target.closest("[data-trend-buy]");
    const ti = e.target.closest("[data-trend]");
    if (tb || ti) { const t = ($("playlist")._trend || [])[+(tb || ti).dataset[tb ? "trendBuy" : "trend"]]; if (t) tradeAction({ chain: t.chain, mint: t.mint, symbol: t.symbol, icon: t.icon, side: "buy", time: t.lastBuy }, "buy"); return; }
    const b = e.target.closest(".s-item"); if (b) selectStreamer(b.dataset.id);
  });
  $("playlist").addEventListener("keydown", (e) => { const st = e.target.closest("[data-follow]"); if (st && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggleFollow(st.dataset.follow); } });
  document.querySelector(".side-tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".side-tab"); if (!b) return;
    state.side = b.dataset.side; renderSidebar();
    if (state.side !== "streamers" && !state.overview) loadOverview();
  });
  $("followFilter").onclick = () => { state.followOnly = !state.followOnly; renderSidebar(); };
  $("searchInput").addEventListener("input", (e) => { state.q = e.target.value.trim().toLowerCase(); renderPlaylist(); });
  document.querySelector(".chain-tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".chain-tab"); if (!b) return;
    state.chain = b.dataset.chain;
    document.querySelectorAll(".chain-tab").forEach((x) => { x.classList.toggle("is-active", x === b); x.setAttribute("aria-selected", x === b); });
    renderPlaylist();
    const s = state.streamers.find((x) => x.id === state.selected);
    if (s && state.chain !== "all" && feedChainsFor(s).includes(state.chain) && state.feedChain !== state.chain) {
      state.feedChain = state.chain; state.current = null; state.seen = new Set(); renderFeedChains(s); loadTrades();
    }
  });
  $("feedChains").addEventListener("click", (e) => {
    const b = e.target.closest(".f-tab"); if (!b) return;
    state.feedChain = b.dataset.chain; state.current = null; state.seen = new Set();
    const s = state.streamers.find((x) => x.id === state.selected);
    renderFeedChains(s); renderTokenBar(); loadTrades();
  });
  $("feedList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) { tradeAction(state.trades[+b.dataset.i], b.dataset.act); return; }
    const row = e.target.closest(".trade");
    if (row && !e.target.closest("a")) { const t = state.trades[+row.dataset.i]; if (!t) return; state.tokenPicked = true; state.current = t; if (!SW.busy) { SW.explicitSelection = false; SW.room = state.selected; } renderTokenBar(); if (window.innerWidth > 900) swOpen(t, "buy", true); else { SW.explicitSelection = true; SW.room = state.selected; } }
  });
  const tiTip = document.createElement("div");
  tiTip.className = "ti-tooltip"; tiTip.setAttribute("role", "tooltip"); tiTip.hidden = true;
  document.body.appendChild(tiTip);
  function tiShowTip(e) {
    const el = e.target.closest && e.target.closest("[data-ti-tip]");
    if (!el) { tiTip.hidden = true; return; }
    tiTip.textContent = el.dataset.tiTip; tiTip.hidden = false;
    tiTip.classList.toggle("ti-tooltip-wrap", el.id === "stageStreamTitle");
    const r = el.getBoundingClientRect(), w = tiTip.offsetWidth, h = tiTip.offsetHeight;
    tiTip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
    tiTip.style.top = (r.top - h - 8 >= 8 ? r.top - h - 8 : r.bottom + 8) + "px";
  }
  document.addEventListener("mouseover", tiShowTip);
  document.addEventListener("focusin", tiShowTip);
  document.addEventListener("focusout", () => { tiTip.hidden = true; });
  document.addEventListener("scroll", () => { tiTip.hidden = true; }, true);

  $("copyMint").onclick = () => { if (state.current) { navigator.clipboard?.writeText(state.current.mint); toast("Token address copied", "success"); } };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-copy-wallet]");
    if (!b) return;
    if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.copyWallet).then(() => toast("Address copied", "success"), () => toast("Could not copy address", "error"));
    else toast("Could not copy address", "error");
  });
  $("connectBtn").onclick = () => openWalletModal();
  $("walletChip").onclick = openProfile;
  document.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => el.parentElement.hidden = true));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll(".modal,.sheet").forEach((m) => (m.hidden = true)); });
  document.querySelectorAll(".m-tab").forEach((b) => b.addEventListener("click", () => showPanel(b.dataset.panel)));

  // skeleton
  $("playlistSkel") && ($("playlist").innerHTML = Array.from({ length: 9 }, () => '<div class="skel-row"><div class="skel a"></div><div><div class="skel b"></div><div class="skel c"></div></div></div>').join(""));
  swInit();
  showPanel("stage");
  const initialStreamer = new URLSearchParams(location.search).get("s");
  const cachedStreamers = ldCacheGet(C.api + "?action=streamers");
  let initialPick = initialStreamer;
  if (cachedStreamers && Array.isArray(cachedStreamers.streamers)) {
    const ordered = sorted(cachedStreamers.streamers);
    const found = cachedStreamers.streamers.find((x) => x.id === initialStreamer) || ordered.find((x) => x.live) || ordered[0];
    initialPick = found ? found.id : initialStreamer;
  }
  swPreload(initialPick || store.get("copylive.lastStreamer", null), !!initialStreamer);
  loadStreamers();
  setInterval(loadStreamers, C.refresh.liveMs);
  setInterval(() => { loadTrades(true); }, C.refresh.tradesMs);
  setInterval(() => {
    document.querySelectorAll("#feedList .trade").forEach((row) => {
      const t = state.trades[+row.dataset.i]; const sub = row.querySelector(".t-sub");
      if (!t || !sub) return;
      for (const n of sub.childNodes) if (n.nodeType === 3 && /ago/.test(n.textContent)) n.textContent = n.textContent.replace(/\d+[smhd] ago/, ago(t.time));
    });
    if (state.current) renderTokenBar();
  }, 15000);

  // ---------- submit a streamer modal ----------
  let subPlatform = "twitch";
  function makeWalletRow(chain, addr) {
    const row = document.createElement("div");
    row.className = "submit-wallet-row";
    row.innerHTML =
      '<div class="submit-chain-seg" role="radiogroup" aria-label="Chain">' +
        ["solana", "base", "bnb"].map((c) => '<button type="button" class="seg-btn' + (c === chain ? " is-active" : "") + '" data-wchain="' + c + '" aria-pressed="' + (c === chain) + '">' + (c === "solana" ? "SOL" : c === "base" ? "BASE" : "BNB") + "</button>").join("") +
      '</div>' +
      '<input class="submit-input" type="text" data-waddr placeholder="Wallet address" value="' + esc(addr || "") + '" maxlength="80">' +
      '<button type="button" class="icon-btn" data-wdel aria-label="Remove wallet" title="Remove"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>';
    row.addEventListener("click", (e) => {
      const cb = e.target.closest("[data-wchain]");
      if (cb) {
        row.querySelectorAll("[data-wchain]").forEach((x) => { x.classList.toggle("is-active", x === cb); x.setAttribute("aria-pressed", x === cb); });
        return;
      }
      if (e.target.closest("[data-wdel]")) {
        const list = $("subWallets");
        if (list.children.length > 1) row.remove();
        else row.querySelector("[data-waddr]").value = "";
      }
    });
    return row;
  }
  function openSubmitModal() {
    const m = $("submitModal");
    if (!m) return;
    const status = $("subStatus");
    if (status) { status.hidden = true; status.className = "submit-status"; status.textContent = ""; }
    const wBox = $("subWallets");
    if (wBox && !wBox.children.length) wBox.appendChild(makeWalletRow("solana", ""));
    m.hidden = false;
    setTimeout(() => { $("subName")?.focus(); }, 30);
  }
  if ($("openSubmitBtn")) $("openSubmitBtn").onclick = openSubmitModal;
  if ($("subCancelBtn")) $("subCancelBtn").onclick = () => { $("submitModal").hidden = true; };
  if ($("subPlatformSeg")) {
    $("subPlatformSeg").addEventListener("click", (e) => {
      const b = e.target.closest("[data-plat]");
      if (!b) return;
      subPlatform = b.dataset.plat;
      $("subPlatformSeg").querySelectorAll("[data-plat]").forEach((x) => { x.classList.toggle("is-active", x === b); x.setAttribute("aria-pressed", x === b); });
      const ch = $("subChannel");
      if (ch) {
        const ph = { twitch: "https://twitch.tv/username", kick: "https://kick.com/username", spark: "https://tryspark.live/...", youtube: "https://youtube.com/@handle" };
        ch.placeholder = ph[subPlatform] || "https://...";
      }
    });
  }
  if ($("subAddWallet")) {
    $("subAddWallet").onclick = () => {
      const wBox = $("subWallets");
      if (wBox && wBox.children.length < 6) wBox.appendChild(makeWalletRow("solana", ""));
    };
  }
  if ($("submitStreamerForm")) {
    $("submitStreamerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = $("subStatus");
      const btn = $("subSubmitBtn");
      const setSt = (msg, ok) => {
        status.hidden = false;
        status.className = "submit-status " + (ok ? "is-ok" : "is-err");
        status.textContent = msg;
      };
      const wallets = [...$("subWallets").querySelectorAll(".submit-wallet-row")].map((row) => {
        const active = row.querySelector("[data-wchain].is-active");
        const addr = (row.querySelector("[data-waddr]")?.value || "").trim();
        return { chain: active ? active.dataset.wchain : "solana", address: addr };
      }).filter((w) => w.address);
      const payload = {
        name: ($("subName")?.value || "").trim(),
        platform: subPlatform,
        channel_url: ($("subChannel")?.value || "").trim(),
        x_handle: ($("subX")?.value || "").trim(),
        wallets,
        evidence_url: ($("subEvidence")?.value || "").trim(),
        website: ($("submitStreamerForm").querySelector('input[name="website"]')?.value || "").trim(),
      };
      if (payload.name.length < 2) { setSt("Please enter the streamer display name.", false); return; }
      if (!/^https?:\/\//i.test(payload.channel_url)) { setSt("Please enter a valid channel URL starting with https://.", false); return; }
      if (!payload.wallets.length) { setSt("Please add at least one public wallet address.", false); return; }
      btn.disabled = true;
      btn.textContent = "Submitting…";
      try {
        const r = await fetch((C.d1Api || "") + "/submissions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || "Could not submit right now.");
        setSt("Submission received. Our team will verify the wallet and add the streamer to the registry.", true);
        $("submitStreamerForm").reset();
        $("subWallets").innerHTML = "";
        $("subWallets").appendChild(makeWalletRow("solana", ""));
        toast("Streamer submitted for review", "success");
      } catch (err) {
        setSt(err.message || "Could not submit right now.", false);
      } finally {
        btn.disabled = false;
        btn.textContent = "Submit for review";
      }
    });
  }

  window.COPYLIVE = { openSubmitModal, walletIcon, ldRows, ldLabel, ldFail, ldSet, ldGet, ldCacheGet, ldSync, retryOverview, fullWalletHtml, usd, pnlClass, winText, tokenLabel, tokenText, state, openSolSwap, getSettings, DEFAULT_SETTINGS, recordCopyTrade, txLink, openWalletModal, disconnectWallet, ensureEvmChain, connectWallet, toast, store, esc, short, ago, fmtNum, fmtUsd, avatarHtml, chainBadges, displayChains, chainLabel, platformName, selectStreamer, tradeAction, isFollowed, toggleFollow, starHtml, renderSidebar, loadOverview, showPanel, openEvmSwap };
  // ---------- desktop theater mode ----------
  (() => {
    const key = "copylive.theater";
    const desktop = window.matchMedia("(min-width:901px)");
    const layout = $("mainLayout"), player = $("player");
    const sidebar = layout.querySelector(".playlist");
    let enabled = !!store.get(key, false);

    const rail = document.createElement("aside");
    rail.className = "theater-rail panel";
    rail.setAttribute("aria-label", "Collapsed streamer sidebar");
    rail.innerHTML = '<button type="button" class="icon-btn theater-restore" aria-label="Show streamers" data-ti-tip="Show streamers (T)" aria-keyshortcuts="T"><svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M7.5 3v14m3-9 2 2-2 2"/></svg></button><span class="theater-rail-label">Streamers</span>';
    layout.insertBefore(rail, sidebar.nextSibling);

    const icon = '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="4" width="16.4" height="12" rx="2"/><path d="M7 8 5 10l2 2m6-4 2 2-2 2"/></svg>';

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
      if (!desktop.matches || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (String(e.key).toLowerCase() !== "t") return;
      const t = e.target;
      if (t && (t.isContentEditable || (t.closest && t.closest('input,textarea,select,[contenteditable="true"]')))) return;
      if (layout.hidden || !layout.getClientRects().length) return;
      if ([...document.querySelectorAll(".modal")].some((m) => !m.hidden && getComputedStyle(m).display !== "none")) return;
      e.preventDefault();
      set(!enabled);
    });
    window.addEventListener("storage", (e) => {
      if (e.key === key) {
        try { set(JSON.parse(e.newValue || "false"), false); } catch (_) {}
      }
    });
    desktop.addEventListener("change", sync);
    new MutationObserver((records) => {
      if (records.some((r) => r.addedNodes.length)) install();
    }).observe(player, { childList: true, subtree: true });
    install();
    sync();
  })();

  setTimeout(() => loadOverview(), 0);
  setInterval(() => { if (state.overview) loadOverview(); }, 180000);
})();
