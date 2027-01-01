/**
 * Native token USD pricing (SOL, ETH, BNB) with D1 cache.
 */
import { STABLES } from "./constants.js";

export function quoteUsdPrice(sym, px) {
  if (!sym) return 0;
  const s = sym.toUpperCase();
  if (STABLES.has(s)) return 1;
  if (s === "SOL" || s === "WSOL") return px.SOL || 150;
  if (s === "ETH" || s === "WETH") return px.ETH || 3000;
  if (s === "BNB" || s === "WBNB") return px.BNB || 600;
  return 0;
}

export async function getPrices(env) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare("SELECT value, updated_at FROM kv_meta WHERE key = 'prices'").first();
  if (row && now - row.updated_at < 600) {
    try {
      return JSON.parse(row.value);
    } catch {}
  }
  const px = { SOL: 150, ETH: 3000, BNB: 600 };
  if (row) {
    try {
      Object.assign(px, JSON.parse(row.value));
    } catch {}
  }
  try {
    const r = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,binancecoin&vs_currencies=usd",
      {
        headers: { Accept: "application/json", "User-Agent": "CopyLive-Collector/1.0" },
      }
    );
    if (r.ok) {
      const j = await r.json();
      if (j.solana?.usd) px.SOL = Number(j.solana.usd);
      if (j.ethereum?.usd) px.ETH = Number(j.ethereum.usd);
      if (j.binancecoin?.usd) px.BNB = Number(j.binancecoin.usd);
    }
  } catch {}
  await env.DB.prepare(
    "INSERT INTO kv_meta (key, value, updated_at) VALUES ('prices', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
  )
    .bind(JSON.stringify(px), now)
    .run();
  return px;
}
