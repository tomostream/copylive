/**
 * D1 database helpers: daily PnL rollup and batched wallet trade ingestion.
 */
import { dayKey } from "./constants.js";
import { getPrices } from "./prices.js";
import { fetchSolanaWallet } from "./collectors/solana.js";
import { resolveTokenMeta } from "./collectors/meta.js";
import { fetchEvmWallet } from "./collectors/evm.js";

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
export async function collectAllWallets(env, { budgetMs = 100000, backfillOnly = false } = {}) {
  const start = Date.now();
  const rows = await env.DB.prepare(
    "SELECT w.*, s.is_live, s.live_started_at FROM wallets w JOIN streamers s ON s.id = w.streamer_id " +
      "WHERE s.active = 1 ORDER BY " +
      "(CASE WHEN w.backfilled_to = 0 OR (w.chain = 'solana' AND (w.last_cursor IS NULL OR w.last_cursor NOT LIKE 'sol2|%')) THEN 0 ELSE 1 END), " +
      "s.is_live DESC, w.last_polled_at ASC"
  ).all();
  let wallets = rows.results || [];
  if (backfillOnly) {
    wallets = wallets.filter(
      (w) => !w.backfilled_to || (w.chain === "solana" && !String(w.last_cursor || "").startsWith("sol2|"))
    );
  }
  // Keep Solana separate so its concurrency can stay within the Helius rate limit.
  const solChunks = [];
  const evmChunks = [];
  const sol = wallets.filter((w) => w.chain === "solana");
  const evm = wallets.filter((w) => w.chain !== "solana");
  for (let i = 0; i < sol.length; i += 8) solChunks.push(sol.slice(i, i + 8));
  for (let i = 0; i < evm.length; i += 8) evmChunks.push(evm.slice(i, i + 8));
  let polled = 0,
    processed = 0;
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
        } else {
          px = px || (await getPrices(env));
          r = await collectWallets(env, chunk, px, Math.floor(Date.now() / 1000));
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
  for (const t of pending) {
    const old = existing.get(t.chain + "|" + t.tx_sig);
    if (old && !t.token_symbol) continue;
    if (!old) touchedStreamers.add(t.streamer_id);
    tradeStmts.push(
      env.DB.prepare(
        "INSERT INTO trades (chain, tx_sig, streamer_id, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(chain, tx_sig) DO UPDATE SET token_symbol = COALESCE(excluded.token_symbol, trades.token_symbol), " +
          "usd_value = CASE WHEN trades.usd_value = 0 THEN excluded.usd_value ELSE trades.usd_value END"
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
  for (let i = 0; i < tradeStmts.length; i += 50) {
    await env.DB.batch(tradeStmts.slice(i, i + 50));
  }

  if (walletUpdates.length > 0) {
    await env.DB.batch(
      walletUpdates.map((u) =>
        // Do not let an overlapping older collection overwrite a newer result.
        env.DB.prepare(
          "UPDATE wallets SET last_cursor = ?, backfilled_to = ?, last_polled_at = ? " +
            "WHERE id = ? AND last_polled_at = ? AND coalesce(last_cursor, '') = ?"
        ).bind(u.cursor, u.backfilled, u.polled, u.id, u.previousPolled, u.previousCursor)
      )
    );
  }

  for (const sid of touchedStreamers) {
    await recomputePnlDaily(env, sid);
  }

  return {
    walletsPolled: wallets.length,
    tradesProcessed: allTrades.length,
    streamersUpdated: touchedStreamers.size,
  };
}
