/**
 * D1 database helpers: daily PnL rollup and batched wallet trade ingestion.
 */
import { dayKey } from "./constants.js";
import { getPrices } from "./prices.js";
import { fetchSolanaWallet } from "./collectors/solana.js";
import { resolveTokenMeta } from "./collectors/meta.js";
import { fetchEvmWallet } from "./collectors/evm.js";
import { cacheGet, cachePut, tryWrite, writesBlocked } from "./state.js";

// Cross-colo mirror of recent trades (Cache API is per-colo). One KV value, written at most every 3 minutes
// and only while D1 writes are blocked, so overview/feeds in other colos still see current trades.
const mirrorBuf = {};
let mirrorFlushedAt = 0;
async function flushMirror(env, trades) {
  if (!env.STATE || Date.now() - mirrorFlushedAt < 180000) return;
  const grouped = {};
  for (const t of trades || []) (grouped[t.streamer_id] ||= []).push(t);
  for (const sid of Object.keys(grouped)) {
    grouped[sid].sort((a, b) => Number(b.ts) - Number(a.ts));
    mirrorBuf[sid] = { at: Math.floor(Date.now() / 1000), trades: grouped[sid].slice(0, 60) };
  }
  try {
    const hb = await readHeartbeat(env);
    if (hb && Date.now() / 1000 - hb < 600) return;
    mirrorFlushedAt = Date.now();
    const prev = (await env.STATE.get("live_mirror", "json")) || {};
    const next = { ...prev, ...mirrorBuf };
    const cutoff = Date.now() / 1000 - 6 * 3600;
    for (const k of Object.keys(next)) if (Number(next[k].at || 0) < cutoff) delete next[k];
    await env.STATE.put("live_mirror", JSON.stringify(next));
  } catch (e) {
    console.error("mirror failed", e?.message || String(e));
  }
}
export async function readMirror(env) {
  if (!env.STATE) return {};
  try {
    return (await env.STATE.get("live_mirror", "json")) || {};
  } catch {
    return {};
  }
}
import streamerSeed from "../../data/streamers.json";

export async function recomputePnlDaily(env, streamerId) {
  const { results: trades } = await env.DB.prepare(
    "SELECT chain, side, token_address, token_amount, usd_value, ts FROM trades WHERE streamer_id = ? ORDER BY ts ASC, id ASC"
  )
    .bind(streamerId)
    .all();

  const pos = new Map(); // key: chain:token -> { qty, cost }
  const daily = new Map(); // key: day|chain -> stats

  function getBucket(day, chain) {
    const k = `${day}|${chain}`;
    if (!daily.has(k)) {
      daily.set(k, {
        day,
        chain,
        buy_usd: 0,
        sell_usd: 0,
        realized_pnl_usd: 0,
        volume_usd: 0,
        trades_count: 0,
        buys_count: 0,
        sells_count: 0,
        wins: 0,
        losses: 0,
      });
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
        streamerId,
        b.day,
        b.chain,
        Number(b.buy_usd.toFixed(2)),
        Number(b.sell_usd.toFixed(2)),
        Number(b.realized_pnl_usd.toFixed(2)),
        Number(b.volume_usd.toFixed(2)),
        b.trades_count,
        b.buys_count,
        b.sells_count,
        b.wins,
        b.losses
      )
    );
  }
  // D1 batch limit is generous, chunk by 50
  for (let i = 0; i < stmts.length; i += 50) {
    await env.DB.batch(stmts.slice(i, i + 50));
  }
}

