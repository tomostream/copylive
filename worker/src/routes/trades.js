/**
 * Public API route for paginated streamer trade history.
 */
import { jsonRes } from "../constants.js";

export async function handleStreamerTrades(streamerId, url, env, req) {
  const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "50", 10) || 50));
  const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
  const chain = url.searchParams.get("chain") || "all";

  let countSql = "SELECT COUNT(*) AS c FROM trades WHERE streamer_id = ?";
  let listSql =
    "SELECT chain, tx_sig, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts, during_live FROM trades WHERE streamer_id = ?";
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
    env.DB.prepare(countSql)
      .bind(...cParams)
      .first(),
    env.DB.prepare(listSql)
      .bind(...lParams)
      .all(),
  ]);

  return jsonRes(
    {
      streamerId,
      total: cntRow?.c || 0,
      limit,
      offset,
      trades: (listRes.results || []).map((t) => ({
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
    },
    req,
    200,
    15
  );
}
