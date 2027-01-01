/**
 * Streamer profile view (PnL SVG chart, broadcast history, trade history)
 * and viewer profile view (wallets, balances, settings, copy-trade history).
 */
export function initProfile() {
  (() => {
    const A = window.COPYLIVE;
    if (!A) return;
    const { state, esc, short, ago, fmtNum } = A;
    const page = document.getElementById("pageView");
    const layout = document.getElementById("mainLayout");
    const C = window.COPYLIVE_CONFIG;

    const ICON = {
      spark:
        '<svg class="spark-icon" aria-hidden="true" focusable="false" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg"> <g transform="matrix(-1 0 0 1 40 0)"> <path d="M31.6977 12.267C33.6339 14.1139 34.4694 16.4988 34.7825 18.9882C36.7705 34.6443 16.0925 40.259 10.0717 26.9622C7.56629 21.4118 10.1474 16.1323 14.1929 12.2429C16.9966 9.55278 19.736 7.39874 20.941 3.16684C26.286 6.63906 27.1492 13.5835 27.1492 17.0557C27.1492 17.0557 30.804 13.5292 31.6977 12.267Z" fill="#FF3860"/> <path d="M28.6977 13.267C30.6339 15.1139 31.4694 17.4988 31.7825 19.9882C33.7705 35.6443 13.0925 41.259 7.07174 27.9622C4.56629 22.4118 7.14744 17.1323 11.1929 13.2429C13.9966 10.5528 16.736 8.39874 17.941 4.16684C23.286 7.63906 24.1492 14.5835 24.1492 18.0557C24.1492 18.0557 27.804 14.5292 28.6977 13.267Z" fill="#FFE53A"/> <path d="M19.8909 5.77246C23.5037 9.47754 24.1497 15.0588 24.1497 18.0557C24.1712 18.0348 25.7349 16.52 27.0618 15.127C27.1223 15.8413 27.1497 16.4938 27.1497 17.0557C27.1696 17.0364 28.4986 15.7502 29.7454 14.459C30.95 16.0903 31.533 18.0054 31.7825 19.9883C32.6641 26.932 29.0861 31.8977 24.3069 34.1172C18.9002 35.2585 12.8853 33.1761 10.0715 26.9619C7.56638 21.4118 10.1474 16.1325 14.1926 12.2432C16.3557 10.1677 18.4794 8.41021 19.8909 5.77246Z" fill="white"/> <path d="M14.2309 20.0768C14.0698 19.6415 13.4541 19.6415 13.293 20.0768L12.4913 22.2434C12.4407 22.3803 12.3327 22.4882 12.1959 22.5389L10.0292 23.3406C9.59391 23.5017 9.59391 24.1174 10.0292 24.2785L12.1959 25.0802C12.3327 25.1308 12.4407 25.2387 12.4913 25.3756L13.293 27.5423C13.4541 27.9776 14.0698 27.9776 14.2309 27.5423L15.0326 25.3756C15.0833 25.2387 15.1912 25.1308 15.328 25.0802L17.4947 24.2785C17.93 24.1174 17.93 23.5017 17.4947 23.3406L15.328 22.5389C15.1912 22.4882 15.0833 22.3803 15.0326 22.2434L14.2309 20.0768Z" fill="#141414"/> <path d="M24.1219 27.1327C24.4394 27.4826 24.9894 27.4826 25.3068 27.1327L28.264 23.8733C28.7304 23.3592 28.3656 22.5357 27.6715 22.5357L21.7572 22.5357C21.0631 22.5357 20.6983 23.3592 21.1647 23.8733L24.1219 27.1327Z" fill="#141414"/> </g> </svg>',
      x: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.4 6.9 14.6 1h-1.3L8.8 6.1 5.3 1H1.2l5.4 7.7L1.2 15h1.3l4.7-5.4 3.7 5.4h4.1L9.4 6.9zm-1.7 1.9-.5-.8L3 2h1.9l3.5 4.9.5.8 4.5 6.4h-1.9L7.7 8.8z" fill="currentColor"/></svg>',
      twitch:
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5h11.5v8L11 13H8.5L6.8 14.7H5V13H2.2V3.6L3 1.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M7 5v3.5M10.3 5v3.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
      kick: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h4v3h1.5V3.5H9V2h5v4.5h-1.5v3H14V14H9v-1.5H7.5V11H6v3H2V2z" fill="currentColor"/></svg>',
      youtube:
        '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.2" y="3.2" width="13.6" height="9.6" rx="2.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6.6 5.9v4.2l3.6-2.1-3.6-2.1z" fill="currentColor"/></svg>',
      copy: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
      ext: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 3.5H3.5v9h9v-3M9.5 3.5h3v3M12.5 3.5 7.5 8.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      back: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    };
    const star =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
    const fmtFollowers = (n) => (n == null || n === "" ? "—" : Number(n).toLocaleString("en-US"));
    const dash = (v) => (v == null ? "—" : v);

    function copyText(text, label) {
      const done = () => A.toast(label || "Copied", "success");
      if (navigator.clipboard?.writeText)
        navigator.clipboard.writeText(text).then(done, () => A.toast("Could not copy", "error"));
      else A.toast("Could not copy", "error");
    }

    function route() {
      const h = location.hash || "";
      if (h.startsWith("#/profile")) return { page: "profile" };
      const m = h.match(/^#\/s\/([a-z0-9-]+)/i);
      if (m) return { page: "streamer", id: m[1].toLowerCase() };
      return { page: null };
    }
    function show(open) {
      page.hidden = !open;
      layout.hidden = open;
      document.body.classList.toggle("page-open", open);
      document.querySelector(".mobile-tabs").classList.toggle("page-open", open);
      if (open) window.scrollTo(0, 0);
    }

    function profileSkeleton(viewer) {
      return (
        '<div class="page-inner ld-profile-page" aria-busy="true">' +
        '<a class="back-link" href="#">' +
        ICON.back +
        "Back to streams</a>" +
        '<div class="sp-hero panel"><span class="skel ld-profile-avatar"></span><div class="ld-lines"><span class="skel ld-profile-title"></span><span class="skel ld-line"></span></div>' +
        '<div class="ld-profile-header">' +
        A.ldLabel(viewer ? "Loading profile…" : "Loading streamer profile…") +
        "</div></div>" +
        '<div class="sp-grid"><div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">' +
        (viewer ? "Wallets and balances" : "Stats") +
        "</h2>" +
        A.ldLabel(viewer ? "Loading balances…" : "Loading stats…") +
        "</div>" +
        (viewer ? A.ldRows("balances", 3) : ldStats()) +
        "</div>" +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">' +
        (viewer ? "Settings" : "Wallets") +
        "</h2></div>" +
        A.ldRows("wallets", 3) +
        "</div></div>" +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">' +
        (viewer ? "Following" : "Recent trades") +
        "</h2></div>" +
        A.ldRows(viewer ? "streamers" : "trades", 4) +
        "</div></div>"
      );
    }
    function ldStats() {
      return (
        '<div class="stat-grid ld-stats">' +
        [
          "7d realized PnL",
          "Trades 7d",
          "Win rate 7d",
          "Total volume 7d",
          "Last trade",
          "Best trade 7d",
          "Top tokens 7d",
          "X followers",
          "Stream followers",
        ]
          .map(
            (l) => '<div class="stat"><span class="stat-label">' + l + '</span><span class="skel ld-stat"></span></div>'
          )
          .join("") +
        "</div>"
      );
    }
    function profileError(viewer) {
      return (
        '<div class="page-inner"><a class="back-link" href="#">' +
        ICON.back +
        "Back to streams</a>" +
        '<div class="panel sp-card">' +
        A.ldFail(viewer ? "Could not load your profile." : "Could not load streamer profile.", "profile-page", () => {
          page.innerHTML = profileSkeleton(viewer);
          location.reload();
        }) +
        "</div></div>"
      );
    }

    // ---------- streamer profile ----------
    let spTrades = [];
    let spChain = "solana";
    async function renderStreamer(id) {
      const s = state.streamers.find((x) => x.id === id);
      if (!s) {
        page.innerHTML =
          '<div class="page-inner"><a class="back-link" href="#">' +
          ICON.back +
          'Back to streams</a><div class="feed-empty">Streamer not found.</div></div>';
        return;
      }
      const chains = [];
      if (s.wallets.solana.length || s.chains.includes("solana")) chains.push("solana");
      if (s.wallets.evm.length) {
        if (s.platform === "spark" && s.chains.includes("bnb") && !s.chains.includes("base")) chains.push("bnb");
        else chains.push("base", "bnb");
      }
      if (!chains.includes(spChain)) spChain = chains[0] || "solana";
      const followed = A.isFollowed(s.id);
      const links = [];
      if (s.x)
        links.push(
          '<a class="plink" href="https://x.com/' +
            esc(s.x) +
            '" target="_blank" rel="noopener">' +
            ICON.x +
            "<span>@" +
            esc(s.x) +
            "</span></a>"
        );
      for (const c of s.channels)
        links.push(
          '<a class="plink" href="' +
            esc(c.url) +
            '" target="_blank" rel="noopener">' +
            (ICON[c.platform] || "") +
            "<span>" +
            A.platformName(c.platform) +
            "</span>" +
            ICON.ext +
            "</a>"
        );
      const src = (s.walletSource || "")
        .split(";")
        .map((x) => x.trim())
        .filter(Boolean);
      const posted = src.some((u) => /x\.com|twitter\.com/.test(u));
      const tracker = src.find((u) => /kolscan/.test(u));
      const confLabel = !src.length
        ? "—"
        : posted
          ? "Posted by streamer"
          : tracker
            ? "Tracker label (Kolscan)"
            : "Listed by " +
              (() => {
                try {
                  return new URL(src[0]).hostname.replace(/^www\./, "");
                } catch (e) {
                  return "source";
                }
              })();
      const confLinks = src
        .map((u) => {
          let h = u;
          try {
            h = new URL(u).hostname.replace(/^www\./, "");
          } catch (e) {}
          return '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(h) + "</a>";
        })
        .join(", ");

      const walletRows = [];
      s.wallets.solana.forEach((w) => {
        walletRows.push(
          walletRow(
            "solana",
            w,
            [
              ["Solscan", "https://solscan.io/account/" + w],
              ["GMGN", "https://gmgn.ai/sol/address/" + w],
              ["Kolscan", "https://kolscan.io/account/" + w],
            ],
            s
          )
        );
      });
      s.wallets.evm.forEach((w) => {
        const l = [];
        if (s.chains.includes("base") || s.chains.includes("ethereum") || !s.chains.includes("bnb"))
          l.push(["Basescan", "https://basescan.org/address/" + w]);
        if (s.chains.includes("bnb") || s.chains.includes("ethereum"))
          l.push(["BscScan", "https://bscscan.com/address/" + w]);
        if (s.chains.includes("ethereum")) l.push(["Etherscan", "https://etherscan.io/address/" + w]);
        walletRows.push(walletRow("evm", w, l, s));
      });

      page.innerHTML =
        '<div class="page-inner">' +
        '<a class="back-link" href="#">' +
        ICON.back +
        "Back to streams</a>" +
        '<div class="sp-hero panel">' +
        '<span class="avatar sp-avatar' +
        (s.live ? " is-live" : "") +
        '">' +
        A.avatarHtml(s) +
        "</span>" +
        '<div class="sp-id"><div class="sp-name-line"><h1 class="sp-name">' +
        esc(s.name) +
        "</h1>" +
        (s.live
          ? '<span class="badge-live"><i class="live-dot"></i>LIVE</span>' +
            (s.viewers != null ? '<span class="who-viewers">' + fmtNum(s.viewers) + " watching</span>" : "")
          : '<span class="offline-dot">Offline</span>') +
        "</div>" +
        '<div class="sp-links">' +
        links.join("") +
        "</div></div>" +
        '<div class="sp-actions"><button class="btn ' +
        (followed ? "btn-ghost is-following" : "btn-primary") +
        '" id="spFollow">' +
        star +
        (followed ? "Following" : "Follow") +
        "</button>" +
        '<a class="btn btn-ghost" href="./?s=' +
        esc(s.id) +
        '" id="spWatch">Watch stream</a><button class="btn btn-ghost" id="spSubmitBtn" type="button">Submit streamer</button></div>' +
        "</div>" +
        '<div class="sp-grid">' +
        '<div class="panel sp-card" id="spStatsCard"><div class="panel-head"><h2 class="panel-title">Stats <span class="count">7d</span></h2></div><div class="stat-grid" id="spStats"></div></div>' +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">Wallets</h2></div><div class="sp-wallets">' +
        (walletRows.length
          ? walletRows.join("")
          : '<div class="feed-empty">No public wallet linked for this streamer.</div>') +
        (walletRows.length
          ? '<div class="sp-conf"><div class="kv"><span>Wallet source</span><span>' +
            esc(confLabel) +
            (confLinks ? " · " + confLinks : "") +
            '</span></div><div class="kv"><span>Confidence</span><span class="conf-tag">' +
            esc(s.confidence && s.confidence !== "no wallet found" ? s.confidence : "—") +
            "</span></div></div>"
          : "") +
        "</div></div>" +
        "</div>" +
        '<div class="panel sp-card sp-chart-card" id="spChartCard">' +
        '<div class="panel-head sp-chart-head"><h2 class="panel-title">Realized PnL</h2>' +
        '<div class="seg" id="spChartRange" role="group" aria-label="Chart range">' +
        [
          ["24h", "24H"],
          ["7d", "7D"],
          ["30d", "30D"],
          ["all", "All"],
        ]
          .map(
            ([v, l]) =>
              '<button type="button" class="seg-btn' +
              (v === spChartRange ? " is-active" : "") +
              '" data-crange="' +
              v +
              '" aria-pressed="' +
              (v === spChartRange) +
              '">' +
              l +
              "</button>"
          )
          .join("") +
        "</div></div>" +
        '<div class="sp-chart-summary" id="spChartSummary"></div>' +
        '<div class="pnl-chart-wrap" id="spChartWrap"><div class="skel pnl-chart-skel"></div></div>' +
        "</div>" +
        '<div class="panel sp-card sp-streams-card" id="spStreamsCard">' +
        '<div class="panel-head"><h2 class="panel-title">Stream history</h2></div>' +
        '<div class="stream-hist-list" id="spStreams">' +
        skeletonRows(3) +
        "</div>" +
        "</div>" +
        '<div class="panel sp-card sp-feed"><div class="panel-head"><h2 class="panel-title">Trade history</h2><div class="feed-chains sp-chains" id="spChains">' +
        (chains.length > 1
          ? chains
              .map(
                (c) =>
                  '<button class="f-tab' +
                  (c === spChain ? " is-active" : "") +
                  '" data-chain="' +
                  c +
                  '"><i class="cdot c-' +
                  c +
                  '"></i>' +
                  A.chainLabel(c) +
                  "</button>"
              )
              .join("")
          : "") +
        "</div></div>" +
        '<div class="feed-list" id="spFeed">' +
        skeletonRows(5) +
        '</div><div class="sp-load-more-wrap" id="spLoadMoreWrap" hidden><button type="button" class="btn btn-ghost btn-sm" id="spLoadMore">Load more trades</button></div></div>' +
        "</div>";
      document.getElementById("spFollow").onclick = () => {
        A.toggleFollow(s.id);
        renderStreamer(s.id);
      };
      document.getElementById("spWatch").onclick = (e) => {
        e.preventDefault();
        location.hash = "";
        A.selectStreamer(s.id);
      };
      const subBtn = document.getElementById("spSubmitBtn");
      if (subBtn && A.openSubmitModal) subBtn.onclick = () => A.openSubmitModal();
      document.getElementById("spChains").onclick = (e) => {
        const b = e.target.closest(".f-tab");
        if (!b) return;
        spChain = b.dataset.chain;
        renderStreamer(s.id);
      };
      document.getElementById("spChartRange").onclick = (e) => {
        const b = e.target.closest("[data-crange]");
        if (!b) return;
        spChartRange = b.dataset.crange;
        document.querySelectorAll("#spChartRange [data-crange]").forEach((x) => {
          x.classList.toggle("is-active", x === b);
          x.setAttribute("aria-pressed", x === b);
        });
        loadPnlChart(s);
      };
      loadStats(s);
      loadPnlChart(s);
      loadStreamHistory(s);
      loadSpFeed(s, chains);
    }
    function statBox(label, val) {
      return (
        '<div class="stat"><span class="stat-label">' + label + '</span><span class="stat-val">' + val + "</span></div>"
      );
    }
    function skeletonRows(n) {
      return A.ldRows("trades", n);
    }
    function walletRow(chain, w, links, s) {
      if (chain === "solana") return A.fullWalletHtml(s, "solana", w, links);
      const primary = links.some((l) => l[0] === "Basescan") ? "base" : "bnb";
      const box = document.createElement("div");
      box.innerHTML = A.fullWalletHtml(s, primary, w, links);
      box.querySelector(".full-wallet-head strong").textContent = s.name + " · EVM wallet";
      box.querySelectorAll(".full-wallet-head .cbadge").forEach((x) => x.remove());
      box
        .querySelector(".full-wallet-head")
        .insertAdjacentHTML("beforeend", A.chainBadges(A.displayChains(s).filter((c) => c !== "solana")));
      return box.innerHTML;
    }
    async function loadStats(s) {
      const box = document.getElementById("spStats");
      if (!box) return;
      let r = null;
      const ov = state.overview;
      if (ov && ov.pnl) r = ov.pnl.find((x) => x.id === s.id);
      const header = () =>
        document.getElementById("spStats") === box ? document.querySelector("#spStatsCard > .panel-head") : null;
      const url = C.api + "?action=overview&id=" + encodeURIComponent(s.id);
      if (!r) {
        const cached = A.ldCacheGet(url);
        if (cached && cached.stats) r = cached.stats;
      }
      if (!r) {
        box.outerHTML = ldStats().replace(
          '<div class="stat-grid ld-stats">',
          '<div class="stat-grid ld-stats" id="spStats">'
        );
      }
      const loadingBox = document.getElementById("spStats");
      const h = () =>
        document.getElementById("spStats") === loadingBox ? document.querySelector("#spStatsCard > .panel-head") : null;
      if (!r || r.status === "loading") A.ldSet("profile-stats", h, "Loading stats…", { overview: true });
      if (!r) {
        try {
          const j = await A.ldGet(url);
          r = j.stats;
        } catch (e) {}
      }
      if (document.getElementById("spStats") !== loadingBox) return;
      return renderStats(s, loadingBox, r, h);
    }
    function renderStats(s, box, r, h) {
      if (!r || r.status === "unavailable") {
        A.ldSet("profile-stats", "", "");
        box.innerHTML = A.ldFail("Could not load streamer stats.", "profile-stats", () => {
          A.retryOverview();
          const rr = state.streamers.find((x) => x.id === s.id);
          if (rr) retryProfileStats(rr);
        });
        return;
      }
      if (r.status === "loading") {
        box.className = "stat-grid ld-stats";
        const tmp = document.createElement("div");
        tmp.innerHTML = ldStats();
        box.innerHTML = tmp.firstElementChild.innerHTML;
        A.ldSet("profile-stats", h, "Loading stats…", { overview: true });
        return;
      }
      box.className = "stat-grid";
      A.ldSet("profile-stats", "", "");
      const w = r && r.windows ? r.windows["7d"] : null;
      const pnl =
        w && w.trades > 0
          ? '<span class="' +
            A.pnlClass(w.pnl) +
            '"' +
            (w.partial ? ' title="Calculated from matched buys and sells; some cost basis is missing"' : "") +
            ">" +
            A.fmtUsd(w.pnl) +
            "</span>"
          : "—";
      const top =
        w && w.top && w.top.length
          ? w.top
              .map(
                (t) =>
                  '<span class="top-tok">' +
                  esc(A.tokenLabel(t)) +
                  '<i class="cdot c-' +
                  t.chain +
                  '"></i><small>' +
                  t.trades +
                  "</small></span>"
              )
              .join("")
          : "—";
      const info =
        r &&
        (r.status === "no_wallet"
          ? "No public wallet"
          : r.status === "unverified_wallet"
            ? "No recent onchain trades"
            : r.status === "loading"
              ? "Loading…"
              : r.status === "unavailable" || r.status === "no_recent"
                ? "No recent onchain trades"
                : "");
      const last =
        r && r.lastToken
          ? "<span>" +
            esc(A.tokenLabel(r.lastToken)) +
            ' <small class="stat-sub">' +
            ago(r.lastToken.time) +
            "</small></span>"
          : "—";
      box.innerHTML =
        statBox("7d realized PnL", pnl) +
        statBox("Trades 7d", w ? w.trades : esc(info || "—")) +
        statBox("Win rate 7d", w ? A.winText(w) : "—") +
        statBox("Total volume 7d", w ? A.usd(w.volume) : "—") +
        statBox("Last trade", last) +
        statBox(
          "Best trade 7d",
          w && w.best
            ? esc(A.tokenLabel(w.best)) +
                ' <small class="' +
                A.pnlClass(w.best.pnl) +
                '">' +
                A.fmtUsd(w.best.pnl) +
                "</small>"
            : "—"
        ) +
        statBox("Top tokens 7d", '<span class="top-toks">' + top + "</span>") +
        statBox("X followers", fmtFollowers(s.xFollowers)) +
        statBox("Stream followers", fmtFollowers(s.streamFollowers));
    }
    async function retryProfileStats(s) {
      try {
        await A.ldGet(C.api + "?action=overview&id=" + encodeURIComponent(s.id));
        const r = route();
        if (r.page === "streamer" && r.id === s.id) loadStats(s);
      } catch (e) {}
    }

    let spChartRange = "all";
    let spChartSeq = 0;

    function fmtDur(sec) {
      sec = Math.max(0, Math.floor(sec || 0));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      if (h > 0) return h + "h " + m + "m";
      return Math.max(1, m) + "m";
    }

    function fmtDateShort(ts) {
      try {
        return new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      } catch {
        return "";
      }
    }

    async function loadPnlChart(s) {
      const wrap = document.getElementById("spChartWrap");
      const sumEl = document.getElementById("spChartSummary");
      if (!wrap || !sumEl) return;
      const seq = ++spChartSeq;
      wrap.innerHTML = '<div class="skel pnl-chart-skel"></div>';
      if (!C.d1Api) {
        wrap.innerHTML = '<div class="pnl-chart-empty">No PnL history recorded yet.</div>';
        return;
      }
      try {
        const r = await fetch(
          C.d1Api + "/streamer/" + encodeURIComponent(s.id) + "/pnl?range=" + encodeURIComponent(spChartRange)
        );
        if (!r.ok) throw new Error("chart_err");
        const j = await r.json();
        if (seq !== spChartSeq || document.getElementById("spChartWrap") !== wrap) return;
        const sm = j.summary || {};
        sumEl.innerHTML =
          '<div class="sp-chart-stat"><span class="sp-chart-stat-l">Realized PnL</span><span class="sp-chart-stat-v ' +
          A.pnlClass(sm.realizedPnlUsd) +
          '">' +
          A.fmtUsd(sm.realizedPnlUsd || 0) +
          "</span></div>" +
          '<div class="sp-chart-stat"><span class="sp-chart-stat-l">Volume</span><span class="sp-chart-stat-v">' +
          A.usd(sm.volumeUsd || 0) +
          "</span></div>" +
          '<div class="sp-chart-stat"><span class="sp-chart-stat-l">Trades</span><span class="sp-chart-stat-v">' +
          fmtNum(sm.trades || 0) +
          "</span></div>" +
          '<div class="sp-chart-stat"><span class="sp-chart-stat-l">Win rate</span><span class="sp-chart-stat-v">' +
          (sm.winRate != null ? sm.winRate + "%" : "—") +
          "</span></div>";
        renderPnlSvg(wrap, j.series || []);
      } catch {
        if (seq !== spChartSeq || document.getElementById("spChartWrap") !== wrap) return;
        sumEl.innerHTML = "";
        wrap.innerHTML = '<div class="pnl-chart-empty">No PnL history recorded for this period yet.</div>';
      }
    }

    function renderPnlSvg(wrap, series) {
      if (!series.length) {
        wrap.innerHTML = '<div class="pnl-chart-empty">No realized PnL points in this period yet.</div>';
        return;
      }
      const pts =
        series.length === 1 ? [{ day: series[0].day, pnlUsd: 0, cumPnlUsd: 0, trades: 0 }, series[0]] : series;
      const W = 920,
        H = 210,
        padL = 66,
        padR = 16,
        padT = 16,
        padB = 26;
      const innerW = W - padL - padR,
        innerH = H - padT - padB;
      const vals = pts.map((p) => Number(p.cumPnlUsd || 0));
      let minV = Math.min(0, ...vals),
        maxV = Math.max(0, ...vals);
      if (maxV - minV < 1) {
        maxV += 10;
        minV -= 10;
      }
      const pad = (maxV - minV) * 0.12;
      minV -= pad;
      maxV += pad;

      const xOf = (i) => padL + (i / Math.max(1, pts.length - 1)) * innerW;
      const yOf = (v) => padT + ((maxV - v) / (maxV - minV)) * innerH;
      const lastVal = vals[vals.length - 1];
      const up = lastVal >= 0;
      const stroke = up ? "#1faa6b" : "#e5484d";
      const gradId = "pnlGrad" + Math.floor(Math.random() * 1e6);

      const lineD = pts
        .map((p, i) => (i === 0 ? "M" : "L") + xOf(i).toFixed(1) + "," + yOf(p.cumPnlUsd).toFixed(1))
        .join(" ");
      const zeroY = Math.min(padT + innerH, Math.max(padT, yOf(0)));
      const areaD =
        lineD +
        " L" +
        xOf(pts.length - 1).toFixed(1) +
        "," +
        (padT + innerH).toFixed(1) +
        " L" +
        xOf(0).toFixed(1) +
        "," +
        (padT + innerH).toFixed(1) +
        " Z";

      const yTicks = [maxV, (maxV + minV) / 2, minV];
      const gridHtml = yTicks
        .map((v) => {
          const y = yOf(v).toFixed(1);
          return (
            '<line class="pnl-chart-grid" x1="' +
            padL +
            '" x2="' +
            (W - padR) +
            '" y1="' +
            y +
            '" y2="' +
            y +
            '"/>' +
            '<text class="pnl-chart-axis" x="' +
            (padL - 8) +
            '" y="' +
            (Number(y) + 4) +
            '" text-anchor="end">' +
            esc(A.fmtUsd(v)) +
            "</text>"
          );
        })
        .join("");

      const xLabels = [0, Math.floor((pts.length - 1) / 2), pts.length - 1]
        .filter((v, i, a) => a.indexOf(v) === i)
        .map(
          (idx) =>
            '<text class="pnl-chart-axis" x="' +
            xOf(idx).toFixed(1) +
            '" y="' +
            (H - 6) +
            '" text-anchor="' +
            (idx === 0 ? "start" : idx === pts.length - 1 ? "end" : "middle") +
            '">' +
            esc(pts[idx].day.slice(5)) +
            "</text>"
        )
        .join("");

      const dots = pts
        .map(
          (p, i) =>
            '<circle class="pnl-pt" data-idx="' +
            i +
            '" cx="' +
            xOf(i).toFixed(1) +
            '" cy="' +
            yOf(p.cumPnlUsd).toFixed(1) +
            '" r="3.5" fill="' +
            stroke +
            '" opacity="' +
            (i === pts.length - 1 ? "1" : "0") +
            '"/>'
        )
        .join("");

      wrap.innerHTML =
        '<div class="pnl-chart-tip" id="spChartTip" hidden></div>' +
        '<svg class="pnl-chart-svg" viewBox="0 0 ' +
        W +
        " " +
        H +
        '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Realized PnL chart">' +
        '<defs><linearGradient id="' +
        gradId +
        '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="' +
        stroke +
        '" stop-opacity="0.28"/>' +
        '<stop offset="100%" stop-color="' +
        stroke +
        '" stop-opacity="0.01"/>' +
        "</linearGradient></defs>" +
        gridHtml +
        '<line class="pnl-chart-zero" x1="' +
        padL +
        '" x2="' +
        (W - padR) +
        '" y1="' +
        zeroY.toFixed(1) +
        '" y2="' +
        zeroY.toFixed(1) +
        '"/>' +
        '<path d="' +
        areaD +
        '" fill="url(#' +
        gradId +
        ')"/>' +
        '<path d="' +
        lineD +
        '" fill="none" stroke="' +
        stroke +
        '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
        dots +
        xLabels +
        "</svg>";

      const svg = wrap.querySelector("svg");
      const tip = document.getElementById("spChartTip");
      if (svg && tip) {
        svg.addEventListener("mousemove", (e) => {
          const rect = svg.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          let bestI = 0,
            bestD = Infinity;
          for (let i = 0; i < pts.length; i++) {
            const d = Math.abs(xOf(i) - relX);
            if (d < bestD) {
              bestD = d;
              bestI = i;
            }
          }
          const p = pts[bestI];
          svg.querySelectorAll(".pnl-pt").forEach((c, idx) => c.setAttribute("opacity", idx === bestI ? "1" : "0"));
          tip.hidden = false;
          tip.innerHTML =
            "<span>" +
            esc(p.day) +
            '</span><span class="' +
            A.pnlClass(p.cumPnlUsd) +
            '">Cum ' +
            A.fmtUsd(p.cumPnlUsd) +
            '</span><span class="' +
            A.pnlClass(p.pnlUsd) +
            '">Day ' +
            A.fmtUsd(p.pnlUsd) +
            "</span>";
        });
        svg.addEventListener("mouseleave", () => {
          tip.hidden = true;
          svg
            .querySelectorAll(".pnl-pt")
            .forEach((c, idx) => c.setAttribute("opacity", idx === pts.length - 1 ? "1" : "0"));
        });
      }
    }

    async function loadStreamHistory(s) {
      const box = document.getElementById("spStreams");
      if (!box) return;
      if (!C.d1Api) {
        box.innerHTML = '<div class="feed-empty">No recorded stream sessions yet.</div>';
        return;
      }
      try {
        const r = await fetch(C.d1Api + "/streamer/" + encodeURIComponent(s.id) + "/streams?limit=20");
        if (!r.ok) throw new Error("streams_err");
        const j = await r.json();
        if (document.getElementById("spStreams") !== box) return;
        const list = j.sessions || [];
        if (!list.length) {
          box.innerHTML =
            '<div class="feed-empty">No recorded stream sessions yet. Sessions appear automatically once the streamer goes live.</div>';
          return;
        }
        box.innerHTML = list
          .map(
            (ss) =>
              '<div class="stream-hist-row">' +
              '<div class="sh-main"><span class="sh-title">' +
              esc(ss.title || A.platformName(ss.platform) + " stream") +
              '</span><span class="sh-meta">' +
              (ss.isLive
                ? '<span class="badge-live"><i class="live-dot"></i>LIVE</span>'
                : "<span>" + esc(fmtDateShort(ss.startedAt)) + "</span>") +
              "<span>" +
              esc(A.platformName(ss.platform)) +
              "</span></span></div>" +
              '<div class="sh-cell"><span class="sh-cell-l">Duration</span><span class="sh-cell-v">' +
              esc(fmtDur(ss.durationSec)) +
              "</span></div>" +
              '<div class="sh-cell sh-hide-sm"><span class="sh-cell-l">Peak viewers</span><span class="sh-cell-v">' +
              fmtNum(ss.peakViewers || 0) +
              "</span></div>" +
              '<div class="sh-cell"><span class="sh-cell-l">Live trades</span><span class="sh-cell-v">' +
              fmtNum(ss.tradesDuring || 0) +
              "</span></div>" +
              "</div>"
          )
          .join("");
      } catch {
        if (document.getElementById("spStreams") === box) {
          box.innerHTML = '<div class="feed-empty">No recorded stream sessions yet.</div>';
        }
      }
    }

    let spSeq = 0;
    let spD1Offset = 0;
    let spD1Total = 0;
    function mapD1Trade(t) {
      const txUrl =
        t.chain === "solana"
          ? "https://solscan.io/tx/" + t.tx
          : t.chain === "base"
            ? "https://basescan.org/tx/" + t.tx
            : "https://bscscan.com/tx/" + t.tx;
      return {
        chain: t.chain,
        side: t.side,
        mint: t.tokenAddress,
        symbol: t.tokenSymbol || short(t.tokenAddress),
        amount: t.tokenAmount,
        quoteSymbol: t.quoteSymbol,
        quoteAmount: t.quoteAmount,
        usdValue: t.usdValue,
        time: t.ts,
        tx: t.tx,
        txUrl,
        wallet: t.wallet,
        icon: null,
      };
    }
    async function loadSpFeed(s, chains, append) {
      const box = document.getElementById("spFeed");
      const moreWrap = document.getElementById("spLoadMoreWrap");
      const moreBtn = document.getElementById("spLoadMore");
      if (!box) return;
      if (!append) {
        spD1Offset = 0;
        spD1Total = 0;
      }
      const seq = ++spSeq;
      if (!chains.length) {
        box.innerHTML = '<div class="feed-empty">No public wallet linked for this streamer.</div>';
        if (moreWrap) moreWrap.hidden = true;
        A.ldSet("profile-feed", "", "");
        return;
      }
      const current = () => seq === spSeq && document.getElementById("spFeed") === box;

      // Try D1 persisted trade history first
      if (C.d1Api) {
        if (!append) box.innerHTML = skeletonRows(5);
        try {
          const d1Url =
            C.d1Api +
            "/streamer/" +
            encodeURIComponent(s.id) +
            "/trades?limit=25&offset=" +
            spD1Offset +
            "&chain=" +
            encodeURIComponent(spChain);
          const r = await fetch(d1Url);
          if (r.ok) {
            const j = await r.json();
            if (!current()) return;
            if (j && Array.isArray(j.trades) && (j.trades.length > 0 || append)) {
              const mapped = j.trades.map(mapD1Trade);
              spTrades = append ? spTrades.concat(mapped) : mapped;
              spD1Offset += mapped.length;
              spD1Total = j.total || spTrades.length;
              box.innerHTML = spTrades.map((t, i) => tradeRow(t, i)).join("");
              if (moreWrap && moreBtn) {
                moreWrap.hidden = spTrades.length >= spD1Total;
                moreBtn.onclick = () => loadSpFeed(s, chains, true);
              }
              A.ldSet("profile-feed", "", "");
              return;
            }
          }
        } catch {}
      }

      // Silent fallback to live PHP feed
      if (moreWrap) moreWrap.hidden = true;
      const url = C.api + "?action=trades&id=" + encodeURIComponent(s.id) + "&chain=" + spChain;
      const header = () => (current() ? box.parentElement.querySelector(":scope > .panel-head") : null);
      const draw = (j) => {
        spTrades = j.trades || [];
        box.innerHTML = spTrades.length
          ? spTrades.map((t, i) => tradeRow(t, i)).join("")
          : '<div class="feed-empty">No recent swaps signed by this wallet on ' + A.chainLabel(spChain) + ".</div>";
      };
      const cached = A.ldCacheGet(url);
      if (cached && Array.isArray(cached.trades) && !cached.error) draw(cached);
      else box.innerHTML = skeletonRows(5);
      A.ldSet("profile-feed", header, cached ? "Updating trades…" : "Loading trades…");
      try {
        const j = await A.ldGet(url);
        if (!current()) return;
        if (j.error) throw new Error(j.error);
        draw(j);
        A.ldSet("profile-feed", "", "");
      } catch (e) {
        if (!current()) return;
        A.ldSet("profile-feed", "", "");
        const err = A.ldFail(cached ? "Could not refresh trades." : "Could not load trades.", "profile-feed", () =>
          loadSpFeed(s, chains)
        );
        if (cached && Array.isArray(cached.trades)) {
          draw(cached);
          box.insertAdjacentHTML("afterbegin", err);
        } else box.innerHTML = err;
      }
    }
    function tradeRow(t, i) {
      const sideCls = t.side === "buy" ? "side-buy" : t.side === "sell" ? "side-sell" : "side-swap";
      const quote = t.quoteAmount != null && t.quoteSymbol ? fmtNum(t.quoteAmount) + " " + esc(t.quoteSymbol) : "";
      const icon = t.icon
        ? '<img src="' + esc(t.icon) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
        : esc((t.symbol || "?").slice(0, 2));
      return (
        '<div class="trade" data-i="' +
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
        esc(A.tokenLabel(t)) +
        "</span></span>" +
        '<span class="t-sub t-trade-sub"><span class="t-time">' +
        ago(t.time) +
        '</span><span class="t-sub-rest"> · ' +
        fmtNum(t.amount) +
        (quote ? " · " + quote : "") +
        ' · <a href="' +
        esc(t.txUrl) +
        '" target="_blank" rel="noopener">Tx</a></span></span></span>' +
        '<span class="t-actions"><button class="btn btn-buy btn-sm" data-sp-act="buy" data-i="' +
        i +
        '">Buy</button><button class="btn btn-sell btn-sm" data-sp-act="sell" data-i="' +
        i +
        '">Sell</button></span>' +
        "</div>"
      );
    }

    // ---------- viewer profile ----------
    let balances = null;
    function renderProfile() {
      const sol = state.wallets.solana,
        evm = state.wallets.evm;
      const st = A.getSettings();
      const follows = state.follows.map((id) => state.streamers.find((s) => s.id === id)).filter(Boolean);
      const copies = A.store.get("copylive.copytrades", []) || [];
      page.innerHTML =
        '<div class="page-inner">' +
        '<a class="back-link" href="#">' +
        ICON.back +
        "Back to streams</a>" +
        '<div class="sp-hero panel"><span class="chip-avatar prof-avatar">' +
        (sol || evm
          ? A.walletIcon(stateWalletForProfile(sol, evm).id, null, stateWalletForProfile(sol, evm).provider || null)
          : "") +
        '</span><div class="sp-id"><div class="sp-name-line"><h1 class="sp-name">Your profile</h1></div>' +
        '<div class="sp-links"><span class="muted">' +
        (sol || evm
          ? [sol ? sol.name : null, evm ? evm.name : null].filter(Boolean).join(" and ") + " connected"
          : "No wallet connected") +
        "</span></div></div>" +
        '<div class="sp-actions">' +
        (sol && evm
          ? ""
          : '<button class="btn btn-primary" id="pfConnect">' +
            (sol || evm ? "Connect another wallet" : "Connect wallet") +
            "</button>") +
        '<button class="btn btn-ghost" id="pfSubmitBtn" type="button">Submit streamer</button>' +
        "</div></div>" +
        '<div class="pf-grid">' +
        '<div class="panel sp-card" id="pfBalanceCard"><div class="panel-head"><h2 class="panel-title">Wallets and balances</h2><button class="btn btn-ghost btn-sm" id="pfRefresh">Refresh</button></div><div class="pf-balances" id="pfBalances">' +
        balanceHtml(sol, evm) +
        "</div></div>" +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">Settings</h2></div><form class="pf-settings" id="pfSettings" autocomplete="off">' +
        settingRow("Default buy on Solana", "buySol", st.buy.solana, "SOL") +
        settingRow("Default buy on Base", "buyBase", st.buy.base, "ETH") +
        settingRow("Default buy on BNB Chain", "buyBnb", st.buy.bnb, "BNB") +
        settingRow("Slippage tolerance", "slippage", st.slippage, "%") +
        '<div class="set-row"><span class="set-label"><span>Quick buy</span><small>Prefill the default buy amount in the swap</small></span><button type="button" class="switch' +
        (st.quickBuy ? " is-on" : "") +
        '" id="setQuick" role="switch" aria-checked="' +
        !!st.quickBuy +
        '" aria-label="Quick buy"><span></span></button></div>' +
        '<div class="set-actions"><button type="submit" class="btn btn-primary btn-sm">Save settings</button></div>' +
        "</form></div>" +
        "</div>" +
        '<div class="pf-grid">' +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">Following <span class="count">' +
        follows.length +
        '</span></h2></div><div class="pf-follows">' +
        (follows.length
          ? follows
              .map(
                (s) =>
                  '<div class="s-item pf-follow" data-id="' +
                  s.id +
                  '"><span class="avatar">' +
                  A.avatarHtml(s) +
                  '</span><span class="s-main"><span class="s-name">' +
                  esc(s.name) +
                  '</span><span class="s-meta">' +
                  (s.live
                    ? '<span class="badge-live"><i class="live-dot"></i>LIVE</span>'
                    : '<span class="offline-dot">Offline</span>') +
                  (s.x ? '<span class="s-handle">@' + esc(s.x) + "</span>" : "") +
                  '</span></span><span class="s-right"><span class="star is-on" role="button" tabindex="0" data-follow="' +
                  s.id +
                  '" aria-label="Unfollow" title="Unfollow">' +
                  star +
                  "</span></span></div>"
              )
              .join("")
          : '<div class="feed-empty">You are not following any streamers yet. Tap the star next to a streamer to follow.</div>') +
        "</div></div>" +
        '<div class="panel sp-card"><div class="panel-head"><h2 class="panel-title">My copy trades <span class="count">' +
        copies.length +
        '</span></h2></div><div class="pf-copies">' +
        (copies.length
          ? copies
              .map(
                (t) =>
                  '<div class="trade"><span class="t-icon"><span class="token-icon">' +
                  esc((t.symbol || "?").slice(0, 2)) +
                  '</span><i class="cdot c-' +
                  t.chain +
                  '"></i></span><span class="t-main"><span class="t-line"><span class="t-side ' +
                  (t.side === "sell" ? "side-sell" : "side-buy") +
                  '">' +
                  esc(t.side) +
                  '</span><span class="t-sym">$' +
                  esc(t.symbol || short(t.mint)) +
                  '</span></span><span class="t-sub">' +
                  ago(t.time) +
                  " · " +
                  A.chainLabel(t.chain) +
                  '</span></span><span class="t-actions"><a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' +
                  esc(A.txLink(t.chain, t.tx)) +
                  '">View tx</a></span></div>'
              )
              .join("")
          : '<div class="feed-empty">No copy trades yet. Swaps you make through CopyLive will show up here.</div>') +
        "</div></div>" +
        "</div>" +
        "</div>";
      const c = document.getElementById("pfConnect");
      if (c) c.onclick = () => A.openWalletModal();
      document.getElementById("pfRefresh").onclick = () => loadBalances();
      if (!sol && !evm) A.ldSet("profile-balances", "", "");
      else if (!balances) {
        const cached = A.ldCacheGet(balanceUrl());
        if (cached && cached.balances) {
          balances = cached.balances;
          document.getElementById("pfBalances").innerHTML = balanceHtml(sol, evm);
          loadBalances();
        }
      }
      const form = document.getElementById("pfSettings");
      form.onsubmit = (e) => {
        e.preventDefault();
        const num = (id, d) => {
          const v = parseFloat(form.querySelector("#" + id).value);
          return isFinite(v) && v >= 0 ? v : d;
        };
        const q = document.getElementById("setQuick").classList.contains("is-on");
        A.store.set("copylive.settings", {
          buy: { solana: num("buySol", 0.1), base: num("buyBase", 0.01), bnb: num("buyBnb", 0.02) },
          slippage: Math.min(50, num("slippage", 1)),
          quickBuy: q,
        });
        A.toast("Settings saved", "success");
      };
      document.getElementById("setQuick").onclick = (e) => {
        const b = e.currentTarget;
        const on = !b.classList.contains("is-on");
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-checked", on);
      };
      if ((sol || evm) && !balances) loadBalances();
    }
    function settingRow(label, id, val, unit) {
      return (
        '<label class="set-row" for="' +
        id +
        '"><span class="set-label"><span>' +
        label +
        '</span></span><span class="num-field"><input id="' +
        id +
        '" type="text" inputmode="decimal" value="' +
        esc(val) +
        '"><span class="num-unit">' +
        unit +
        "</span></span></label>"
      );
    }
    function stateWalletForProfile(sol, evm) {
      const active = A.state.wallet;
      return active && (active === sol || active === evm) ? active : sol || evm;
    }
    function balFmt(n) {
      return n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 5 : 4 });
    }
    function balanceHtml(sol, evm) {
      const rows = [];
      const acct = (kind, w, chain) => {
        const ex =
          chain === "solana"
            ? "https://solscan.io/account/"
            : chain === "bnb"
              ? "https://bscscan.com/address/"
              : "https://basescan.org/address/";
        return (
          '<div class="pf-acct"><span class="chain-badge"><i class="cdot c-' +
          chain +
          '"></i>' +
          A.chainLabel(chain) +
          '</span><span class="muted pf-wallet-name">' +
          A.walletIcon(w.id, null, w.provider || null) +
          esc(w.name) +
          '</span><a class="mono" target="_blank" rel="noopener" href="' +
          ex +
          esc(w.address) +
          '" title="' +
          esc(w.address) +
          '">' +
          esc(w.address) +
          '</a><button class="icon-btn" data-copy="' +
          esc(w.address) +
          '" aria-label="Copy address" title="Copy address">' +
          ICON.copy +
          '</button><button class="btn btn-ghost btn-sm pf-disc" data-disc="' +
          kind +
          '">Disconnect</button></div>'
        );
      };
      const bal = (chain) => {
        const b = balances && balances[chain];
        const loading = (chain === "solana" ? sol : evm) && !balances;
        const v = (x) => (loading ? '<span class="skel sk-inline"></span>' : balFmt(x));
        const native = chain === "solana" ? "SOL" : chain === "bnb" ? "BNB" : "ETH";
        return (
          '<div class="pf-bal"><div class="stat"><span class="stat-label">' +
          native +
          ' balance</span><span class="stat-val">' +
          v(b ? b.native : null) +
          '</span></div><div class="stat"><span class="stat-label">USDC balance</span><span class="stat-val">' +
          v(b ? b.usd : null) +
          "</span></div></div>"
        );
      };
      if (sol) rows.push('<div class="pf-chain">' + acct("solana", sol, "solana") + bal("solana") + "</div>");
      else
        rows.push(
          '<div class="pf-chain pf-chain-empty"><span class="chain-badge"><i class="cdot c-solana"></i>Solana</span><span class="muted">No Solana wallet connected</span><button class="btn btn-ghost btn-sm" data-connect>Connect</button></div>'
        );
      if (evm) {
        rows.push('<div class="pf-chain">' + acct("evm", evm, "base") + bal("base") + "</div>");
        rows.push('<div class="pf-chain">' + acct("evm", evm, "bnb") + bal("bnb") + "</div>");
      } else
        rows.push(
          '<div class="pf-chain pf-chain-empty"><span class="chain-badge"><i class="cdot c-base"></i>Base</span><span class="chain-badge"><i class="cdot c-bnb"></i>BNB</span><span class="muted">No EVM wallet connected</span><button class="btn btn-ghost btn-sm" data-connect>Connect</button></div>'
        );
      return rows.join("");
    }
    function balanceUrl() {
      const sol = state.wallets.solana,
        evm = state.wallets.evm;
      const q = new URLSearchParams({ action: "balances" });
      if (sol) q.set("sol", sol.address);
      if (evm) q.set("evm", evm.address);
      return C.api + "?" + q;
    }
    let balanceSeq = 0;
    async function loadBalances() {
      const sol = state.wallets.solana,
        evm = state.wallets.evm;
      if (!sol && !evm) return;
      const seq = ++balanceSeq,
        url = balanceUrl();
      if (!balances) {
        const cached = A.ldCacheGet(url);
        if (cached && cached.balances) balances = cached.balances;
      }
      const initial = document.getElementById("pfBalances");
      if (initial) initial.innerHTML = balanceHtml(sol, evm);
      A.ldSet(
        "profile-balances",
        "#pfBalanceCard > .panel-head",
        balances ? "Updating balances…" : "Loading balances…"
      );
      let failed = false;
      try {
        const j = await A.ldGet(url);
        if (j.error || !j.balances) throw new Error("Balances unavailable");
        if (seq !== balanceSeq || url !== balanceUrl()) return;
        balances = j.balances;
      } catch (e) {
        if (seq !== balanceSeq || url !== balanceUrl()) return;
        failed = true;
      }
      A.ldSet("profile-balances", "", "");
      const box = document.getElementById("pfBalances");
      if (!box) return;
      const err =
        '<div class="ld-balance-error">' + A.ldFail("Could not load balances.", "balances", loadBalances) + "</div>";
      if (failed) {
        if (balances) box.innerHTML = err + balanceHtml(state.wallets.solana, state.wallets.evm);
        else {
          balances = {};
          box.innerHTML = err + balanceHtml(state.wallets.solana, state.wallets.evm);
          balances = null;
        }
      } else box.innerHTML = balanceHtml(state.wallets.solana, state.wallets.evm);
    }

    // ---------- routing ----------
    let renderedHash = null;
    function apply() {
      const r = route();
      renderedHash = location.hash;
      A.ldSet("profile-stats", "", "");
      A.ldSet("profile-feed", "", "");
      A.ldSet("profile-balances", "", "");
      const dock = document.getElementById("tradeDock");
      if (dock) dock.classList.remove("profile-dock");
      if (!r.page) {
        show(false);
        return;
      }
      show(true);
      if (!state.loaded) {
        page.innerHTML = state.streamersFailed
          ? profileError(r.page === "profile")
          : profileSkeleton(r.page === "profile");
        return;
      }
      if (r.page === "profile") renderProfile();
      else {
        const profileStreamer = state.streamers.find((x) => x.id === r.id);
        spChain =
          profileStreamer && profileStreamer.defaultChain
            ? ((state.overview && state.overview.pnl) || []).find((x) => x.id === r.id)?.lastToken?.chain ||
              profileStreamer.defaultChain
            : "solana";
        page.innerHTML = profileSkeleton(false);
        renderStreamer(r.id);
      }
    }
    window.addEventListener("hashchange", apply);
    document.addEventListener("copylive:wallet", () => {
      balances = null;
      balanceSeq++;
      if (state.loaded && route().page === "profile") renderProfile();
    });
    document.addEventListener("copylive:follows", () => {
      const r = route();
      if (state.loaded && r.page === "profile") renderProfile();
    });
    document.addEventListener("copylive:copytrades", () => {
      if (route().page === "profile") renderProfile();
    });
    document.addEventListener("copylive:overview", () => {
      const r = route();
      if (r.page === "streamer") {
        const s = state.streamers.find((x) => x.id === r.id);
        if (s) loadStats(s);
      }
    });

    page.addEventListener("click", (e) => {
      const cp = e.target.closest("[data-copy]");
      if (cp) {
        copyText(cp.dataset.copy, "Address copied");
        return;
      }
      const d = e.target.closest("[data-disc]");
      if (d) {
        A.disconnectWallet(d.dataset.disc);
        return;
      }
      if (e.target.closest("[data-connect]")) {
        A.openWalletModal();
        return;
      }
      const f = e.target.closest("[data-follow]");
      if (f) {
        A.toggleFollow(f.dataset.follow);
        return;
      }
      const act = e.target.closest("[data-sp-act]");
      if (act) {
        A.tradeAction(spTrades[+act.dataset.i], act.dataset.spAct);
        return;
      }
      const fw = e.target.closest(".pf-follow");
      if (fw) {
        location.hash = "#/s/" + fw.dataset.id;
      }
    });

    // open streamer profile from the player header or sidebar
    function linkify() {
      const who = document.querySelector(".stage-head .who");
      if (who && !who.dataset.linked) {
        who.dataset.linked = "1";
        for (const id of ["stageAvatar", "stageName"]) {
          const el = who.querySelector("#" + id);
          if (!el) continue;
          el.classList.add("who-profile-link");
          const open = () => {
            if (state.selected) location.hash = "#/s/" + state.selected;
          };
          el.addEventListener("click", open);
          if (id === "stageName") {
            el.setAttribute("role", "link");
            el.tabIndex = 0;
            el.addEventListener("keydown", (e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                open();
              }
            });
          }
        }
      }
    }
    linkify();
    document.getElementById("playlist").addEventListener(
      "click",
      (e) => {
        const nm = e.target.closest(".s-name, .avatar");
        const item = e.target.closest(".s-item[data-id]");
        if (nm && item && !e.target.closest("[data-follow]")) {
          e.stopPropagation();
          location.hash = "#/s/" + item.dataset.id;
        }
      },
      true
    );

    let wasLoaded = false;
    document.addEventListener("copylive:streamers", () => {
      if (
        !wasLoaded ||
        renderedHash !== location.hash ||
        (state.streamersFailed && !page.querySelector("[data-ld-retry]"))
      ) {
        wasLoaded = state.loaded;
        apply();
      }
    });
    if (state.loaded) wasLoaded = true;
    apply();
  })();

  document.addEventListener("copylive:wallet-icons", () => {
    const A = window.COPYLIVE;
    if (!A || !document.querySelector(".prof-avatar")) return;
    const st = A.state,
      active = st.wallet || st.wallets.solana || st.wallets.evm;
    const avatar = document.querySelector(".prof-avatar");
    if (avatar && active) avatar.innerHTML = A.walletIcon(active.id, null, active.provider || null);
    document.querySelectorAll(".pf-acct").forEach((row) => {
      const kind = row.querySelector("[data-disc]")?.dataset.disc;
      const w = kind && st.wallets[kind];
      const name = row.querySelector(".pf-wallet-name");
      if (w && name) {
        name.textContent = w.name;
        name.insertAdjacentHTML("afterbegin", A.walletIcon(w.id, null, w.provider || null));
      }
    });
  });
}