export async function collectTradesBatch(env, { batchSize = 24, onlyStreamer = null } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const px = await getPrices(env);

  let wallets = [];
  if (onlyStreamer) {
    const r = await env.DB.prepare(
      "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id WHERE w.streamer_id = ? LIMIT ?"
    )
      .bind(onlyStreamer, batchSize)
      .all();
    wallets = r.results || [];
  } else {
    // Prioritize wallets that still need the current backfill, then live streamers, then oldest poll.
    const r = await env.DB.prepare(
      "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id " +
        "WHERE s.active = 1 " +
        "ORDER BY (CASE WHEN w.backfilled_to = 0 THEN 0 ELSE 1 END) ASC, " +
        "(CASE WHEN (s.is_live = 1 OR s.platform = 'spark') AND w.last_polled_at < ? THEN 0 ELSE 1 END) ASC, " +
        "w.last_polled_at ASC LIMIT ?"
    )
      .bind(now - 90, batchSize)
      .all();
    wallets = r.results || [];
  }
  return collectWallets(env, wallets, px, now);
}

export async function internalCollectorToken(env) {
  const data = new TextEncoder().encode("copylive-internal-collector:" + String(env.HELIUS_API_KEY || ""));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function collectWalletIds(env, ids) {
  const clean = [...new Set(ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 16);
  if (!clean.length) return { walletsPolled: 0, tradesProcessed: 0 };
  const r = await env.DB.prepare(
    "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id " +
      "WHERE w.id IN (" +
      clean.map(() => "?").join(",") +
      ")"
  )
    .bind(...clean)
    .all();
  const px = await getPrices(env);
  return collectWallets(env, r.results || [], px, Math.floor(Date.now() / 1000));
}

/** Collect every active wallet, live streamers first, within a time budget. */
export async function collectAllWallets(env, { budgetMs = 100000, backfillOnly = false, liveIds = null } = {}) {
  const opts = { liveIds };
  const start = Date.now();
  // Only streamers who are live now, or whose stream ended within the last 15 hours.
  // Everyone else is refreshed on demand when a visitor opens their feed.
  const since = Math.floor(Date.now() / 1000) - 15 * 3600;
  const liveList = Array.isArray(liveIds) ? liveIds : [];
  const rows = await env.DB.prepare(
    "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id " +
      "WHERE s.active = 1 AND (s.is_live = 1 OR s.last_live_at >= ? OR s.id IN (SELECT streamer_id FROM stream_sessions WHERE ended_at >= ?)" +
      (liveList.length ? " OR s.id IN (" + liveIds.map(() => "?").join(",") + ")" : "") +
      ") ORDER BY s.is_live DESC, w.last_polled_at ASC"
  )
    .bind(since, since, ...liveList)
    .all();
  let wallets = rows.results || [];
  // No repeated backfills: stored history is kept, new wallets get one bounded recent window.
  if (backfillOnly) wallets = [];
  // Keep Solana separate so its concurrency can stay within the Helius rate limit.
  const solChunks = [];
  const evmChunks = [];
  const sol = wallets.filter((w) => w.chain === "solana");
  const evm = wallets.filter((w) => w.chain !== "solana");
  for (let i = 0; i < sol.length; i += 8) solChunks.push(sol.slice(i, i + 8));
  for (let i = 0; i < evm.length; i += 8) evmChunks.push(evm.slice(i, i + 8));
  let polled = 0,
    processed = 0;
  const mirrorAll = [];
  const errors = [];
  const token = env.COLLECTOR ? await internalCollectorToken(env) : "";
  let px = null;
  const run = async (queue) => {
    while (queue.length && Date.now() - start < budgetMs) {
      const chunk = queue.shift();
      try {
        let r;
        if (env.COLLECTOR) {
          // Each group runs in its own invocation, with a separate subrequest and CPU budget.
          const res = await env.COLLECTOR.fetch("https://collector.internal/api/collect-shard", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Collector-Token": token },
            body: JSON.stringify({ ids: chunk.map((w) => w.id) }),
          });
          r = await res.json();
          if (!res.ok || r.error) throw new Error(r.detail || r.error || "Collector shard failed");
          for (const t of r.trades || []) mirrorAll.push(t);
        } else {
          px = px || (await getPrices(env));
          r = await collectWallets(env, chunk, px, Math.floor(Date.now() / 1000));
          for (const t of r.trades || []) mirrorAll.push(t);
        }
        polled += r.walletsPolled || 0;
        processed += r.tradesProcessed || 0;
      } catch (e) {
        errors.push(String(e?.message || e));
        console.error("Collection group failed", e?.message || String(e));
      }
    }
  };
  await Promise.all([
    ...Array.from({ length: 3 }, () => run(solChunks)),
    ...Array.from({ length: 3 }, () => run(evmChunks)),
  ]);
  await flushMirror(env, mirrorAll);
  return { walletsPolled: polled, tradesProcessed: processed, totalWallets: wallets.length, errors };
}

async function collectWallets(env, wallets, px, _now) {
  if (!wallets.length) return { walletsPolled: 0, tradesProcessed: 0, streamersUpdated: 0 };
  const streamerIds = [...new Set(wallets.map((w) => w.streamer_id))];
  const existing = new Map();
  for (let i = 0; i < streamerIds.length; i += 90) {
    const part = streamerIds.slice(i, i + 90);
    const r = await env.DB.prepare(
      "SELECT chain, tx_sig, streamer_id, wallet, token_symbol FROM trades WHERE streamer_id IN (" +
        part.map(() => "?").join(",") +
        ")"
    )
      .bind(...part)
      .all();
    for (const t of r.results || []) existing.set(t.chain + "|" + t.tx_sig, t);
  }
  const counts = new Map();
  for (const t of existing.values()) {
    const k = t.streamer_id + "|" + t.chain + "|" + String(t.wallet).toLowerCase();
    counts.set(k, (counts.get(k) || 0) + 1);
  }

  const allTrades = [];
  const walletUpdates = [];
  const touchedStreamers = new Set();

  const results = [];
  // Solana requests share a tight provider limit; EVM wallets can run with more parallelism.
  const runQueue = async (queue, parallel) => {
    let index = 0;
    const worker = async () => {
      while (index < queue.length) {
        const w = queue[index++];
        try {
          w.trade_count = counts.get(w.streamer_id + "|" + w.chain + "|" + String(w.address).toLowerCase()) || 0;
          const saved = await cacheGet("cur/" + w.id);
          if (saved) {
            if (saved.cursor) w.scan_cursor = saved.cursor;
            if (saved.at) w.last_polled_at = Math.max(Number(w.last_polled_at || 0), Number(saved.at));
            if (w.chain !== "solana" && saved.cursor) w.last_cursor = saved.cursor;
          }
          const res =
            w.chain === "solana" ? await fetchSolanaWallet(w, env, px) : await fetchEvmWallet(w, env, px, existing);
          results.push({ w, res });
        } catch (e) {
          console.error("Collect failed", w.chain, e?.message || String(e));
          results.push({ w, res: { trades: [], cursor: w.last_cursor, backfilled: w.backfilled_to, failed: true } });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, worker));
  };
  await Promise.all([
    runQueue(
      wallets.filter((w) => w.chain === "solana"),
      2
    ),
    runQueue(
      wallets.filter((w) => w.chain !== "solana"),
      8
    ),
  ]);
  for (const { w, res } of results) {
    for (const t of res.trades || []) {
      const duringLive = w.is_live && w.live_started_at && t.ts >= w.live_started_at - 300 ? 1 : 0;
      allTrades.push({ ...t, streamer_id: w.streamer_id, during_live: duringLive });
    }
    walletUpdates.push({
      id: w.id,
      previousPolled: Number(w.last_polled_at || 0),
      previousCursor: String(w.last_cursor || ""),
      cursor: res.cursor,
      backfilled: res.backfilled,
      // A failed fetch must not make an old wallet look fresh.
      polled: res.failed ? Number(w.last_polled_at || 0) : Math.floor(Date.now() / 1000),
    });
  }

  const unique = new Map();
  for (const t of allTrades) {
    const k = t.chain + "|" + t.tx_sig;
    const old = existing.get(k);
    if (old && old.token_symbol) continue;
    if (!unique.has(k)) unique.set(k, t);
  }
  const pending = [...unique.values()];
  try {
    await resolveTokenMeta(env, pending);
  } catch (e) {
    console.error("Token metadata failed", e?.message || String(e));
  }

  const tradeStmts = [];
  const newByWallet = new Map();
  for (const t of pending) {
    const old = existing.get(t.chain + "|" + t.tx_sig);
    // Existing rows are never rewritten; only brand-new trades are inserted.
    if (old) continue;
    touchedStreamers.add(t.streamer_id);
    const wk = t.chain + "|" + String(t.wallet).toLowerCase();
    newByWallet.set(wk, (newByWallet.get(wk) || 0) + 1);
    tradeStmts.push(
      env.DB.prepare(
        "INSERT INTO trades (chain, tx_sig, streamer_id, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(chain, tx_sig) DO NOTHING"
      ).bind(
        t.chain,
        t.tx_sig,
        t.streamer_id,
        t.wallet,
        t.side,
        t.token_address,
        t.token_symbol,
        t.token_amount,
        t.quote_symbol,
        t.quote_amount,
        t.usd_value,
        t.ts,
        t.during_live
      )
    );
  }
  let stored = true;
  for (let i = 0; i < tradeStmts.length && stored; i += 50) {
    stored = (await tryWrite(() => env.DB.batch(tradeStmts.slice(i, i + 50)))).ok;
  }

  // Cursors and poll times go to the Cache API. D1 wallet rows change only when new trades were stored.
  const nowSec = Math.floor(Date.now() / 1000);
  const byId = new Map(results.map(({ w }) => [w.id, w]));
  const walletStmts = [];
  for (const u of walletUpdates) {
    const w = byId.get(u.id);
    const failed = !w || u.polled === u.previousPolled;
    if (!failed) await cachePut("cur/" + u.id, { cursor: u.cursor || null, at: nowSec }, 3 * 86400);
    if (!stored || !w) continue;
    const wk = w.chain + "|" + String(w.address).toLowerCase();
    if (newByWallet.get(wk)) {
      walletStmts.push(
        env.DB.prepare("UPDATE wallets SET last_cursor = ?, backfilled_to = ?, last_polled_at = ? WHERE id = ?").bind(
          u.cursor ?? null,
          u.backfilled ? 1 : Number(w.backfilled_to || 0),
          nowSec,
          u.id
        )
      );
    }
  }
  if (walletStmts.length) await tryWrite(() => env.DB.batch(walletStmts));

  // Keep the latest fetched trades per streamer in the Cache API so feeds stay current while D1 writes are blocked.
  // Always mirror the latest fetched trades per streamer into the Cache API (feeds and overview read it while D1 writes are blocked).
  const byStreamer = new Map();
  for (const t of allTrades) {
    if (!byStreamer.has(t.streamer_id)) byStreamer.set(t.streamer_id, []);
    byStreamer.get(t.streamer_id).push(t);
  }
  for (const sid of streamerIds) {
    const prev = await cacheGet("live/" + sid);
    const merged = new Map();
    for (const t of [...(byStreamer.get(sid) || []), ...((prev && prev.trades) || [])]) {
      const k = t.chain + "|" + t.tx_sig;
      if (!merged.has(k)) merged.set(k, t);
    }
    const list = [...merged.values()].sort((a, b) => Number(b.ts) - Number(a.ts)).slice(0, 120);
    await cachePut("live/" + sid, { at: nowSec, trades: list }, 6 * 3600);
  }

  // PnL is computed from stored trades on read; the daily rollup is refreshed once a day (dailyMaintenance).
  return {
    walletsPolled: wallets.length,
    tradesProcessed: allTrades.length,
    newTrades: tradeStmts.length,
    stored,
    trades: allTrades,
    streamersUpdated: touchedStreamers.size,
  };
}

/** Insert streamers/wallets present in data/streamers.json but missing in D1 (e.g. Ansem). Runs only when writes work. */
export async function syncMissingWallets(env) {
  const [{ results: have }, { results: haveS }] = await env.DB.batch([
    env.DB.prepare("SELECT chain, lower(address) AS address FROM wallets"),
    env.DB.prepare("SELECT id FROM streamers"),
  ]);
  const haveW = new Set((have || []).map((w) => w.chain + "|" + w.address));
  const haveIds = new Set((haveS || []).map((s) => s.id));
  const stmts = [];
  const added = [];
  const now = Math.floor(Date.now() / 1000);
  for (const s of streamerSeed) {
    if (!haveIds.has(s.id)) {
      stmts.push(
        env.DB.prepare(
          "INSERT OR IGNORE INTO streamers (id, name, x_handle, platform, avatar_url, chains_json, channels_json, active, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)"
        ).bind(
          s.id,
          s.name,
          s.handle || null,
          s.platform,
          s.avatar || null,
          JSON.stringify(s.chains || []),
          JSON.stringify(s.channels || []),
          now
        )
      );
    }
    for (const w of s.wallets || []) {
      const targets = w.chain === "solana" ? ["solana"] : (s.chains || []).filter((c) => c === "base" || c === "bnb");
      for (const ch of targets.length ? targets : ["base", "bnb"]) {
        const addr = ch === "solana" ? w.address : String(w.address).toLowerCase();
        if (haveW.has(ch + "|" + addr.toLowerCase())) continue;
        stmts.push(
          env.DB.prepare("INSERT OR IGNORE INTO wallets (streamer_id, chain, address) VALUES (?, ?, ?)").bind(
            s.id,
            ch,
            addr
          )
        );
        added.push(s.id + ":" + ch);
      }
    }
  }
  if (!stmts.length) return { added: [] };
  const r = await tryWrite(() => env.DB.batch(stmts));
  return { added: r.ok ? added : [], ok: r.ok };
}

/**
 * Once a day: keep roughly the latest 200 trades per wallet, but never delete trades from the last
 * 30 days so the 24h/7d/30d PnL windows stay exact. Then refresh the compact pnl_daily rollup.
 */
export async function dailyMaintenance(env) {
  const today = new Date().toISOString().slice(0, 10);
  const mark = await cacheGet("maint_day");
  if (mark && mark.day === today) return { skipped: true };
  const cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;
  const del = await tryWrite(() =>
    env.DB.prepare(
      "DELETE FROM trades WHERE ts < ? AND id IN (" +
        "SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY chain, wallet ORDER BY ts DESC, id DESC) AS rn FROM trades) WHERE rn > 200)"
    )
      .bind(cutoff)
      .run()
  );
  if (!del.ok) return { ok: false };
  const { results } = await env.DB.prepare("SELECT DISTINCT streamer_id FROM trades").all();
  for (const r of results || []) {
    if (writesBlocked()) break;
    try {
      await recomputePnlDaily(env, r.streamer_id);
    } catch (e) {
      break;
    }
  }
  await cachePut("maint_day", { day: today }, 3 * 86400);
  return { ok: true, deleted: del.result?.meta?.changes ?? null };
}

/** One heartbeat row per cron run: lets the site see whether D1 writes are working. */
export async function writeHeartbeat(env, info) {
  const now = Math.floor(Date.now() / 1000);
  return (
    await tryWrite(() =>
      env.DB.prepare(
        "INSERT INTO kv_meta (key, value, updated_at) VALUES ('collector_heartbeat', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
      )
        .bind(JSON.stringify(info || {}), now)
        .run()
    )
  ).ok;
}

export async function readHeartbeat(env) {
  try {
    const row = await env.DB.prepare("SELECT updated_at FROM kv_meta WHERE key = 'collector_heartbeat'").first();
    return row ? Number(row.updated_at) : 0;
  } catch {
    return 0;
  }
}
