// CopyLive Cloudflare Worker: cron collector + D1 public API
const SOL_MINT = "So11111111111111111111111111111111111111112";
const QUOTES_SOL = {
  "So11111111111111111111111111111111111111112": "SOL",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": "USDC",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": "USDT",
  "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB": "USD1",
};
const QUOTES_EVM = {
  // Base
  "0x4200000000000000000000000000000000000006": "ETH",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": "USDbC",
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2": "USDT",
  // BNB Chain
  "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": "BNB",
  "0x55d398326f99059ff775485246999027b3197955": "USDT",
  "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": "USDC",
  "0xe9e7cea3dedca5984780bafc599bd69add087d56": "BUSD",
  "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d": "USD1",
};
const STABLES = new Set(["USDC", "USDT", "USDbC", "BUSD", "USD1", "DAI"]);
const TWITCH_GQL_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = origin === "https://copylive.fun" || origin === "https://www.copylive.fun"
    || origin.startsWith("http://localhost:") || origin.startsWith("http://127.0.0.1:")
    ? origin : "*";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonRes(data, req, status = 200, cacheSec = 0) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(req),
  };
  if (cacheSec > 0) headers["Cache-Control"] = `public, max-age=${cacheSec}`;
  else headers["Cache-Control"] = "no-store";
  return new Response(JSON.stringify(data), { status, headers });
}

function rangeToSince(range, now) {
  if (range === "24h") return now - 86400;
  if (range === "7d") return now - 7 * 86400;
  if (range === "30d") return now - 30 * 86400;
  return 0; // all
}

function dayKey(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

function quoteUsdPrice(sym, px) {
  if (!sym) return 0;
  const s = sym.toUpperCase();
  if (STABLES.has(s)) return 1;
  if (s === "SOL" || s === "WSOL") return px.SOL || 150;
  if (s === "ETH" || s === "WETH") return px.ETH || 3000;
  if (s === "BNB" || s === "WBNB") return px.BNB || 600;
  return 0;
}

async function getPrices(env) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT value, updated_at FROM kv_meta WHERE key = 'prices'").first();
  if (row && now - row.updated_at < 600) {
    try { return JSON.parse(row.value); } catch {}
  }
  const px = { SOL: 150, ETH: 3000, BNB: 600 };
  if (row) {
    try { Object.assign(px, JSON.parse(row.value)); } catch {}
  }
  try {
    const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,binancecoin&vs_currencies=usd", {
      headers: { "Accept": "application/json", "User-Agent": "CopyLive-Collector/1.0" }
    });
    if (r.ok) {
      const j = await r.json();
      if (j.solana?.usd) px.SOL = Number(j.solana.usd);
      if (j.ethereum?.usd) px.ETH = Number(j.ethereum.usd);
      if (j.binancecoin?.usd) px.BNB = Number(j.binancecoin.usd);
    }
  } catch {}
  await env.DB.prepare("INSERT INTO kv_meta (key, value, updated_at) VALUES ('prices', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
    .bind(JSON.stringify(px), now).run();
  return px;
}

