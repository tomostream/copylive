/**
 * D1 database helpers: daily PnL rollup and batched wallet trade ingestion.
 */
import { dayKey } from "./constants.js";
import { getPrices } from "./prices.js";
import { fetchSolanaWallet, resolveSolanaSymbols } from "./collectors/solana.js";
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
    // Prioritize unbackfilled wallets, then live streamers, then oldest last_polled_at
    const r = await env.DB.prepare(
      `SELECT w.*, s.is_live, s.live_started_at
       FROM wallets w
       JOIN streamers s ON s.id = w.streamer_id
       WHERE s.active = 1
       ORDER BY (CASE WHEN w.backfilled_to = 0 THEN 0 ELSE 1 END) ASC,
                (CASE WHEN (s.is_live = 1 OR s.platform = 'spark') AND w.last_polled_at < ? THEN 0 ELSE 1 END) ASC,
                w.last_polled_at ASC
       LIMIT ?`
    )
      .bind(now - 180, batchSize)
      .all();
    wallets = r.results || [];
  }

  const allTrades = [];
  const walletUpdates = [];
  const touchedStreamers = new Set();

  // Process wallets in parallel (max 6 concurrent)
  for (let i = 0; i < wallets.length; i += 6) {
    const chunk = wallets.slice(i, i + 6);
    const results = await Promise.all(
      chunk.map(async (w) => {
        const res = w.chain === "solana" ? await fetchSolanaWallet(w, env, px) : await fetchEvmWallet(w, env, px);
        return { w, res };
      })
    );
    for (const { w, res } of results) {
      for (const t of res.trades) {
        const duringLive = w.is_live && w.live_started_at && t.ts >= w.live_started_at - 300 ? 1 : 0;
        allTrades.push({ ...t, streamer_id: w.streamer_id, during_live: duringLive });
        touchedStreamers.add(w.streamer_id);
      }
      walletUpdates.push({ id: w.id, cursor: res.cursor, backfilled: res.backfilled });
    }
  }

  // Enrich Solana symbols in 1 DexScreener batch call
  await resolveSolanaSymbols(allTrades);

  // Upsert trades into D1
  const tradeStmts = allTrades.map((t) =>
    env.DB.prepare(
      `INSERT INTO trades (chain, tx_sig, streamer_id, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(chain, tx_sig) DO UPDATE SET
         token_symbol = COALESCE(excluded.token_symbol, trades.token_symbol),
         usd_value = CASE WHEN trades.usd_value = 0 THEN excluded.usd_value ELSE trades.usd_value END`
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
  for (let i = 0; i < tradeStmts.length; i += 50) {
    await env.DB.batch(tradeStmts.slice(i, i + 50));
  }

  // Update wallet cursors
  if (walletUpdates.length > 0) {
    await env.DB.batch(
      walletUpdates.map((u) =>
        env.DB.prepare("UPDATE wallets SET last_cursor = ?, backfilled_to = ?, last_polled_at = ? WHERE id = ?").bind(
          u.cursor,
          u.backfilled,
          now,
          u.id
        )
      )
    );
  }

  // Recompute pnl_daily for touched streamers
  for (const sid of touchedStreamers) {
    await recomputePnlDaily(env, sid);
  }

  return { walletsPolled: wallets.length, tradesProcessed: allTrades.length, streamersUpdated: touchedStreamers.size };
}
