import { jsonRes } from "../constants.js";
import { collectTradesBatch, readHeartbeat } from "../db.js";
import { cacheGet, cachePut } from "../state.js";
import { knownSymbol, readTokenMeta, resolveTokenMeta, tokenKey } from "../collectors/meta.js";

// The collector runs every two minutes. Allow a little time for a run to finish.
const FRESH_SECONDS = 360;

export async function handleStreamerFeed(streamerId, url, env, req, ctx) {
  const chainParam = url.searchParams.get("chain") || "solana";
  const chain = ["solana", "base", "bnb"].includes(chainParam) ? chainParam : "solana";
  const cols =
    "SELECT chain, tx_sig, wallet, side, token_address, token_symbol, token_amount, quote_symbol, quote_amount, usd_value, ts ";
  const [wr, tr, otherTr] = await env.DB.batch([
    env.DB.prepare(
      "SELECT chain, address, last_cursor, last_polled_at, backfilled_to FROM wallets WHERE streamer_id = ?"
    ).bind(streamerId),
    // Read the selected chain separately so activity on another chain cannot hide its trades.
    env.DB.prepare(cols + "FROM trades WHERE streamer_id = ? AND chain = ? ORDER BY ts DESC, id DESC LIMIT 50").bind(
      streamerId,
      chain
    ),
    env.DB.prepare(cols + "FROM trades WHERE streamer_id = ? AND chain != ? ORDER BY ts DESC, id DESC LIMIT 50").bind(
      streamerId,
      chain
    ),
  ]);
  const wallets = wr.results || [];
  const rows = [...(tr.results || []), ...(otherTr.results || [])].sort((a, b) => Number(b.ts) - Number(a.ts));
  const now = Math.floor(Date.now() / 1000);
  const selectedWallets = wallets.filter((w) => w.chain === chain);
  const relevant = selectedWallets.length ? selectedWallets : wallets;
  // Freshness comes from the Cache API poll stamps (D1 last_polled_at only moves when new trades land).
  const stamps = await Promise.all(relevant.map((w) => cacheGet("cur/" + w.id)));
  const polledAt = relevant.map((w, i) => Math.max(Number(w.last_polled_at || 0), Number(stamps[i]?.at || 0)));
  const oldestPoll = polledAt.length ? Math.min(...polledAt) : 0;
  const cronFresh = relevant.length > 0 && now - oldestPoll <= FRESH_SECONDS;
  const hb = await readHeartbeat(env);
  const writesDown = !hb || now - hb > 600;

  let liveTrades = [];
  let liveAt = 0;
  if (!cronFresh && relevant.length) {
    const cachedLive = await cacheGet("live/" + streamerId);
    const ttl = writesDown ? 150 : 300;
    if (cachedLive && now - Number(cachedLive.at || 0) < ttl) {
      liveTrades = cachedLive.trades || [];
      liveAt = Number(cachedLive.at || 0);
    } else {
      const lock = await cacheGet("lock/" + streamerId);
      if (!(lock && now - Number(lock.at || 0) < 45)) {
        await cachePut("lock/" + streamerId, { at: now }, 120);
        try {
          const r = await collectTradesBatch(env, { batchSize: 100, onlyStreamer: streamerId });
          liveTrades = (r && r.trades) || [];
          liveAt = now;
          await cachePut("live/" + streamerId, { at: now, trades: liveTrades.slice(0, 120) }, 3600);
        } catch (e) {
          console.error("On-demand fetch failed", e?.message || String(e));
          if (cachedLive) {
            liveTrades = cachedLive.trades || [];
            liveAt = Number(cachedLive.at || 0);
          }
        }
      } else if (cachedLive) {
        liveTrades = cachedLive.trades || [];
        liveAt = Number(cachedLive.at || 0);
      }
    }
  }
  if (liveTrades.length) {
    const have = new Set(rows.map((t) => t.chain + "|" + t.tx_sig));
    for (const t of liveTrades) {
      const k = t.chain + "|" + t.tx_sig;
      if (!have.has(k)) {
        have.add(k);
        rows.push(t);
      }
    }
    rows.sort((a, b) => Number(b.ts) - Number(a.ts));
  }
  // Serve stored/cached trades whenever we have a recent poll or a recent live fetch.
  const fresh = cronFresh || (liveAt > 0 && now - liveAt < (writesDown ? 180 : 360)) || relevant.length === 0;
  const updatedAt = Math.max(oldestPoll, liveAt);

  const meta = await readTokenMeta(
    env,
    rows.map((t) => ({ chain: t.chain, address: t.token_address }))
  );
  const missingMeta = rows
    .slice(0, 50)
    .filter(
      (t) =>
        !t.token_symbol &&
        t.token_address &&
        t.token_address !== "native" &&
        !knownSymbol(t.token_address) &&
        !meta.has(tokenKey(t.chain, t.token_address))
    )
    .map((t) => ({ ...t }));
  if (missingMeta.length) {
    ctx.waitUntil(
      resolveTokenMeta(env, missingMeta).catch((e) => console.error("Feed metadata failed", e?.message || String(e)))
    );
  }

  const all = rows.map((t) => {
    const m = meta.get(tokenKey(t.chain, t.token_address));
    return {
      chain: t.chain,
      side: t.side,
      mint: t.token_address,
      symbol: t.token_symbol || knownSymbol(t.token_address) || m?.symbol || null,
      icon: m?.icon || null,
      amount: Number(t.token_amount),
      quoteSymbol: t.quote_symbol,
      quoteAmount: Number(t.quote_amount),
      usdValue: Number(t.usd_value),
      time: Number(t.ts),
      tx: t.tx_sig,
      txUrl:
        t.chain === "solana"
          ? "https://solscan.io/tx/" + t.tx_sig
          : (t.chain === "base" ? "https://basescan.org/tx/" : "https://bscscan.com/tx/") + t.tx_sig,
      wallet: t.wallet,
      signed: true,
    };
  });
  for (const t of all) {
    if (!t.symbol) {
      const m = String(t.mint || "");
      t.symbol = m.length > 9 ? m.slice(0, 3) + "…" + m.slice(-3) : m;
      t.unknownSymbol = true;
    }
  }
  const selected = all.filter((t) => t.chain === chain);
  const other = all.filter((t) => t.chain !== chain);
  let out = selected.slice(0, 50);
  const buys = out.filter((t) => t.side === "buy").length;
  if (buys < 3) out = out.concat(other.filter((t) => t.side === "buy").slice(0, 3 - buys));
  if (!out.length) out = other.slice(0, 50);
  out.sort((a, b) => b.time - a.time);
  const lastBuy = selected.find((t) => t.side === "buy") || all.find((t) => t.side === "buy") || null;
  return jsonRes(
    {
      fresh,
      source: "d1",
      updatedAt: updatedAt || now,
      writesDown,
      trades: out,
      lastBuy,
      wallets: selectedWallets.map((w) => w.address),
      chain,
      error: null,
      fallback: out.some((t) => t.chain !== chain),
    },
    req
  );
}