// ---------- Live status collector ----------
async function collectLiveStatus(env) {
  const now = Math.floor(Date.now() / 1000);
  const { results: streamers } = await env.DB.prepare("SELECT id, platform, channels_json, is_live, live_started_at FROM streamers WHERE active = 1").all();
  const twChannels = [];
  const kickChannels = [];
  const channelToStreamer = new Map();

  for (const s of streamers) {
    let chs = [];
    try { chs = JSON.parse(s.channels_json || "[]"); } catch {}
    for (const c of chs) {
      if (!c.channel) continue;
      const key = `${c.platform}:${c.channel.toLowerCase()}`;
      channelToStreamer.set(key, { streamerId: s.id, platform: c.platform, channel: c.channel.toLowerCase() });
      if (c.platform === "twitch") twChannels.push(c.channel.toLowerCase());
      else if (c.platform === "kick") kickChannels.push(c.channel.toLowerCase());
    }
  }

  const liveByStreamer = new Map();

  // 1. Twitch GQL (15 aliases per query -> 2-3 subrequests total)
  const uniqTw = [...new Set(twChannels)];
  for (let i = 0; i < uniqTw.length; i += 15) {
    const chunk = uniqTw.slice(i, i + 15);
    const parts = chunk.map((c, idx) =>
      `c${idx}:user(login:${JSON.stringify(c)}){login stream{viewersCount title createdAt} profileImageURL(width:70) lastBroadcast{startedAt}}`
    );
    try {
      const r = await fetch("https://gql.twitch.tv/gql", {
        method: "POST",
        headers: { "Client-Id": TWITCH_GQL_CLIENT_ID, "Content-Type": "application/json" },
        body: JSON.stringify({ query: `query{${parts.join(" ")}}` }),
      });
      if (r.ok) {
        const j = await r.json();
        for (const u of Object.values(j.data || {})) {
          if (!u || !u.login) continue;
          const info = channelToStreamer.get(`twitch:${u.login.toLowerCase()}`);
          if (!info) continue;
          const isLive = Boolean(u.stream);
          const startedAt = u.stream?.createdAt ? Math.floor(Date.parse(u.stream.createdAt) / 1000) : null;
          const lastLive = u.lastBroadcast?.startedAt ? Math.floor(Date.parse(u.lastBroadcast.startedAt) / 1000) : null;
          const prev = liveByStreamer.get(info.streamerId);
          if (!prev || (isLive && !prev.isLive)) {
            liveByStreamer.set(info.streamerId, {
              isLive,
              platform: "twitch",
              channel: u.login.toLowerCase(),
              viewers: u.stream?.viewersCount ?? null,
              title: u.stream?.title ?? null,
              avatar: u.profileImageURL ?? null,
              startedAt: isLive ? (startedAt || now) : null,
              lastLive: isLive ? (startedAt || now) : lastLive,
            });
          }
        }
      }
    } catch {}
  }

  // 2. Kick (check up to 6 per run on a rotating cursor to keep subrequests low)
  const uniqKick = [...new Set(kickChannels)];
  if (uniqKick.length > 0) {
    const kRow = await env.DB.prepare("SELECT value FROM kv_meta WHERE key = 'kick_idx'").first();
    let kIdx = kRow ? parseInt(kRow.value, 10) || 0 : 0;
    const batch = [];
    for (let i = 0; i < Math.min(6, uniqKick.length); i++) {
      batch.push(uniqKick[(kIdx + i) % uniqKick.length]);
    }
    kIdx = (kIdx + batch.length) % uniqKick.length;
    await env.DB.prepare("INSERT INTO kv_meta (key, value, updated_at) VALUES ('kick_idx', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at")
      .bind(String(kIdx), now).run();

    await Promise.all(batch.map(async (slug) => {
      try {
        const r = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
          headers: { "Accept": "application/json", "User-Agent": "Mozilla/5.0 (CopyLive)" }
        });
        if (!r.ok) return;
        const d = await r.json();
        const info = channelToStreamer.get(`kick:${slug}`);
        if (!info) return;
        const ls = d.livestream;
        const isLive = Boolean(ls);
        const startRaw = ls?.start_time || ls?.created_at || null;
        const startedAt = startRaw ? Math.floor(Date.parse(startRaw.endsWith("Z") ? startRaw : startRaw + "Z") / 1000) || now : null;
        const prev = liveByStreamer.get(info.streamerId);
        if (!prev || (isLive && !prev.isLive)) {
          liveByStreamer.set(info.streamerId, {
            isLive,
            platform: "kick",
            channel: slug,
            viewers: ls?.viewer_count ?? null,
            title: ls?.session_title ?? null,
            avatar: d.user?.profile_pic ?? null,
            startedAt: isLive ? (startedAt || now) : null,
            lastLive: isLive ? (startedAt || now) : null,
          });
        }
      } catch {}
    }));
  }

  // Apply status updates + stream_sessions tracking
  const stmts = [];
  for (const [sid, st] of liveByStreamer.entries()) {
    stmts.push(
      env.DB.prepare(
        `UPDATE streamers SET
          is_live = ?,
          viewers = ?,
          stream_title = COALESCE(?, stream_title),
          avatar_url = COALESCE(?, avatar_url),
          live_started_at = CASE WHEN ? = 1 THEN COALESCE(live_started_at, ?) ELSE NULL END,
          last_live_at = COALESCE(?, last_live_at),
          updated_at = ?
        WHERE id = ?`
      ).bind(
        st.isLive ? 1 : 0,
        st.isLive ? (st.viewers ?? 0) : null,
        st.isLive ? st.title : null,
        st.avatar,
        st.isLive ? 1 : 0,
        st.startedAt || now,
        st.lastLive,
        now,
        sid
      )
    );
  }
  if (stmts.length > 0) await env.DB.batch(stmts);

  // Manage open stream_sessions
  const { results: openSessions } = await env.DB.prepare("SELECT id, streamer_id, peak_viewers, last_seen_at FROM stream_sessions WHERE ended_at IS NULL").all();
  const openByStreamer = new Map(openSessions.map(s => [s.streamer_id, s]));
  const sessionStmts = [];

  for (const [sid, st] of liveByStreamer.entries()) {
    const open = openByStreamer.get(sid);
    if (st.isLive) {
      if (open) {
        const peak = Math.max(open.peak_viewers || 0, st.viewers || 0);
        sessionStmts.push(
          env.DB.prepare("UPDATE stream_sessions SET peak_viewers = ?, title = COALESCE(?, title), last_seen_at = ? WHERE id = ?")
            .bind(peak, st.title, now, open.id)
        );
      } else {
        sessionStmts.push(
          env.DB.prepare("INSERT INTO stream_sessions (streamer_id, platform, channel, title, started_at, peak_viewers, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(sid, st.platform, st.channel, st.title || "", st.startedAt || now, st.viewers || 0, now)
        );
      }
    } else if (open && now - open.last_seen_at >= 180) {
      sessionStmts.push(
        env.DB.prepare("UPDATE stream_sessions SET ended_at = ? WHERE id = ?")
          .bind(open.last_seen_at, open.id)
      );
    }
  }
  if (sessionStmts.length > 0) await env.DB.batch(sessionStmts);
  return { checked: liveByStreamer.size, liveNow: [...liveByStreamer.values()].filter(x => x.isLive).length };
}

