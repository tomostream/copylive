/**
 * BNB Chain fallback via public archive RPCs: locate the wallet's own signed
 * transactions by historical nonce (same approach as the PHP API).
 */
import { QUOTES_EVM } from "../constants.js";
import { quoteUsdPrice } from "../prices.js";

const BNB_ARCHIVES = [
  "https://bsc-mainnet.public.blastapi.io",
  "https://bsc-mainnet.gateway.tatum.io",
  "https://bsc.meowrpc.com",
];
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const GMGN_ROUTER = "0x1de460f363af910f51726def188f9004276bf4bc";

async function bnbBatch(calls) {
  if (!calls.length) return [];
  const body = JSON.stringify(calls.map((c, i) => ({ jsonrpc: "2.0", id: i, method: c[0], params: c[1] })));
  for (const url of BNB_ARCHIVES) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      if (!r.ok) continue;
      const j = await r.json();
      if (!Array.isArray(j) || j.length !== calls.length) {
        const single = await bnbSingles(url, calls);
        if (single) return single;
        continue;
      }
      const out = new Array(calls.length).fill(null);
      let bad = false;
      for (const item of j) {
        if (!item || item.error || typeof item.id !== "number") {
          bad = true;
          break;
        }
        out[item.id] = item.result ?? null;
      }
      if (!bad) return out;
    } catch {
      // try next archive
    }
  }
  throw new Error("BNB archive RPC unavailable");
}

// Providers without batch support (Tatum free plan): send calls one by one with small concurrency.
async function bnbSingles(url, calls) {
  const out = new Array(calls.length).fill(null);
  let failed = false;
  for (let i = 0; i < calls.length; i += 6) {
    const idx = calls.slice(i, i + 6).map((_, k) => i + k);
    await Promise.all(
      idx.map(async (k) => {
        try {
          const r = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: k, method: calls[k][0], params: calls[k][1] }),
          });
          const j = r.ok ? await r.json() : null;
          if (!j || j.error || !("result" in j)) failed = true;
          else out[k] = j.result;
        } catch {
          failed = true;
        }
      })
    );
    if (failed) return null;
  }
  return out;
}

function hexNum(h) {
  return h ? Number(BigInt(h)) : 0;
}

function hexAmount(h, decimals) {
  if (!h || h === "0x") return 0;
  return Number(BigInt(h)) / Math.pow(10, decimals);
}

function parseCursor(cursor) {
  const m = /^bnb1:(\d+):(\d+)$/.exec(String(cursor || ""));
  return m ? { nonce: Number(m[1]), head: Number(m[2]) } : null;
}

