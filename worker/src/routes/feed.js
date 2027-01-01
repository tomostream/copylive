import { jsonRes } from "../constants.js";
import { collectTradesBatch } from "../db.js";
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
  const fresh =
    relevant.length > 0 &&
    relevant.every(
      (w) =>
        now - Number(w.last_polled_at || 0) <= FRESH_SECONDS &&
        (w.chain !== "solana" || (String(w.last_cursor || "").startsWith("sol2|") && !!w.backfilled_to))
    );

  const refresh = async () => {
    const key = "refresh:" + streamerId;
    const lock = await env.DB.prepare("SELECT updated_at FROM kv_meta WHERE key = ?").bind(key).first();
    if (lock && now - Number(lock.updated_at) < 60) return false;
    await env.DB.prepare(
      "INSERT INTO kv_meta (key, value, updated_at) VALUES (?, '1', ?) ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at"
    )
      .bind(key, now)
      .run();
    await collectTradesBatch(env, { batchSize: 100, onlyStreamer: streamerId });
    return true;
  };

  // Cron keeps the collector current; only unusually old data needs an extra background refresh.
  const staleAny = relevant.some((w) => now - Number(w.last_polled_at || 0) > 300);
  if (!fresh) {
    if (url.searchParams.get("live") === "1") {
      await collectTradesBatch(env, { batchSize: 100, onlyStreamer: streamerId });
      const u = new URL(url);
      u.searchParams.delete("live");
      return handleStreamerFeed(streamerId, u, env, req, ctx);
    }
    ctx.waitUntil(refresh().catch((e) => console.error("Feed refresh failed", e?.message || String(e))));
    if (url.searchParams.get("compare") !== "1") {
      return jsonRes({ fresh: false, trades: [], chain, error: null }, req);
    }
  }
  if (staleAny) {
    ctx.waitUntil(refresh().catch((e) => console.error("Feed refresh failed", e?.message || String(e))));
  }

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
      updatedAt: relevant.length ? Math.min(...relevant.map((w) => Number(w.last_polled_at || 0))) : now,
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