// ---------- Solana trade parser (Helius) ----------
function parseHeliusSwaps(txs, wallet, px) {
  const trades = [];
  if (!Array.isArray(txs)) return trades;
  for (const t of txs) {
    if (t.type !== "SWAP" || t.transactionError) continue;
    if (t.feePayer !== wallet) continue;
    const delta = {};
    let native = 0;
    let involved = true;
    for (const a of (t.accountData || [])) {
      if (a.account === wallet) native += Number(a.nativeBalanceChange || 0);
      for (const tb of (a.tokenBalanceChanges || [])) {
        if (tb.userAccount !== wallet) continue;
        const ra = tb.rawTokenAmount || {};
        const amt = Number(ra.tokenAmount || 0) / Math.pow(10, Number(ra.decimals || 0));
        delta[tb.mint] = (delta[tb.mint] || 0) + amt;
      }
    }
    if (Object.keys(delta).length === 0) {
      for (const tt of (t.tokenTransfers || [])) {
        const amt = Number(tt.tokenAmount || 0);
        if (tt.toUserAccount === wallet) delta[tt.mint] = (delta[tt.mint] || 0) + amt;
        if (tt.fromUserAccount === wallet) delta[tt.mint] = (delta[tt.mint] || 0) - amt;
      }
    }
    const solDelta = native / 1e9;
    if (Math.abs(solDelta) > 0.0005) {
      delta[SOL_MINT] = (delta[SOL_MINT] || 0) + solDelta + (Number(t.fee || 0) / 1e9);
    }
    const ins = {};
    const outs = {};
    for (const [m, v] of Object.entries(delta)) {
      if (v > 0) ins[m] = v;
      else if (v < 0) outs[m] = -v;
    }
    if (!Object.keys(ins).length || !Object.keys(outs).length) continue;

    const nonQuoteIn = Object.entries(ins).filter(([m]) => !QUOTES_SOL[m]);
    const nonQuoteOut = Object.entries(outs).filter(([m]) => !QUOTES_SOL[m]);
    let side = null, mint = null, amt = 0, qMint = null, qAmt = 0;
    if (nonQuoteIn.length && !nonQuoteOut.length) {
      side = "buy";
      [mint, amt] = nonQuoteIn[0];
      [qMint, qAmt] = Object.entries(outs)[0];
    } else if (nonQuoteOut.length && !nonQuoteIn.length) {
      side = "sell";
      [mint, amt] = nonQuoteOut[0];
      [qMint, qAmt] = Object.entries(ins)[0];
    } else {
      continue;
    }
    const qSym = QUOTES_SOL[qMint] || null;
    const usdVal = qSym ? Number((qAmt * quoteUsdPrice(qSym, px)).toFixed(2)) : 0;
    trades.push({
      chain: "solana",
      tx_sig: t.signature,
      wallet,
      side,
      token_address: mint,
      token_symbol: null,
      token_amount: amt,
      quote_symbol: qSym,
      quote_amount: qAmt,
      usd_value: usdVal,
      ts: Number(t.timestamp || 0),
    });
  }
  return trades;
}

async function fetchSolanaWallet(walletRow, env, px) {
  if (!env.HELIUS_API_KEY) return { trades: [], cursor: walletRow.last_cursor, backfilled: walletRow.backfilled_to };
  const params = new URLSearchParams({ "api-key": env.HELIUS_API_KEY, limit: "100", type: "SWAP" });
  const isBackfill = !walletRow.backfilled_to && walletRow.last_cursor;
  if (isBackfill) params.set("before", walletRow.last_cursor);
  const url = `https://api.helius.xyz/v0/addresses/${encodeURIComponent(walletRow.address)}/transactions?${params.toString()}`;
  const r = await fetch(url, { headers: { "Accept": "application/json" } });
  const text = await r.text();
  let txs = null;
  try { txs = JSON.parse(text); } catch {}
  if (!Array.isArray(txs)) {
    const errStr = typeof txs?.error === "string" ? txs.error : "";
    const m = errStr.match(/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/);
    if (m && !walletRow.backfilled_to) {
      return { trades: [], cursor: m[1], backfilled: 0 };
    }
    return { trades: [], cursor: walletRow.last_cursor, backfilled: 1 };
  }
  if (txs.length === 0) {
    return { trades: [], cursor: walletRow.last_cursor, backfilled: 1 };
  }
  const trades = parseHeliusSwaps(txs, walletRow.address, px);
  const oldestTs = Number(txs[txs.length - 1]?.timestamp || 0);
  const oldestSig = txs[txs.length - 1]?.signature || null;
  const cutoff30d = Math.floor(Date.now() / 1000) - 30 * 86400;
  const doneBackfill = txs.length < 50 || (oldestTs > 0 && oldestTs <= cutoff30d);
  return {
    trades,
    cursor: doneBackfill ? (txs[0]?.signature || walletRow.last_cursor) : oldestSig,
    backfilled: doneBackfill ? 1 : 0,
  };
}

