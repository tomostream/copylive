/**
 * EVM transfer parser (Alchemy Asset Transfers for Base and BNB Chain).
 */
import { QUOTES_EVM } from "../constants.js";
import { quoteUsdPrice } from "../prices.js";

export function parseAlchemyTransfers(transfers, chain, wallet, px) {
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
    const sym = isNative ? nativeSym : QUOTES_EVM[rawAddr] || (tr.asset || "").trim() || null;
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
    const nonQuoteIn = g.ins.filter((x) => !x.isQuote);
    const nonQuoteOut = g.outs.filter((x) => !x.isQuote);
    const quoteIn = g.ins.filter((x) => x.isQuote);
    const quoteOut = g.outs.filter((x) => x.isQuote);
    let side = null,
      tok = null,
      q = null;
    if (nonQuoteIn.length && quoteOut.length && !nonQuoteOut.length) {
      side = "buy";
      tok = nonQuoteIn[0];
      q = quoteOut[0];
    } else if (nonQuoteOut.length && quoteIn.length && !nonQuoteIn.length) {
      side = "sell";
      tok = nonQuoteOut[0];
      q = quoteIn[0];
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

export async function fetchEvmWallet(walletRow, env, px) {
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
          jsonrpc: "2.0",
          id: 1,
          method: "alchemy_getAssetTransfers",
          params: [
            {
              fromAddress: walletRow.address,
              category: ["external", "erc20"],
              maxCount: "0x100",
              order: "desc",
              withMetadata: true,
            },
          ],
        }),
      }),
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "alchemy_getAssetTransfers",
          params: [
            {
              toAddress: walletRow.address,
              category: ["external", "erc20"],
              maxCount: "0x100",
              order: "desc",
              withMetadata: true,
            },
          ],
        }),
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
