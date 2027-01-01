/**
 * Solana swap parser (Helius Enhanced Transactions) and token symbol resolver.
 */
import { SOL_MINT, QUOTES_SOL } from "../constants.js";
import { quoteUsdPrice } from "../prices.js";

export function parseHeliusSwaps(txs, wallet, px) {
  const trades = [];
  if (!Array.isArray(txs)) return trades;
  for (const t of txs) {
    if (!t || t.transactionError) continue;
    if (t.type !== "SWAP" && t.feePayer !== wallet) continue;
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
    // Helius labels some routed swaps TRANSFER/UNKNOWN: accept only quote-to-token exchanges.
    if (t.type !== "SWAP" && (!(side === "buy" || side === "sell") || !QUOTES_SOL[qMint])) continue;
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function heliusFetch(url, options = {}) {
  let r;
  for (let attempt = 0; attempt < 4; attempt++) {
    r = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
    if (r.status !== 429 && r.status < 500) return r;
    if (attempt < 3) {
      await r.body?.cancel();
      const retry = Number(r.headers.get("retry-after") || 0);
      await sleep(Math.min(4000, retry > 0 ? retry * 1000 : 800 * (attempt + 1) + Math.random() * 300));
    }
  }
  return r;
}

async function heliusPage(wallet, env, before = null, type = "SWAP") {
  const params = new URLSearchParams({ "api-key": env.HELIUS_API_KEY, limit: "100" });
  if (type) params.set("type", type);
  if (before) params.set("before", before);
  const r = await heliusFetch(
    "https://api.helius.xyz/v0/addresses/" + encodeURIComponent(wallet) + "/transactions?" + params.toString(),
    { headers: { Accept: "application/json" } }
  );
  const j = await r.json().catch(() => null);
  if (Array.isArray(j)) {
    const txs = j.filter((t) => t && t.signature);
    const oldest = txs.length ? txs[txs.length - 1] : null;
    return { txs, next: oldest ? oldest.signature : null, done: txs.length === 0 };
  }
  const err = typeof j?.error === "string" ? j.error : "";
  const m = err.match(/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/);
  if (m) return { txs: [], next: m[1], done: false };
  if (r.status === 404) return { txs: [], next: null, done: true };
  throw new Error("Helius request failed: " + r.status);
}

// Helius can return only transactions in which the wallet transferred tokens,
// skipping address-poisoning spam without scanning every token account.
async function tokenAccountTransactions(wallet, env, since = 0) {
  const filters = { status: "succeeded", tokenTransfer: { direction: "any" } };
  if (since) filters.blockTime = { gte: since };
  const r = await heliusFetch("https://mainnet.helius-rpc.com/?api-key=" + encodeURIComponent(env.HELIUS_API_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransactionsForAddress",
      params: [
        wallet,
        {
          transactionDetails: "full",
          limit: 60,
          sortOrder: "desc",
          encoding: "json",
          maxSupportedTransactionVersion: 1,
          filters,
        },
      ],
    }),
  });
  if (!r.ok) throw new Error("Helius RPC failed: " + r.status);
  const j = await r.json();
  if (!Array.isArray(j?.result?.data)) throw new Error("Helius RPC returned no transaction data");
  return j.result.data.map((x) => convertRaw(x, wallet)).filter((t) => t.feePayer === wallet);
}

