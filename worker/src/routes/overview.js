import { jsonRes } from "../constants.js";
import { readHeartbeat } from "../db.js";

// Compact trade history for the site overview (streamer list stats, PnL windows, profile stats).
// Rows are arrays: [streamer, chain, side, token, symbol, amount, quoteSymbol, quoteAmount, ts, tx]
let cached = null;

export async function handleOverviewData(env, req) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && now - cached.now < 30 && cached.data) return jsonRes(cached.data, req, 200, 30);
  const [tr, wr] = await env.DB.batch([
    env.DB.prepare(
      "SELECT streamer_id, chain, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, ts, tx_sig " +
        "FROM trades WHERE side IN ('buy', 'sell') ORDER BY streamer_id, ts ASC, id ASC"
    ),
    env.DB.prepare("SELECT streamer_id, chain, address FROM wallets"),
  ]);
  const trades = (tr.results || []).map((t) => [
    t.streamer_id,
    t.chain,
    t.side,
    t.token_address,
    t.token_symbol || null,
    Number(t.token_amount),
    t.quote_symbol || null,
    Number(t.quote_amount),
    Number(t.ts),
    t.tx_sig,
  ]);
  const wallets = {};
  for (const w of wr.results || []) {
    (wallets[w.streamer_id] ||= []).push(w.chain + ":" + w.address);
  }
  const heartbeat = await readHeartbeat(env);
  const data = {
    source: "d1",
    updated: now,
    count: trades.length,
    wallets,
    trades,
    heartbeat,
    writesDown: !heartbeat || now - heartbeat > 600,
  };
  cached = { now, data };
  return jsonRes(data, req, 200, 30);
}