// ---------- EVM trade parser (Alchemy dual-direction asset transfers for Base & BNB) ----------
function parseAlchemyTransfers(transfers, chain, wallet, px) {
  const wLower = wallet.toLowerCase();
  const nativeSym = chain === "base" ? "ETH" : "BNB";
  const byTx = new Map();
  for (const tr of transfers) {
    const hash = (tr.hash || "").toLowerCase();
    if (!hash) continue;
    const val = Number(tr.value || 0);
    if (!val || !isFinite(val)) continue;
    const cat = tr.category || "";
    const rawAddr = (tr.rawContract?.address || "").toLowerCase();
    const isNative = cat === "external";
    const addr = isNative ? "native" : rawAddr;
    const isQuote = isNative || Boolean(QUOTES_EVM[rawAddr]);
    const sym = isNative ? nativeSym : (QUOTES_EVM[rawAddr] || (tr.asset || "").trim() || null);
    const dir = (tr.from || "").toLowerCase() === wLower ? "out" : "in";
    const ts = tr.metadata?.blockTimestamp ? Math.floor(Date.parse(tr.metadata.blockTimestamp) / 1000) : 0;
    if (!byTx.has(hash)) byTx.set(hash, { ts, ins: [], outs: [] });
    const g = byTx.get(hash);
    if (ts && !g.ts) g.ts = ts;
    const leg = { addr, sym, val, isQuote };
    if (dir === "in") g.ins.push(leg);
    else g.outs.push(leg);
  }

  const trades = [];
  for (const [hash, g] of byTx.entries()) {
    if (!g.ins.length || !g.outs.length) continue;
    const nonQuoteIn = g.ins.filter(x => !x.isQuote);
    const nonQuoteOut = g.outs.filter(x => !x.isQuote);
    const quoteIn = g.ins.filter(x => x.isQuote);
    const quoteOut = g.outs.filter(x => x.isQuote);
    let side = null, tok = null, q = null;
    if (nonQuoteIn.length && quoteOut.length && !nonQuoteOut.length) {
      side = "buy"; tok = nonQuoteIn[0]; q = quoteOut[0];
    } else if (nonQuoteOut.length && quoteIn.length && !nonQuoteIn.length) {
      side = "sell"; tok = nonQuoteOut[0]; q = quoteIn[0];
    } else {
      continue;
    }
    const qSym = q.sym;
    const usdVal = Number((q.val * quoteUsdPrice(qSym, px)).toFixed(2));
    trades.push({
      chain,
      tx_sig: hash,
      wallet: wLower,
      side,
      token_address: tok.addr,
      token_symbol: tok.sym,
      token_amount: tok.val,
      quote_symbol: qSym,
      quote_amount: q.val,
      usd_value: usdVal,
      ts: g.ts,
    });
  }
  return trades;
}

async function fetchEvmWallet(walletRow, env, px) {
  const key = env.ALCHEMY_API_KEY_PREMIUM || env.ALCHEMY_API_KEY;
  if (!key) return { trades: [], cursor: walletRow.last_cursor, backfilled: 1 };
  const host = walletRow.chain === "base" ? "base-mainnet" : "bnb-mainnet";
  const url = `https://${host}.g.alchemy.com/v2/${encodeURIComponent(key)}`;
  try {
    const [rFrom, rTo] = await Promise.all([
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers",
          params: [{ fromAddress: walletRow.address, category: ["external", "erc20"], maxCount: "0x100", order: "desc", withMetadata: true }]
        })
      }),
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 2, method: "alchemy_getAssetTransfers",
          params: [{ toAddress: walletRow.address, category: ["external", "erc20"], maxCount: "0x100", order: "desc", withMetadata: true }]
        })
      }),
    ]);
    if (!rFrom.ok || !rTo.ok) return { trades: [], cursor: walletRow.last_cursor, backfilled: 1 };
    const [jFrom, jTo] = await Promise.all([rFrom.json(), rTo.json()]);
    const all = [...(jFrom.result?.transfers || []), ...(jTo.result?.transfers || [])];
    const trades = parseAlchemyTransfers(all, walletRow.chain, walletRow.address, px);
    return { trades, cursor: all[0]?.blockNum || walletRow.last_cursor, backfilled: 1 };
  } catch {
    return { trades: [], cursor: walletRow.last_cursor, backfilled: 1 };
  }
}

