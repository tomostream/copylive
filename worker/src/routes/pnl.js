/**
 * Public API routes for PnL leaderboards and per-streamer PnL series.
 */
import { jsonRes, rangeToSince, dayKey } from "../constants.js";

export async function handlePnlLeaderboard(url, env, req) {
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

  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all();
  const rows = results.map((r) => {
    const decided = (r.wins || 0) + (r.losses || 0);
    let chains = [];
    try {
      chains = JSON.parse(r.chains_json || "[]");
    } catch {}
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

export async function handleStreamerPnl(streamerId, url, env, req) {
  const range = url.searchParams.get("range") || "all";
  const now = Math.floor(Date.now() / 1000);
  const since = rangeToSince(range, now);
  const sinceDay = since > 0 ? dayKey(since) : "1970-01-01";

  const streamer = await env.DB.prepare(
    "SELECT id, name, x_handle, platform, chains_json, avatar_url, is_live, viewers FROM streamers WHERE id = ?"
  )
    .bind(streamerId)
    .first();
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
  )
    .bind(streamerId, sinceDay)
    .all();

  let cumPnl = 0;
  let totalVol = 0,
    totalTrades = 0,
    totalWins = 0,
    totalLosses = 0;
  const series = days.map((d) => {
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
  return jsonRes(
    {
      streamer: {
        id: streamer.id,
        name: streamer.name,
        x: streamer.x_handle || "",
        platform: streamer.platform,
        isLive: Boolean(streamer.is_live),
      },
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
    },
    req,
    200,
    30
  );
}
