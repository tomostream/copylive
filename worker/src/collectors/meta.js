/**
 * Token symbols and icons for stored trades, cached in D1.
 */
const KNOWN = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: "USD1",
};

export const tokenKey = (chain, address) =>
  "tok:" + chain + ":" + (chain === "solana" ? address : String(address).toLowerCase());

export async function readTokenMeta(env, tokens) {
  const out = new Map();
  const keys = [...new Set(tokens.map((t) => tokenKey(t.chain, t.address)))];
  const stmts = [];
  for (let i = 0; i < keys.length; i += 90) {
    const part = keys.slice(i, i + 90);
    stmts.push(
      env.DB.prepare(
        "SELECT key, value, updated_at FROM kv_meta WHERE key IN (" + part.map(() => "?").join(",") + ")"
      ).bind(...part)
    );
  }
  if (!stmts.length) return out;
  const res = await env.DB.batch(stmts);
  for (const r of res) {
    for (const row of r.results || []) {
      try {
        out.set(row.key, { ...JSON.parse(row.value), at: row.updated_at });
      } catch {}
    }
  }
  return out;
}

export async function resolveTokenMeta(env, trades) {
  const unique = new Map();
  for (const t of trades) {
    if (!t.token_address || t.token_address === "native") continue;
    const k = tokenKey(t.chain, t.token_address);
    if (!unique.has(k)) unique.set(k, { chain: t.chain, address: t.token_address });
  }
  const meta = await readTokenMeta(env, [...unique.values()]);
  const now = Math.floor(Date.now() / 1000);
  const missing = [...unique.entries()].filter(([k, t]) => {
    if (KNOWN[t.address]) return false;
    const m = meta.get(k);
    return !m || (!m.symbol && now - m.at > 86400);
  });
  const writes = [];
  // Jupiter returns both symbols and icons; keep these results and fall back to DexScreener.
  const jup = new Map();
  const solMissing = missing
    .filter(([, t]) => t.chain === "solana")
    .map(([, t]) => t.address)
    .slice(0, 200);
  await Promise.all(
    Array.from({ length: Math.ceil(solMissing.length / 50) }, async (_, i) => {
      const part = solMissing.slice(i * 50, i * 50 + 50);
      try {
        const r = await fetch("https://lite-api.jup.ag/tokens/v2/search?query=" + part.join(","), {
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) return;
        const list = await r.json();
        if (!Array.isArray(list)) return;
        for (const t of list) {
          if (t && part.includes(t.id) && t.symbol) jup.set(t.id, { symbol: t.symbol, icon: t.icon || null });
        }
      } catch {}
    })
  );
  for (const [address, v] of jup) {
    const k = tokenKey("solana", address);
    meta.set(k, v);
    writes.push(
      env.DB.prepare(
        "INSERT INTO kv_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
      ).bind(k, JSON.stringify(v), now)
    );
  }

  const groups = new Map();
  for (const [, t] of missing.slice(0, 300)) {
    if (t.chain === "solana" && jup.has(t.address)) continue;
    if (!groups.has(t.chain)) groups.set(t.chain, []);
    groups.get(t.chain).push(t.address);
  }
  const jobs = [];
  for (const [chain, addresses] of groups) {
    for (let i = 0; i < addresses.length; i += 30) {
      const part = addresses.slice(i, i + 30);
      jobs.push(
        (async () => {
          try {
            const r = await fetch(
              "https://api.dexscreener.com/tokens/v1/" + (chain === "bnb" ? "bsc" : chain) + "/" + part.join(","),
              {
                signal: AbortSignal.timeout(6000),
                headers: { Accept: "application/json", "User-Agent": "CopyLive-Collector/1.0" },
              }
            );
            if (!r.ok) return;
            const pairs = await r.json();
            if (!Array.isArray(pairs)) return;
            const norm = (a) => (chain === "solana" ? String(a || "") : String(a || "").toLowerCase());
            for (const address of part) {
              let v = { symbol: null, icon: null };
              for (const p of pairs) {
                for (const tok of [p.baseToken, p.quoteToken]) {
                  if (tok && norm(tok.address) === norm(address)) {
                    v.symbol = v.symbol || tok.symbol || null;
                    if (p.baseToken === tok && p.info?.imageUrl) v.icon = v.icon || p.info.imageUrl;
                  }
                }
              }
              const k = tokenKey(chain, address);
              meta.set(k, v);
              writes.push(
                env.DB.prepare(
                  "INSERT INTO kv_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at"
                ).bind(k, JSON.stringify(v), now)
              );
            }
          } catch {}
        })()
      );
    }
  }
  await Promise.all(jobs);
  for (let i = 0; i < writes.length; i += 50) await env.DB.batch(writes.slice(i, i + 50));
  for (const t of trades) {
    const k = tokenKey(t.chain, t.token_address);
    const m = meta.get(k);
    if (!t.token_symbol) t.token_symbol = KNOWN[t.token_address] || m?.symbol || null;
  }
}

export function knownSymbol(address) {
  return KNOWN[address] || null;
}