function hexToUtf8(h) {
  const arr = new Uint8Array(h.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return new TextDecoder().decode(arr);
}

function decodeAbiString(hex) {
  if (!hex || hex === "0x") return "";
  try {
    const bytes = hex.slice(2);
    if (bytes.length >= 128) {
      const len = parseInt(bytes.slice(64, 128), 16);
      if (len > 0 && len <= 64) return hexToUtf8(bytes.slice(128, 128 + len * 2)).trim();
    }
    return hexToUtf8(bytes.slice(0, 64)).replace(/\0+$/, "").trim();
  } catch {
    return "";
  }
}

/**
 * Fetch recent BNB swaps for one wallet by scanning its signed transactions.
 * cursor format: bnb1:<nonce>:<head block>.
 */
export async function fetchBnbWalletArchive(walletRow, px, maxTx = 12) {
  const w = walletRow.address.toLowerCase();
  const prev = parseCursor(walletRow.last_cursor);
  const [headHex, nonceHex] = await bnbBatch([
    ["eth_blockNumber", []],
    ["eth_getTransactionCount", [w, "latest"]],
  ]);
  const head = hexNum(headHex) - 3;
  const top = hexNum(nonceHex);
  const cursorNow = "bnb1:" + top + ":" + head;
  if ((prev && prev.nonce === top) || top === 0) return { trades: [], cursor: cursorNow, backfilled: 1 };

  const floor = prev ? Math.max(prev.nonce, top - maxTx) : Math.max(0, top - maxTx);
  if (floor >= top) return { trades: [], cursor: cursorNow, backfilled: 1 };

  const minBlock = prev && prev.head > 0 && prev.head < head ? prev.head : 0;
  const spans = [1000, 3000, 8000, 20000, 50000, 120000, 300000, 700000, 1500000, 3000000, 6000000];
  const samples = [head];
  for (const s of spans) if (head - s > minBlock) samples.push(head - s);
  samples.push(minBlock > 0 ? minBlock : 0);
  const nonceAt = new Map();
  nonceAt.set(head, top);
  const vals = await bnbBatch(samples.slice(1).map((b) => ["eth_getTransactionCount", [w, "0x" + b.toString(16)]]));
  samples.slice(1).forEach((b, i) => {
    if (vals[i] != null) nonceAt.set(b, hexNum(vals[i]));
  });

  // For target t (nonce count), the smallest block where nonce >= t contains tx nonce t-1.
  const searches = [];
  for (let t = top; t > floor; t--) {
    const pts = [...nonceAt.entries()].sort((a, b) => a[0] - b[0]);
    let lo = null;
    let hi = null;
    for (const [b, n] of pts) {
      if (n < t) lo = b;
      else {
        hi = b;
        break;
      }
    }
    if (lo != null && hi != null) searches.push({ t, lo, hi });
  }
  for (let iter = 0; iter < 22 && searches.some((s) => s.hi - s.lo > 1); iter++) {
    const calls = [];
    const refs = [];
    const seen = new Set();
    for (const s of searches) {
      const range = s.hi - s.lo;
      if (range <= 1) continue;
      const parts = Math.min(4, range);
      for (let j = 1; j < parts; j++) {
        const b = s.lo + Math.floor((range * j) / parts);
        if (b <= s.lo || b >= s.hi || seen.has(b) || nonceAt.has(b)) continue;
        seen.add(b);
        calls.push(["eth_getTransactionCount", [w, "0x" + b.toString(16)]]);
        refs.push(b);
      }
    }
    if (!calls.length) break;
    const res = await bnbBatch(calls);
    refs.forEach((b, i) => {
      if (res[i] != null) nonceAt.set(b, hexNum(res[i]));
    });
    const pts = [...nonceAt.entries()].sort((a, b) => a[0] - b[0]);
    for (const s of searches) {
      if (s.hi - s.lo <= 1) continue;
      for (const [b, n] of pts) {
        if (b <= s.lo) continue;
        if (b >= s.hi) break;
        if (n < s.t) s.lo = b;
        else {
          s.hi = b;
          break;
        }
      }
    }
  }
  const done = searches.filter((s) => s.hi - s.lo <= 1);
  const blocks = [...new Set(done.map((s) => s.hi))];
  if (!blocks.length) return { trades: [], cursor: walletRow.last_cursor, backfilled: walletRow.backfilled_to };
  const bvals = await bnbBatch(blocks.map((b) => ["eth_getBlockByNumber", ["0x" + b.toString(16), true]]));
  const found = [];
  for (const s of done) {
    const blk = bvals[blocks.indexOf(s.hi)];
    if (!blk) continue;
    for (const tx of blk.transactions || []) {
      if ((tx.from || "").toLowerCase() === w && hexNum(tx.nonce) === s.t - 1) {
        found.push({ tx, time: hexNum(blk.timestamp) });
        break;
      }
    }
  }
  if (!found.length) return { trades: [], cursor: cursorNow, backfilled: 1 };
  const receipts = await bnbBatch(found.map((f) => ["eth_getTransactionReceipt", [f.tx.hash]]));
  const parsed = [];
  const needMeta = new Set();
  found.forEach((f, i) => {
    const rc = receipts[i];
    if (!rc || rc.status !== "0x1") return;
    const legs = [];
    let router = null;
    for (const l of rc.logs || []) {
      const tp = l.topics || [];
      if (tp.length === 3 && tp[0] === TRANSFER_TOPIC && (l.data || "").length === 66) {
        const from = "0x" + tp[1].slice(-40).toLowerCase();
        const to = "0x" + tp[2].slice(-40).toLowerCase();
        if (from !== w && to !== w) continue;
        const token = l.address.toLowerCase();
        legs.push({ dir: to === w ? "in" : "out", token, raw: l.data });
        if (!QUOTES_EVM[token]) needMeta.add(token);
      } else if (
        tp.length === 4 &&
        (tp[0] || "").startsWith("0x8619026a40") &&
        l.address.toLowerCase() === GMGN_ROUTER &&
        "0x" + tp[1].slice(-40).toLowerCase() === w
      ) {
        router = l;
      }
    }
    parsed.push({ ...f, legs, router });
  });
  const tokenMeta = new Map();
  const metaTokens = [...needMeta];
  if (metaTokens.length) {
    const mres = await bnbBatch(
      metaTokens.flatMap((t) => [
        ["eth_call", [{ to: t, data: "0x313ce567" }, "latest"]],
        ["eth_call", [{ to: t, data: "0x95d89b41" }, "latest"]],
      ])
    ).catch(() => []);
    metaTokens.forEach((t, i) => {
      const dec = mres[i * 2] && mres[i * 2] !== "0x" ? hexNum(mres[i * 2]) : 18;
      tokenMeta.set(t, { dec: dec > 36 ? 18 : dec, sym: decodeAbiString(mres[i * 2 + 1]) || t.slice(0, 6) });
    });
  }
  const trades = [];
  for (const f of parsed) {
    const net = new Map();
    for (const l of f.legs) {
      const meta = tokenMeta.get(l.token) || { dec: 18, sym: l.token.slice(0, 6) };
      const quote = Boolean(QUOTES_EVM[l.token]);
      const amt = hexAmount(l.raw, quote ? 18 : meta.dec);
      const cur = net.get(l.token) || { token: l.token, amount: 0, sym: QUOTES_EVM[l.token] || meta.sym, quote };
      cur.amount += l.dir === "in" ? amt : -amt;
      net.set(l.token, cur);
    }
    const value = hexNum(f.tx.value) / 1e18;
    if (value > 0) net.set("native", { token: "native", amount: -value, sym: "BNB", quote: true });
    else if (f.router) {
      const data = (f.router.data || "").slice(2);
      const hasQuote = [...net.values()].some((x) => x.quote && Math.abs(x.amount) > 0);
      if (!hasQuote && data.length >= 128) {
        const quote = "0x" + f.router.topics[3].slice(-40).toLowerCase();
        if (quote === "0x0000000000000000000000000000000000000000") {
          const outs = [...net.values()].filter((x) => x.amount < 0);
          const ins = [...net.values()].filter((x) => x.amount > 0);
          if (outs.length && !ins.length) {
            const amount = Number(BigInt("0x" + data.slice(64, 128))) / 1e18;
            if (amount > 0) net.set("native", { token: "native", amount, sym: "BNB", quote: true });
          }
        }
      }
    }
    const legs = [...net.values()].filter((x) => Math.abs(x.amount) > 1e-18);
    const ins = legs.filter((x) => x.amount > 0);
    const outs = legs.filter((x) => x.amount < 0);
    if (!ins.length || !outs.length) continue;
    const nqIn = ins.filter((x) => !x.quote);
    const nqOut = outs.filter((x) => !x.quote);
    const qIn = ins.filter((x) => x.quote);
    const qOut = outs.filter((x) => x.quote);
    let side;
    let tok;
    let q;
    if (nqIn.length && !nqOut.length) {
      side = "buy";
      tok = nqIn[0];
      q = qOut[0] || null;
    } else if (nqOut.length && !nqIn.length) {
      side = "sell";
      tok = nqOut[0];
      q = qIn[0] || null;
    } else continue;
    const qAmt = q ? Math.abs(q.amount) : 0;
    trades.push({
      chain: "bnb",
      tx_sig: f.tx.hash.toLowerCase(),
      wallet: w,
      side,
      token_address: tok.token,
      token_symbol: tok.sym,
      token_amount: Math.abs(tok.amount),
      quote_symbol: q ? q.sym : null,
      quote_amount: qAmt,
      usd_value: q ? Number((qAmt * quoteUsdPrice(q.sym, px)).toFixed(2)) : 0,
      ts: f.time,
    });
  }
  return { trades, cursor: cursorNow, backfilled: 1 };
}

export function alchemyKeys(env) {
  const list = [];
  for (const v of [env.ALCHEMY_API_KEYS, env.ALCHEMY_API_KEY_PREMIUM, env.ALCHEMY_API_KEY]) {
    for (const k of String(v || "").split(",")) {
      const t = k.trim();
      if (t && !list.includes(t)) list.push(t);
    }
  }
  return list;
}

const alchemyOff = new Map();
let rotation = 0;

let latestBlockCache = new Map();

async function alchemyRpc(chain, keys, method, params) {
  const host = chain === "base" ? "base-mainnet" : "bnb-mainnet";
  const start = rotation++ % keys.length;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[(start + i) % keys.length];
    try {
      const r = await fetch("https://" + host + ".g.alchemy.com/v2/" + encodeURIComponent(key), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(10000),
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j && !j.error) return { ok: true, result: j.result };
      const msg = String(j?.error?.message || "").toLowerCase();
      if (r.status === 403 || msg.includes("not enabled")) return { ok: false, disabled: true };
    } catch {}
  }
  return { ok: false };
}