function convertRaw(x, wallet) {
  const m = x.meta || {};
  const keys = [
    ...(x.transaction?.message?.accountKeys || []).map((k) => (typeof k === "string" ? k : k.pubkey)),
    ...(m.loadedAddresses?.writable || []),
    ...(m.loadedAddresses?.readonly || []),
  ];
  const accountData = [];
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] === wallet)
      accountData.push({
        account: wallet,
        nativeBalanceChange: Number(m.postBalances?.[i] || 0) - Number(m.preBalances?.[i] || 0),
        tokenBalanceChanges: [],
      });
  }
  const tokens = new Map();
  const add = (list, sign) => {
    for (const t of list || []) {
      if (t.owner !== wallet) continue;
      const k = t.mint;
      const v = tokens.get(k) || { amount: 0n, decimals: Number(t.uiTokenAmount?.decimals || 0) };
      v.amount += BigInt(t.uiTokenAmount?.amount || 0) * BigInt(sign);
      tokens.set(k, v);
    }
  };
  add(m.preTokenBalances, -1);
  add(m.postTokenBalances, 1);
  if (!accountData.length) accountData.push({ account: wallet, nativeBalanceChange: 0, tokenBalanceChanges: [] });
  for (const [mint, v] of tokens)
    accountData[0].tokenBalanceChanges.push({
      userAccount: wallet,
      mint,
      rawTokenAmount: { tokenAmount: v.amount.toString(), decimals: v.decimals },
    });
  return {
    signature: x.transaction?.signatures?.[0],
    timestamp: x.blockTime,
    type: "UNKNOWN",
    fee: m.fee,
    feePayer: keys[0],
    transactionError: m.err,
    accountData,
  };
}
function solCursor(c) {
  if (typeof c === "string" && c.startsWith("sol2|")) {
    try {
      return JSON.parse(c.slice(5));
    } catch {}
  }
  return null;
}

// Use Helius RPC as the primary source because it returns only token activity and
// remains available when the Enhanced Transactions endpoint is rate limited.
export async function fetchSolanaWallet(walletRow, env, px) {
  if (!env.HELIUS_API_KEY) return fetchSolanaEnhanced(walletRow, env, px);
  const wallet = walletRow.address;
  const prev = solCursor(walletRow.last_cursor);
  const known = Number(walletRow.trade_count || 0);
  const lastPolled = Number(walletRow.last_polled_at || 0);
  const incremental = !!(prev && prev.rpc && prev.done && lastPolled);
  const trades = new Map();
  let paginationToken = null;
  let pages = 0;
  const started = Date.now();
  try {
    do {
      const filters = { status: "succeeded", tokenTransfer: { direction: "any" } };
      if (incremental) filters.blockTime = { gte: lastPolled - 300 };
      const options = {
        transactionDetails: "full",
        limit: pages === 0 ? 50 : 30,
        sortOrder: "desc",
        encoding: "json",
        maxSupportedTransactionVersion: 1,
        filters,
      };
      if (paginationToken) options.paginationToken = paginationToken;
      const r = await heliusFetch("https://mainnet.helius-rpc.com/?api-key=" + encodeURIComponent(env.HELIUS_API_KEY), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getTransactionsForAddress",
          params: [wallet, options],
        }),
      });
      if (!r.ok) throw new Error("Helius RPC failed: " + r.status);
      const j = await r.json();
      if (!Array.isArray(j?.result?.data)) throw new Error("Helius filtered RPC unavailable");
      const data = j.result.data;
      const txs = data
        .map((x) => convertRaw(x, wallet))
        .filter((t) => t.signature && t.feePayer === wallet)
        // The wallet paid for these transactions; classify token-to-token exchanges as well.
        .map((t) => ({ ...t, type: "SWAP" }));
      for (const t of parseHeliusSwaps(txs, wallet, px)) trades.set(t.tx_sig, t);
      paginationToken = data.length ? j.result.paginationToken || null : null;
      pages++;
      if (incremental && data.length < options.limit) break;
      if (!incremental && trades.length >= 40) break;
      if (data.length < options.limit) break;
    } while (paginationToken && pages < (incremental ? 3 : 2) && Date.now() - started < 12000);
  } catch (e) {
    console.error("Filtered Solana lookup failed", e?.message || String(e));
    if (!trades.size) return fetchSolanaEnhanced(walletRow, env, px);
    return {
      trades: [...trades.values()].sort((a, b) => b.ts - a.ts),
      cursor: walletRow.last_cursor,
      backfilled: walletRow.backfilled_to,
      failed: true,
    };
  }

  // A wallet with no direct token transfers may still have trades through token accounts
  // or transactions parsed by the enhanced API. Preserve that existing fallback.
  if (!incremental && !trades.size && known === 0) return fetchSolanaEnhanced(walletRow, env, px);
  return {
    trades: [...trades.values()].sort((a, b) => b.ts - a.ts),
    cursor: "sol2|" + JSON.stringify({ rpc: true, done: true, scans: Math.min((prev?.scans || 0) + 1, 5) }),
    backfilled: 1,
  };
}

