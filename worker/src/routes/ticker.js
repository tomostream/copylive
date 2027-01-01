import { jsonRes, QUOTES_SOL, QUOTES_EVM } from "../constants.js";

let cached = null;

export async function handleTicker(env, req) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && now - cached.now < 10 && cached.data) return jsonRes(cached.data, req);

  const since = now - 86400;
  const query = (liveOnly) =>
    env.DB.prepare(
      "SELECT r.*, json_extract(k.value, '$.symbol') AS meta_symbol, json_extract(k.value, '$.icon') AS icon FROM (" +
        "SELECT t.id, t.chain, t.tx_sig, t.streamer_id, t.side, t.token_address, t.token_symbol, t.token_amount, " +
        "t.quote_symbol, t.quote_amount, t.usd_value, t.ts, s.name, s.avatar_url, s.is_live " +
        "FROM trades t JOIN streamers s ON s.id = t.streamer_id " +
        "WHERE t.ts >= ? AND s.active = 1 AND t.side IN ('buy', 'sell') " +
        (liveOnly ? "AND s.is_live = 1 " : "") +
        "ORDER BY t.ts DESC, t.id DESC LIMIT 30) r " +
        "LEFT JOIN kv_meta k ON k.key = 'tok:' || r.chain || ':' || " +
        "(CASE WHEN r.chain = 'solana' THEN r.token_address ELSE lower(r.token_address) END)"
    ).bind(since);

  const [live, latest] = await env.DB.batch([query(true), query(false)]);
  const chosen = new Map();
  const add = (rows, limit) => {
    for (const t of rows || []) {
      if (chosen.size >= limit) break;
      if (!chosen.has(t.id)) chosen.set(t.id, t);
    }
  };
  // Prefer live streamers, while leaving room for the newest trades from other streamers.
  add(live.results, 20);
  add(latest.results, 30);
  add(live.results, 30);

  const trades = [...chosen.values()]
    .sort((a, b) => Number(b.ts) - Number(a.ts) || Number(b.id) - Number(a.id))
    .map((t) => ({
      id: t.chain + ":" + t.tx_sig,
      streamerId: t.streamer_id,
      name: t.name,
      avatar: t.avatar_url || null,
      live: !!t.is_live,
      chain: t.chain,
      side: t.side,
      mint: t.token_address,
      symbol:
        t.token_symbol ||
        t.meta_symbol ||
        (t.chain === "solana" ? QUOTES_SOL[t.token_address] : QUOTES_EVM[String(t.token_address).toLowerCase()]) ||
        null,
      icon: t.icon || null,
      amount: Number(t.token_amount),
      quoteSymbol: t.quote_symbol,
      quoteAmount: Number(t.quote_amount),
      usdValue: Number(t.usd_value),
      time: Number(t.ts),
    }));
  const data = { trades, updatedAt: now };
  cached = { now, data };
  return jsonRes(data, req);
}