export async function latestBlock(chain, env) {
  const c = latestBlockCache.get(chain);
  if (c && Date.now() - c.at < 60000) return c.n;
  const keys = alchemyKeys(env);
  if (!keys.length) return 0;
  const r = await alchemyRpc(chain, keys, "eth_blockNumber", []);
  const n = r.ok ? Number(BigInt(r.result || 0)) : 0;
  if (n) latestBlockCache.set(chain, { n, at: Date.now() });
  return n;
}

// ~15h of blocks, used only when a wallet has no stored block cursor yet.
const LOOKBACK_BLOCKS = { base: 27000, bnb: 120000 };

/**
 * Incremental Alchemy asset transfers with even key rotation.
 * fromBlock = last seen block (small overlap), maxCount small, at most 3 pages.
 * Returns { transfers, head }, { disabled: true } or null on error.
 */
export async function alchemyTransfers(chain, wallet, env, fromBlock = 0) {
  const off = alchemyOff.get(chain);
  if (off && Date.now() - off < 10 * 60 * 1000) return { disabled: true };
  const keys = alchemyKeys(env);
  if (!keys.length) return null;
  const head = await latestBlock(chain, env);
  let from = Number(fromBlock || 0);
  if (!from) from = head ? Math.max(0, head - (LOOKBACK_BLOCKS[chain] || 30000)) : 0;
  else from = Math.max(0, from - 5);
  const fromHex = "0x" + from.toString(16);
  const all = [];
  let disabledAll = true;
  for (const dir of ["fromAddress", "toAddress"]) {
    let pageKey = null;
    for (let page = 0; page < 3; page++) {
      const params = {
        [dir]: wallet,
        category: ["external", "internal", "erc20"],
        fromBlock: fromHex,
        maxCount: "0x64",
        order: "asc",
        withMetadata: true,
      };
      if (pageKey) params.pageKey = pageKey;
      const start = rotation++ % keys.length;
      let res = null;
      for (let i = 0; i < keys.length && !res; i++) {
        const key = keys[(start + i) % keys.length];
        const url =
          "https://" +
          (chain === "base" ? "base-mainnet" : "bnb-mainnet") +
          ".g.alchemy.com/v2/" +
          encodeURIComponent(key);
        try {
          let r = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "alchemy_getAssetTransfers", params: [params] }),
            signal: AbortSignal.timeout(12000),
          });
          let j = await r.json().catch(() => null);
          const msg = String(j?.error?.message || "").toLowerCase();
          if ((!r.ok || j?.error) && (msg.includes("internal") || msg.includes("category"))) {
            r = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "alchemy_getAssetTransfers",
                params: [{ ...params, category: ["external", "erc20"] }],
              }),
              signal: AbortSignal.timeout(12000),
            });
            j = await r.json().catch(() => null);
          }
          if (r.ok && j && !j.error) {
            res = j.result || {};
            disabledAll = false;
          } else if (!(r.status === 403 || msg.includes("not enabled"))) {
            disabledAll = false;
          }
        } catch {
          disabledAll = false;
        }
      }
      if (!res) return disabledAll && dir === "fromAddress" ? { disabled: true } : null;
      all.push(...(res.transfers || []));
      pageKey = res.pageKey || null;
      if (!pageKey) break;
    }
  }
  alchemyOff.delete(chain);
  const seen = new Set();
  const uniq = [];
  for (const t of all) {
    const k = t.uniqueId || [t.hash, t.from, t.to, t.category, t.value].join("|");
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(t);
  }
  uniq.sort((a, b) => Number(BigInt(b.blockNum || 0)) - Number(BigInt(a.blockNum || 0)));
  return { transfers: uniq, head };
}