async function fetchSolanaEnhanced(walletRow, env, px) {
  const empty = { trades: [], cursor: walletRow.last_cursor, backfilled: walletRow.backfilled_to };
  if (!env.HELIUS_API_KEY) return empty;
  const wallet = walletRow.address;
  const prev = solCursor(walletRow.last_cursor);
  const now = Math.floor(Date.now() / 1000);
  const all = new Map();
  const add = (txs) => {
    for (const t of txs) {
      if (!t || !t.signature) continue;
      if (t.type !== "SWAP" && t.feePayer !== wallet) continue;
      const old = all.get(t.signature);
      if (!old || (old.type !== "SWAP" && t.type === "SWAP")) all.set(t.signature, t);
    }
  };
  const parsed = () => parseHeliusSwaps([...all.values()], wallet, px);
  const initialBackfill = !prev;
  const known = Number(walletRow.trade_count || 0);
  const lastPolled = Number(walletRow.last_polled_at || 0);

  // The unfiltered page contains every kind of transaction. On incremental polls, use it alone
  // when it reaches back to the previous poll; otherwise combine it with the SWAP history.
  const settle = (p) =>
    p.then(
      (value) => ({ status: "fulfilled", value }),
      (reason) => ({ status: "rejected", reason })
    );
  const isFlooded = (r) => {
    if (!r || r.status !== "fulfilled") return false;
    const txs = r.value.txs;
    return txs.length >= 90 && Number(txs[0].timestamp || 0) - Number(txs[txs.length - 1].timestamp || 0) < 1800;
  };
  let swap, raw;
  let skippedSwap = false;
  let tokenAt = Number(prev?.tokenAt || 0);
  let recovered = false;
  let recoveryAttempted = false;
  const recover = async () => {
    if (recoveryAttempted || recovered || (tokenAt && now - tokenAt < 120)) return;
    recoveryAttempted = true;
    try {
      add(await tokenAccountTransactions(wallet, env, tokenAt && known >= 30 ? tokenAt - 120 : 0));
      tokenAt = now;
      recovered = true;
    } catch (e) {
      console.error("Token account recovery failed", e?.message || String(e));
    }
  };

  if (prev?.flooded) {
    raw = await settle(heliusPage(wallet, env, null, ""));
    skippedSwap = true;
  } else if (!initialBackfill && prev.done) {
    raw = await settle(heliusPage(wallet, env, null, ""));
    if (raw.status === "fulfilled") {
      const txs = raw.value.txs;
      const oldest = txs.length ? Number(txs[txs.length - 1].timestamp || 0) : 0;
      if (raw.value.done || (oldest && oldest < lastPolled - 60)) skippedSwap = true;
    }
    if (isFlooded(raw)) skippedSwap = true;
    if (!skippedSwap) swap = await settle(heliusPage(wallet, env, null, "SWAP"));
  } else {
    raw = await settle(heliusPage(wallet, env, null, ""));
    // Check the unfiltered history first so spam-flooded wallets do not trigger a slow SWAP search.
    if (isFlooded(raw)) skippedSwap = true;
    else if (
      raw.status === "fulfilled" &&
      (raw.value.txs.length < 100 || parseHeliusSwaps(raw.value.txs, wallet, px).length >= 40)
    ) {
      // The unfiltered response already contains enough trades, or the wallet's complete history.
      skippedSwap = true;
    } else swap = await settle(heliusPage(wallet, env, null, "SWAP"));
  }
  if (skippedSwap) swap = { status: "fulfilled", value: { txs: [], next: null, done: true } };

  if (swap.status === "rejected" && raw.status === "rejected") return { ...empty, failed: true };
  if (swap.status === "fulfilled") add(swap.value.txs);
  if (raw.status === "fulfilled") add(raw.value.txs);

  let swapNext = swap.status === "fulfilled" ? swap.value.next : null;
  let rawNext = raw.status === "fulfilled" ? raw.value.next : null;
  let swapDone = swap.status === "fulfilled" ? swap.value.done : true;
  let rawDone = raw.status === "fulfilled" ? raw.value.done : true;

  const resume = prev && !prev.done ? prev : null;
  if (resume) {
    if (resume.swap) {
      swapNext = resume.swap;
      swapDone = false;
    }
    if (resume.raw) {
      rawNext = resume.raw;
      rawDone = false;
    }
  }

  const firstRaw = raw.status === "fulfilled" ? raw.value.txs : [];
  const rawFlooded =
    firstRaw.length >= 90 &&
    Number(firstRaw[0].timestamp || 0) - Number(firstRaw[firstRaw.length - 1].timestamp || 0) < 1800;
  const needsHistory = initialBackfill || !!resume;
  const maxPages = needsHistory ? 10 : 3;
  const started = Date.now();
  let pages = 0;
  let count = parsed().length;

  const flooded = rawFlooded || !!prev?.flooded;
  if (flooded) {
    await recover();
    count = parsed().length;
  }

  if (needsHistory && !flooded) {
    while (pages < maxPages && Date.now() - started < 12000) {
      if (count >= 40 || (!initialBackfill && known >= 40)) break;
      if ((!swapNext || swapDone) && (!rawNext || rawDone)) break;
      pages++;
      const useRaw =
        !rawDone && rawNext && ((!rawFlooded && (pages % 2 === 1 || pages === 0)) || swapDone || !swapNext);
      try {
        if (useRaw) {
          const pg = await heliusPage(wallet, env, rawNext, "");
          add(pg.txs);
          rawNext = pg.next;
          const last = pg.txs[pg.txs.length - 1];
          rawDone = pg.done || !pg.next || !!(last && Number(last.timestamp) < now - 30 * 86400);
        } else {
          const pg = await heliusPage(wallet, env, swapNext, "SWAP");
          add(pg.txs);
          swapNext = pg.next;
          const last = pg.txs[pg.txs.length - 1];
          swapDone = pg.done || !pg.next || !!(last && Number(last.timestamp) < now - 30 * 86400);
        }
      } catch (e) {
        console.error("Solana history stopped", e?.message || String(e));
        break;
      }
      count = parsed().length;
    }
  }

  const trades = parsed().sort((a, b) => b.ts - a.ts);
  let done = (swapDone || !swapNext) && (rawDone || !rawNext);
  if (trades.length >= 40 || (!initialBackfill && known >= 40)) done = true;
  const scans = (prev?.scans || 0) + 1;
  if (!needsHistory) done = true;
  if (scans >= 4) done = true;
  if (flooded && tokenAt) done = true;

  // If one of the initial requests failed, retry the backfill instead of marking it complete.
  if (initialBackfill && (swap.status === "rejected" || raw.status === "rejected") && !flooded) {
    return { trades, cursor: walletRow.last_cursor, backfilled: walletRow.backfilled_to, failed: true };
  }
  const partial = swap.status === "rejected" || raw.status === "rejected";
  const cursor =
    "sol2|" +
    JSON.stringify({
      swap: done ? null : swapNext,
      raw: done ? null : rawNext,
      done,
      scans: Math.min(scans, 5),
      ...(flooded ? { flooded: true, tokenAt } : {}),
    });
  // For a spam-flooded wallet, successful token-account recovery supplies the current trades.
  if (flooded && !tokenAt) {
    return { trades, cursor, backfilled: 0, failed: true };
  }
  return { trades, cursor, backfilled: 1, failed: partial && !recovered };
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