// Resolve unknown Solana token symbols in one batch via DexScreener
async function resolveSolanaSymbols(trades) {
  const mints = [...new Set(trades.filter(t => t.chain === "solana" && !t.token_symbol && t.token_address).map(t => t.token_address))].slice(0, 30);
  if (mints.length === 0) return;
  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mints.join(",")}`, {
      headers: { "Accept": "application/json", "User-Agent": "CopyLive-Collector/1.0" }
    });
    if (!r.ok) return;
    const pairs = await r.json();
    if (!Array.isArray(pairs)) return;
    const symMap = new Map();
    for (const p of pairs) {
      if (p.baseToken?.address && p.baseToken?.symbol && !symMap.has(p.baseToken.address)) {
        symMap.set(p.baseToken.address, p.baseToken.symbol);
      }
    }
    for (const t of trades) {
      if (t.chain === "solana" && !t.token_symbol && symMap.has(t.token_address)) {
        t.token_symbol = symMap.get(t.token_address);
      }
    }
  } catch {}
}

// Recompute pnl_daily for one streamer from their full trade history in D1
async function recomputePnlDaily(env, streamerId) {
  const { results: trades } = await env.DB.prepare(
    "SELECT chain, side, token_address, token_amount, usd_value, ts FROM trades WHERE streamer_id = ? ORDER BY ts ASC, id ASC"
  ).bind(streamerId).all();

  const pos = new Map(); // key: chain:token -> { qty, cost }
  const daily = new Map(); // key: day|chain -> stats

  function getBucket(day, chain) {
    const k = `${day}|${chain}`;
    if (!daily.has(k)) {
      daily.set(k, { day, chain, buy_usd: 0, sell_usd: 0, realized_pnl_usd: 0, volume_usd: 0, trades_count: 0, buys_count: 0, sells_count: 0, wins: 0, losses: 0 });
    }
    return daily.get(k);
  }

  for (const t of trades) {
    const day = dayKey(t.ts);
    const b = getBucket(day, t.chain);
    const usd = Number(t.usd_value || 0);
    const amt = Number(t.token_amount || 0);
    const pk = `${t.chain}:${t.token_address.toLowerCase()}`;
    b.trades_count++;
    b.volume_usd += usd;

    if (t.side === "buy") {
      b.buys_count++;
      b.buy_usd += usd;
      const p = pos.get(pk) || { qty: 0, cost: 0 };
      p.qty += amt;
      p.cost += usd;
      pos.set(pk, p);
    } else if (t.side === "sell") {
      b.sells_count++;
      b.sell_usd += usd;
      const p = pos.get(pk);
      if (p && p.qty > 0 && amt > 0) {
        const sold = Math.min(amt, p.qty);
        const avgCost = p.cost / p.qty;
        const proceeds = usd * (sold / amt);
        const costBasis = avgCost * sold;
        const pnl = proceeds - costBasis;
        b.realized_pnl_usd += pnl;
        if (pnl > 0.01) b.wins++;
        else if (pnl < -0.01) b.losses++;
        p.qty -= sold;
        p.cost -= costBasis;
        if (p.qty <= 1e-12) pos.set(pk, { qty: 0, cost: 0 });
        else pos.set(pk, p);
      }
    }
  }

  const stmts = [env.DB.prepare("DELETE FROM pnl_daily WHERE streamer_id = ?").bind(streamerId)];
  for (const b of daily.values()) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO pnl_daily (streamer_id, day, chain, buy_usd, sell_usd, realized_pnl_usd, volume_usd, trades_count, buys_count, sells_count, wins, losses)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        streamerId, b.day, b.chain,
        Number(b.buy_usd.toFixed(2)),
        Number(b.sell_usd.toFixed(2)),
        Number(b.realized_pnl_usd.toFixed(2)),
        Number(b.volume_usd.toFixed(2)),
        b.trades_count, b.buys_count, b.sells_count, b.wins, b.losses
      )
    );
  }
  // D1 batch limit is generous, chunk by 50
  for (let i = 0; i < stmts.length; i += 50) {
    await env.DB.batch(stmts.slice(i, i + 50));
  }
}

async function collectTradesBatch(env, { batchSize = 12, onlyStreamer = null } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const px = await getPrices(env);

  let wallets = [];
  if (onlyStreamer) {
    const r = await env.DB.prepare(
      "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id WHERE w.streamer_id = ? LIMIT ?"
    ).bind(onlyStreamer, batchSize).all();
    wallets = r.results || [];
  } else {
    // Prioritize unbackfilled wallets, then live streamers, then oldest last_polled_at
    const r = await env.DB.prepare(
      `SELECT w.*, s.is_live, s.live_started_at
       FROM wallets w
       JOIN streamers s ON s.id = w.streamer_id
       WHERE s.active = 1
       ORDER BY (CASE WHEN w.backfilled_to = 0 THEN 0 ELSE 1 END) ASC,
                (CASE WHEN s.is_live = 1 AND w.last_polled_at < ? THEN 0 ELSE 1 END) ASC,
                w.last_polled_at ASC
       LIMIT ?`
    ).bind(now - 180, batchSize).all();
    wallets = r.results || [];
  }

  const allTrades = [];
  const walletUpdates = [];
  const touchedStreamers = new Set();

  // Process wallets in parallel (max 6 concurrent)
  for (let i = 0; i < wallets.length; i += 6) {
    const chunk = wallets.slice(i, i + 6);
    const results = await Promise.all(chunk.map(async (w) => {
      const res = w.chain === "solana"
        ? await fetchSolanaWallet(w, env, px)
        : await fetchEvmWallet(w, env, px);
      return { w, res };
    }));
    for (const { w, res } of results) {
      for (const t of res.trades) {
        const duringLive = (w.is_live && w.live_started_at && t.ts >= w.live_started_at - 300) ? 1 : 0;
        allTrades.push({ ...t, streamer_id: w.streamer_id, during_live: duringLive });
        touchedStreamers.add(w.streamer_id);
      }
      walletUpdates.push({ id: w.id, cursor: res.cursor, backfilled: res.backfilled });
    }
  }

  // Enrich Solana symbols in 1 DexScreener batch call
  await resolveSolanaSymbols(allTrades);

  // Upsert trades into D1
  const tradeStmts = allTrades.map(t =>
    env.DB.prepare(
      `INSERT INTO trades (chain, tx_sig, streamer_id, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(chain, tx_sig) DO UPDATE SET
         token_symbol = COALESCE(excluded.token_symbol, trades.token_symbol),
         usd_value = CASE WHEN trades.usd_value = 0 THEN excluded.usd_value ELSE trades.usd_value END`
    ).bind(
      t.chain, t.tx_sig, t.streamer_id, t.wallet, t.side, t.token_address,
      t.token_symbol, t.token_amount, t.quote_symbol, t.quote_amount,
      t.usd_value, t.ts, t.during_live
    )
  );
  for (let i = 0; i < tradeStmts.length; i += 50) {
    await env.DB.batch(tradeStmts.slice(i, i + 50));
  }

  // Update wallet cursors
  if (walletUpdates.length > 0) {
    await env.DB.batch(walletUpdates.map(u =>
      env.DB.prepare("UPDATE wallets SET last_cursor = ?, backfilled_to = ?, last_polled_at = ? WHERE id = ?")
        .bind(u.cursor, u.backfilled, now, u.id)
    ));
  }

  // Recompute pnl_daily for touched streamers
  for (const sid of touchedStreamers) {
    await recomputePnlDaily(env, sid);
  }

  return { walletsPolled: wallets.length, tradesProcessed: allTrades.length, streamersUpdated: touchedStreamers.size };
}

// ---------- Public API Handlers ----------
async function handlePnlLeaderboard(url, env, req) {
  const range = url.searchParams.get("range") || "7d";
  const chain = url.searchParams.get("chain") || "all";
  const now = Math.floor(Date.now() / 1000);
  const since = rangeToSince(range, now);
  const sinceDay = since > 0 ? dayKey(since) : "1970-01-01";

  let sql, params;
  if (chain !== "all" && ["solana", "base", "bnb"].includes(chain)) {
    sql = `
      SELECT s.id, s.name, s.x_handle, s.platform, s.chains_json, s.avatar_url, s.is_live, s.viewers,
        COALESCE(SUM(p.realized_pnl_usd), 0) AS realized_pnl_usd,
        COALESCE(SUM(p.volume_usd), 0) AS volume_usd,
        COALESCE(SUM(p.buy_usd), 0) AS buy_usd,
        COALESCE(SUM(p.sell_usd), 0) AS sell_usd,
        COALESCE(SUM(p.trades_count), 0) AS trades,
        COALESCE(SUM(p.buys_count), 0) AS buys,
        COALESCE(SUM(p.sells_count), 0) AS sells,
        COALESCE(SUM(p.wins), 0) AS wins,
        COALESCE(SUM(p.losses), 0) AS losses,
        (SELECT MAX(t.ts) FROM trades t WHERE t.streamer_id = s.id AND t.chain = ?) AS last_trade_at
      FROM streamers s
      LEFT JOIN pnl_daily p ON p.streamer_id = s.id AND p.day >= ? AND p.chain = ?
      WHERE s.active = 1
      GROUP BY s.id
      HAVING trades > 0 OR s.is_live = 1
      ORDER BY realized_pnl_usd DESC, volume_usd DESC
    `;
    params = [chain, sinceDay, chain];
  } else {
    sql = `
      SELECT s.id, s.name, s.x_handle, s.platform, s.chains_json, s.avatar_url, s.is_live, s.viewers,
        COALESCE(SUM(p.realized_pnl_usd), 0) AS realized_pnl_usd,
        COALESCE(SUM(p.volume_usd), 0) AS volume_usd,
        COALESCE(SUM(p.buy_usd), 0) AS buy_usd,
        COALESCE(SUM(p.sell_usd), 0) AS sell_usd,
        COALESCE(SUM(p.trades_count), 0) AS trades,
        COALESCE(SUM(p.buys_count), 0) AS buys,
        COALESCE(SUM(p.sells_count), 0) AS sells,
        COALESCE(SUM(p.wins), 0) AS wins,
        COALESCE(SUM(p.losses), 0) AS losses,
        (SELECT MAX(t.ts) FROM trades t WHERE t.streamer_id = s.id) AS last_trade_at
      FROM streamers s
      LEFT JOIN pnl_daily p ON p.streamer_id = s.id AND p.day >= ?
      WHERE s.active = 1
      GROUP BY s.id
      HAVING trades > 0 OR s.is_live = 1
      ORDER BY realized_pnl_usd DESC, volume_usd DESC
    `;
    params = [sinceDay];
  }

  const { results } = await env.DB.prepare(sql).bind(...params).all();
  const rows = results.map(r => {
    const decided = (r.wins || 0) + (r.losses || 0);
    let chains = [];
    try { chains = JSON.parse(r.chains_json || "[]"); } catch {}
    return {
      id: r.id,
      name: r.name,
      x: r.x_handle || "",
      platform: r.platform,
      chains,
      avatar: r.avatar_url || null,
      isLive: Boolean(r.is_live),
      viewers: r.viewers,
      realizedPnlUsd: Number((r.realized_pnl_usd || 0).toFixed(2)),
      volumeUsd: Number((r.volume_usd || 0).toFixed(2)),
      buyUsd: Number((r.buy_usd || 0).toFixed(2)),
      sellUsd: Number((r.sell_usd || 0).toFixed(2)),
      trades: r.trades || 0,
      buys: r.buys || 0,
      sells: r.sells || 0,
      wins: r.wins || 0,
      losses: r.losses || 0,
      winRate: decided > 0 ? Math.round((r.wins / decided) * 100) : null,
      lastTradeAt: r.last_trade_at || null,
    };
  });

  return jsonRes({ range, chain, updatedAt: now, count: rows.length, pnl: rows }, req, 200, 30);
}

async function handleStreamerPnl(streamerId, url, env, req) {
  const range = url.searchParams.get("range") || "all";
  const now = Math.floor(Date.now() / 1000);
  const since = rangeToSince(range, now);
  const sinceDay = since > 0 ? dayKey(since) : "1970-01-01";

  const streamer = await env.DB.prepare("SELECT id, name, x_handle, platform, chains_json, avatar_url, is_live, viewers FROM streamers WHERE id = ?").bind(streamerId).first();
  if (!streamer) return jsonRes({ error: "streamer_not_found" }, req, 404);

  const { results: days } = await env.DB.prepare(
    `SELECT day,
      SUM(realized_pnl_usd) AS pnl_usd,
      SUM(volume_usd) AS volume_usd,
      SUM(buy_usd) AS buy_usd,
      SUM(sell_usd) AS sell_usd,
      SUM(trades_count) AS trades,
      SUM(wins) AS wins,
      SUM(losses) AS losses
    FROM pnl_daily
    WHERE streamer_id = ? AND day >= ?
    GROUP BY day
    ORDER BY day ASC`
  ).bind(streamerId, sinceDay).all();

  let cumPnl = 0;
  let totalVol = 0, totalTrades = 0, totalWins = 0, totalLosses = 0;
  const series = days.map(d => {
    const p = Number((d.pnl_usd || 0).toFixed(2));
    cumPnl = Number((cumPnl + p).toFixed(2));
    totalVol += Number(d.volume_usd || 0);
    totalTrades += Number(d.trades || 0);
    totalWins += Number(d.wins || 0);
    totalLosses += Number(d.losses || 0);
    return {
      day: d.day,
      pnlUsd: p,
      cumPnlUsd: cumPnl,
      volumeUsd: Number((d.volume_usd || 0).toFixed(2)),
      trades: d.trades || 0,
    };
  });

  const decided = totalWins + totalLosses;
  return jsonRes({
    streamer: { id: streamer.id, name: streamer.name, x: streamer.x_handle || "", platform: streamer.platform, isLive: Boolean(streamer.is_live) },
    range,
    summary: {
      realizedPnlUsd: cumPnl,
      volumeUsd: Number(totalVol.toFixed(2)),
      trades: totalTrades,
      wins: totalWins,
      losses: totalLosses,
      winRate: decided > 0 ? Math.round((totalWins / decided) * 100) : null,
    },
    series,
  }, req, 200, 30);
}

async function handleStreamerTrades(streamerId, url, env, req) {
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10) || 50));
  const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
  const chain = url.searchParams.get("chain") || "all";

  let countSql = "SELECT COUNT(*) AS c FROM trades WHERE streamer_id = ?";
  let listSql = "SELECT chain, tx_sig, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live FROM trades WHERE streamer_id = ?";
  const cParams = [streamerId];
  const lParams = [streamerId];

  if (chain !== "all" && ["solana", "base", "bnb"].includes(chain)) {
    countSql += " AND chain = ?";
    listSql += " AND chain = ?";
    cParams.push(chain);
    lParams.push(chain);
  }
  listSql += " ORDER BY ts DESC LIMIT ? OFFSET ?";
  lParams.push(limit, offset);

  const [cntRow, listRes] = await Promise.all([
    env.DB.prepare(countSql).bind(...cParams).first(),
    env.DB.prepare(listSql).bind(...lParams).all(),
  ]);

  return jsonRes({
    streamerId,
    total: cntRow?.c || 0,
    limit,
    offset,
    trades: (listRes.results || []).map(t => ({
      chain: t.chain,
      tx: t.tx_sig,
      wallet: t.wallet,
      side: t.side,
      tokenAddress: t.token_address,
      tokenSymbol: t.token_symbol,
      tokenAmount: t.token_amount,
      quoteSymbol: t.quote_symbol,
      quoteAmount: t.quote_amount,
      usdValue: t.usd_value,
      ts: t.ts,
      duringLive: Boolean(t.during_live),
    })),
  }, req, 200, 15);
}

async function handleStreamerStreams(streamerId, url, env, req) {
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "25", 10) || 25));
  const { results } = await env.DB.prepare(
    `SELECT ss.id, ss.platform, ss.channel, ss.title, ss.started_at, ss.ended_at, ss.peak_viewers, ss.last_seen_at,
      (SELECT COUNT(*) FROM trades t WHERE t.streamer_id = ss.streamer_id AND t.ts >= ss.started_at - 300 AND t.ts <= COALESCE(ss.ended_at, ss.last_seen_at) + 300) AS trades_during
    FROM stream_sessions ss
    WHERE ss.streamer_id = ?
    ORDER BY ss.started_at DESC
    LIMIT ?`
  ).bind(streamerId, limit).all();

  const now = Math.floor(Date.now() / 1000);
  return jsonRes({
    streamerId,
    sessions: results.map(s => {
      const endTs = s.ended_at || now;
      return {
        id: s.id,
        platform: s.platform,
        channel: s.channel,
        title: s.title || "",
        startedAt: s.started_at,
        endedAt: s.ended_at,
        isLive: s.ended_at === null,
        durationSec: Math.max(0, endTs - s.started_at),
        peakViewers: s.peak_viewers || 0,
        tradesDuring: s.trades_during || 0,
      };
    }),
  }, req, 200, 30);
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function handleSubmission(req, env) {
  let body;
  try { body = await req.json(); } catch { return jsonRes({ error: "invalid_json" }, req, 400); }

  // Honeypot field: silently succeed for bots
  if (body.website && String(body.website).trim() !== "") {
    return jsonRes({ ok: true, id: 0 }, req, 200);
  }

  const name = String(body.name || "").trim().slice(0, 80);
  const platform = String(body.platform || "").trim().toLowerCase();
  const channelUrl = String(body.channel_url || "").trim().slice(0, 300);
  const xHandle = String(body.x_handle || "").trim().replace(/^@/, "").slice(0, 60);
  const evidenceUrl = String(body.evidence_url || "").trim().slice(0, 300);
  const notes = String(body.notes || "").trim().slice(0, 500);
  const rawWallets = Array.isArray(body.wallets) ? body.wallets : [];

  if (!name || name.length < 2) return jsonRes({ error: "Display name is required" }, req, 400);
  if (!["twitch", "kick", "spark", "youtube"].includes(platform)) return jsonRes({ error: "Select a valid streaming platform" }, req, 400);
  if (!channelUrl || !/^https?:\/\//i.test(channelUrl)) return jsonRes({ error: "Valid channel URL is required" }, req, 400);

  const wallets = [];
  for (const w of rawWallets.slice(0, 6)) {
    const chain = String(w?.chain || "").toLowerCase();
    const address = String(w?.address || "").trim();
    if (!["solana", "base", "bnb"].includes(chain)) continue;
    if (chain === "solana" && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) continue;
    if ((chain === "base" || chain === "bnb") && !/^0x[a-fA-F0-9]{40}$/.test(address)) continue;
    wallets.push({ chain, address });
  }
  if (wallets.length === 0) return jsonRes({ error: "At least one valid Solana, Base, or BNB wallet address is required" }, req, 400);

  // Per-IP rate limit: max 5 submissions per hour
  const ip = req.headers.get("CF-Connecting-IP") || req.headers.get("X-Forwarded-For") || "unknown";
  const ipHash = (await sha256Hex("copylive:" + ip)).slice(0, 24);
  const now = Math.floor(Date.now() / 1000);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE ip_hash = ? AND created_at >= ?")
    .bind(ipHash, now - 3600).first();
  if ((recent?.c || 0) >= 5) {
    return jsonRes({ error: "Too many submissions from this network. Please try again later." }, req, 429);
  }

  const ins = await env.DB.prepare(
    "INSERT INTO submissions (name, platform, channel_url, x_handle, wallets_json, evidence_url, notes, ip_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)"
  ).bind(name, platform, channelUrl, xHandle, JSON.stringify(wallets), evidenceUrl, notes, ipHash, now).run();

  return jsonRes({ ok: true, id: ins.meta?.last_row_id || 0 }, req, 201);
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/" || path === "/api/health") {
        const counts = await env.DB.prepare(
          `SELECT
            (SELECT COUNT(*) FROM streamers) AS streamers,
            (SELECT COUNT(*) FROM wallets) AS wallets,
            (SELECT COUNT(*) FROM trades) AS trades,
            (SELECT COUNT(*) FROM stream_sessions) AS sessions,
            (SELECT COUNT(*) FROM pnl_daily) AS pnl_daily,
            (SELECT COUNT(*) FROM submissions) AS submissions`
        ).first();
        return jsonRes({ ok: true, service: "copylive-collector", db: "copylive", counts }, req, 200, 10);
      }

      if (path === "/api/pnl" && req.method === "GET") {
        return handlePnlLeaderboard(url, env, req);
      }

      const mPnl = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/pnl$/);
      if (mPnl && req.method === "GET") {
        return handleStreamerPnl(mPnl[1], url, env, req);
      }

      const mTrades = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/trades$/);
      if (mTrades && req.method === "GET") {
        return handleStreamerTrades(mTrades[1], url, env, req);
      }

      const mStreams = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/streams$/);
      if (mStreams && req.method === "GET") {
        return handleStreamerStreams(mStreams[1], url, env, req);
      }

      if (path === "/api/submissions" && req.method === "POST") {
        return handleSubmission(req, env);
      }

      if (path === "/api/collect" && req.method === "POST") {
        const onlyStreamer = url.searchParams.get("streamer") || null;
        const batchSize = Math.min(20, Math.max(1, parseInt(url.searchParams.get("batch") || "12", 10) || 12));
        const doLive = url.searchParams.get("live") === "1";
        const out = {};
        if (doLive) out.live = await collectLiveStatus(env);
        out.trades = await collectTradesBatch(env, { batchSize, onlyStreamer });
        return jsonRes({ ok: true, ...out }, req);
      }

      return jsonRes({ error: "not_found" }, req, 404);
    } catch (err) {
      return jsonRes({ error: "internal_error", detail: String(err?.message || err) }, req, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await collectLiveStatus(env);
      await collectTradesBatch(env, { batchSize: 12 });
    })());
  },
};
