/**
 * Solana swap parser (Helius Enhanced Transactions) and token symbol resolver.
 */
import { SOL_MINT, QUOTES_SOL } from "../constants.js";
import { quoteUsdPrice } from "../prices.js";

export function parseHeliusSwaps(txs, wallet, px) {
  const trades = [];
  if (!Array.isArray(txs)) return trades;
  for (const t of txs) {
    if (t.type !== "SWAP" || t.transactionError) continue;
    const delta = {};
    let native = 0;
    let involved = true;
    for (const a of t.accountData || []) {
      if (a.account === wallet) native += Number(a.nativeBalanceChange || 0);
      for (const tb of a.tokenBalanceChanges || []) {
        if (tb.userAccount !== wallet) continue;
        const ra = tb.rawTokenAmount || {};
        const amt = Number(ra.tokenAmount || 0) / Math.pow(10, Number(ra.decimals || 0));
        delta[tb.mint] = (delta[tb.mint] || 0) + amt;
      }
    }
    if (Object.keys(delta).length === 0) {
      for (const tt of t.tokenTransfers || []) {
        const amt = Number(tt.tokenAmount || 0);
        if (tt.toUserAccount === wallet) delta[tt.mint] = (delta[tt.mint] || 0) + amt;
        if (tt.fromUserAccount === wallet) delta[tt.mint] = (delta[tt.mint] || 0) - amt;
      }
    }
    const solDelta = native / 1e9;
    if (Math.abs(solDelta) > 0.0005) {
      delta[SOL_MINT] = (delta[SOL_MINT] || 0) + solDelta + Number(t.fee || 0) / 1e9;
    }
    const ins = {};
    const outs = {};
    for (const [m, v] of Object.entries(delta)) {
      if (v > 0) ins[m] = v;
      else if (v < 0) outs[m] = -v;
    }
    if (!Object.keys(ins).length || !Object.keys(outs).length) continue;
    // Gasless swaps paid by a relayer still count when the wallet's own balances changed.
    if (t.feePayer !== wallet && !Object.values(delta).some((v) => v)) continue;

    const nonQuoteIn = Object.entries(ins).filter(([m]) => !QUOTES_SOL[m]);
    const nonQuoteOut = Object.entries(outs).filter(([m]) => !QUOTES_SOL[m]);
    let side = null,
      mint = null,
      amt = 0,
      qMint = null,
      qAmt = 0;
    if (nonQuoteIn.length && !nonQuoteOut.length) {
      side = "buy";
      [mint, amt] = nonQuoteIn[0];
      [qMint, qAmt] = Object.entries(outs)[0];
    } else if (nonQuoteOut.length && !nonQuoteIn.length) {
      side = "sell";
      [mint, amt] = nonQuoteOut[0];
      [qMint, qAmt] = Object.entries(ins)[0];
    } else if (nonQuoteIn.length && nonQuoteOut.length) {
      side = "swap";
      [mint, amt] = nonQuoteIn[0];
      [qMint, qAmt] = nonQuoteOut[0];
    } else if (!nonQuoteIn.length && !nonQuoteOut.length) {
      // Quote-to-quote swap (e.g. SOL <-> USDC).
      side = "swap";
      [mint, amt] = Object.entries(ins)[0];
      [qMint, qAmt] = Object.entries(outs)[0];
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

export async function fetchSolanaWallet(walletRow, env, px) {
  if (!env.HELIUS_API_KEY) return { trades: [], cursor: walletRow.last_cursor, backfilled: walletRow.backfilled_to };
  const params = new URLSearchParams({ "api-key": env.HELIUS_API_KEY, limit: "100", type: "SWAP" });
  const isBackfill = !walletRow.backfilled_to && walletRow.last_cursor;
  if (isBackfill) params.set("before", walletRow.last_cursor);
  const url = `https://api.helius.xyz/v0/addresses/${encodeURIComponent(walletRow.address)}/transactions?${params.toString()}`;
  let txs = null;
  let pages = 0;
  let nextUrl = url;
  const merged = [];
  // Spam-flooded wallets: Helius answers 404 "Failed to find events within the search period" with a
  // before-signature hint. Follow it (max 15 pages) until swaps are found.
  while (pages < 15) {
    pages++;
    const r = await fetch(nextUrl, { headers: { Accept: "application/json" } });
    const text = await r.text();
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    const base =
      "https://api.helius.xyz/v0/addresses/" +
      encodeURIComponent(walletRow.address) +
      "/transactions?api-key=" +
      encodeURIComponent(env.HELIUS_API_KEY) +
      "&limit=100&type=SWAP&before=";
    if (Array.isArray(j)) {
      txs = j;
      merged.push(...j);
      if (j.length === 0 || merged.length >= 20) break;
      const oldest = Number(j[j.length - 1]?.timestamp || 0);
      if (oldest && oldest < Math.floor(Date.now() / 1000) - 7 * 86400) break;
      const last = j[j.length - 1]?.signature;
      if (!last) break;
      nextUrl = base + encodeURIComponent(last);
      continue;
    }
    txs = j;
    const errStr = typeof j?.error === "string" ? j.error : "";
    const m = errStr.match(/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/);
    if (!m) break;
    nextUrl = base + encodeURIComponent(m[1]);
  }
  if (merged.length) txs = merged;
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
    cursor: doneBackfill ? txs[0]?.signature || walletRow.last_cursor : oldestSig,
    backfilled: doneBackfill ? 1 : 0,
  };
}

export async function resolveSolanaSymbols(trades) {
  const mints = [
    ...new Set(
      trades.filter((t) => t.chain === "solana" && !t.token_symbol && t.token_address).map((t) => t.token_address)
    ),
  ].slice(0, 30);
  if (mints.length === 0) return;
  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mints.join(",")}`, {
      headers: { Accept: "application/json", "User-Agent": "CopyLive-Collector/1.0" },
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
