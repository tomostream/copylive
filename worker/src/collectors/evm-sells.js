import { QUOTES_EVM } from "../constants.js";
import { alchemyKeys } from "./bnb.js";
import { cacheGet, cachePut } from "../state.js";

let sellKeyRotation = 0;

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const WITHDRAWAL = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65";
const ROUTERS = new Set([
  "0x1de460f363af910f51726def188f9004276bf4bc", // GMGN BNB
  "0xd8ba9d1a99fc21f0eca24e9b85737c28a194a4e2", // GMGN Base
  "0x01a21c857a3219991fba2b1a2824b1b758966b54",
  "0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0", // Flap
  "0x5c952063c7fc8610ffdb798152d69f0b9550762b", // Four.meme
  "0xf251f83e40a78868fcfa3fa4599dad6494e46034",
  "0xec4549cadce5da21df6e6422d448034b5233bfbc",
  "0x10ed43c718714eb63d5aa57b78b54704e256024e",
  "0x13f4ea83d0bd40e75c8222255bc855a974568dd4",
  "0x1b81d678ffb9c0263b24a97847620c99d213eb14",
  "0x498581ff718922c3f8e6a244956af099b2652b2b",
  "0x2626664c2603336e57b271c5c0b26f421741e481",
  "0x6ff5693b99212da76ad316178a184ab56d299b43",
  "0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad",
  "0x111111125421ca6dc452d289314280a0f8842a65",
]);
const cache = new Map();
const lower = (v) => String(v || "").toLowerCase();
const isNative = (t) => t.category === "external" || t.category === "internal";
const isQuote = (t) => isNative(t) || Boolean(QUOTES_EVM[(t.rawContract?.address || "").toLowerCase()]);

export function removeIntermediateTransfers(transfers, wallet) {
  const w = lower(wallet);
  const removed = new Set();
  const groups = new Map();
  for (const t of transfers) {
    if (t.category !== "erc20" || isQuote(t) || !(Number(t.value) > 0)) continue;
    const token = lower(t.rawContract?.address);
    if (!token) continue;
    const key = lower(t.hash) + "|" + token;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const g of groups.values()) {
    let net = 0,
      total = 0,
      hasIn = false,
      hasOut = false;
    for (const t of g) {
      const v = Number(t.value);
      total += v;
      if (lower(t.from) === w) {
        net -= v;
        hasOut = true;
      } else {
        net += v;
        hasIn = true;
      }
    }
    if (hasIn && hasOut && Math.abs(net) <= Math.max(1e-12, total * 1e-9)) {
      for (const t of g) removed.add(t);
    }
  }
  return removed.size ? transfers.filter((t) => !removed.has(t)) : transfers;
}

function amount(hex, decimals = 18) {
  try {
    return hex && hex !== "0x" ? Number(BigInt(hex)) / 10 ** decimals : 0;
  } catch {
    return 0;
  }
}

function tracedPayout(trace, w) {
  if (!trace || lower(trace.from) !== w || trace.error) return { value: 0, sender: null };
  let value = 0,
    sender = null;
  const walk = (n) => {
    if (!n || n.error) return;
    const type = String(n.type || "CALL").toUpperCase();
    const v = amount(n.value);
    if (
      v > 0 &&
      lower(n.to) === w &&
      lower(n.from) !== w &&
      type !== "DELEGATECALL" &&
      type !== "CALLCODE" &&
      type !== "STATICCALL"
    ) {
      value += v;
      sender = lower(n.from);
    }
    for (const c of n.calls || []) walk(c);
  };
  walk(trace);
  return { value, sender };
}

function receiptPayout(rc, chain, w, candidates) {
  if (!rc || rc.status === "0x0" || lower(rc.from) !== w) return null;
  const wrapped =
    chain === "base" ? "0x4200000000000000000000000000000000000006" : "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
  const native = chain === "base" ? "ETH" : "BNB";
  const direct = new Map();
  let withdrawn = 0,
    lastWrapped = 0;
  const router =
    ROUTERS.has(lower(rc.to)) ||
    candidates.some((t) => ROUTERS.has(lower(t.to))) ||
    (rc.logs || []).some((l) =>
      ["0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0", "0x5c952063c7fc8610ffdb798152d69f0b9550762b"].includes(
        lower(l.address)
      )
    );
  for (const l of rc.logs || []) {
    const a = lower(l.address);
    const tp = l.topics || [];
    if ((l.data || "").length !== 66) continue;
    if (tp[0] === TRANSFER && tp.length === 3 && QUOTES_EVM[a]) {
      const dec = chain === "base" && a !== wrapped ? 6 : 18;
      const v = amount(l.data, dec);
      const from = "0x" + lower(tp[1]).slice(-40);
      const to = "0x" + lower(tp[2]).slice(-40);
      if (to === w || from === w) direct.set(a, (direct.get(a) || 0) + (to === w ? v : 0) - (from === w ? v : 0));
      if (a === wrapped) lastWrapped = v;
    } else if (tp[0] === WITHDRAWAL && a === wrapped) {
      const from = "0x" + lower(tp[1]).slice(-40);
      if (router || from === w) withdrawn += amount(l.data);
    }
  }
  for (const [a, v] of direct) {
    if (v > 0)
      return { from: lower(rc.to), category: "erc20", asset: QUOTES_EVM[a], value: v, rawContract: { address: a } };
  }
  const value = withdrawn || (router ? lastWrapped : 0);
  return value > 0
    ? { from: lower(rc.to), category: "internal", asset: native, value, rawContract: { address: null } }
    : null;
}

async function batch(url, calls) {
  const result = new Map();
  const chunks = [];
  for (let i = 0; i < calls.length; i += 40) chunks.push(calls.slice(i, i + 40));
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(chunk.map((c, id) => ({ jsonrpc: "2.0", id, method: c.method, params: c.params }))),
          signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) return;
        const j = await r.json();
        if (!Array.isArray(j)) return;
        for (const x of j) {
          if (chunk[x.id] && x.result) result.set(chunk[x.id].hash, x.result);
        }
      } catch {
        // Keep the transfers already collected if a fallback request fails.
      }
    })
  );
  return result;
}

/** Recover sells whose proceeds are native currency or were outside the incoming transfer window. */
export async function enrichEvmSells(transfers, chain, wallet, env, existing = null) {
  const w = lower(wallet);
  const groups = new Map();
  for (const t of transfers) {
    if (!t.hash || !(Number(t.value) > 0)) continue;
    const h = lower(t.hash);
    if (!groups.has(h)) groups.set(h, []);
    groups.get(h).push(t);
  }
  const candidates = [];
  const additions = [];
  const remember = (key, value) => {
    if (cache.size >= 5000) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  };
  for (const [h, ls] of groups) {
    const outs = ls.filter((t) => lower(t.from) === w && !isQuote(t));
    if (!outs.length) continue;
    if (ls.some((t) => lower(t.from) !== w)) continue;
    if (existing?.has(chain + "|" + h)) continue;
    const key = chain + "|" + w + "|" + h;
    if (cache.has(key)) {
      const c = cache.get(key);
      if (c) additions.push(c);
      continue;
    }
    // Permanent per-tx cache (Cache API, 30 days, refreshed on hit) so a tx is traced at most once.
    const stored = await cacheGet("sell/" + key.replace(/\|/g, "/"));
    if (stored && stored.done) {
      remember(key, stored.payout || null);
      if (stored.payout) additions.push(stored.payout);
      continue;
    }
    candidates.push({
      h,
      key,
      outs,
      ts: Date.parse(ls[0].metadata?.blockTimestamp || 0) || 0,
      metadata: ls[0].metadata,
      blockNum: ls[0].blockNum,
    });
  }
  if (!candidates.length) return additions.length ? [...transfers, ...additions] : transfers;
  const priority = (c) => (c.outs.some((t) => ROUTERS.has(lower(t.to))) ? 1 : 0);
  candidates.sort((a, b) => priority(b) - priority(a) || b.ts - a.ts);
  // Incremental windows are small; cap traces per poll.
  const selected = candidates.slice(0, 12);
  const keys = alchemyKeys(env);
  if (!keys.length) return [...transfers, ...additions];
  const url =
    "https://" +
    (chain === "base" ? "base-mainnet" : "bnb-mainnet") +
    ".g.alchemy.com/v2/" +
    encodeURIComponent(keys[sellKeyRotation++ % keys.length]);
  const traces = await batch(
    url,
    selected.map((c) => ({ hash: c.h, method: "debug_traceTransaction", params: [c.h, { tracer: "callTracer" }] }))
  );
  const needReceipt = selected.filter((c) => {
    const tr = traces.get(c.h);
    if (!tr) return true;
    // Only inspect transactions initiated by this wallet; ignore spam and address poisoning.
    return lower(tr.from) === w && !tr.error && tracedPayout(tr, w).value === 0;
  });
  const receipts = needReceipt.length
    ? await batch(
        url,
        needReceipt.map((c) => ({ hash: c.h, method: "eth_getTransactionReceipt", params: [c.h] }))
      )
    : new Map();
  for (const c of selected) {
    const tr = traces.get(c.h);
    const rc = receipts.get(c.h);
    let payout = null;
    const p = tracedPayout(tr, w);
    if (p.value > 0) {
      payout = {
        from: p.sender,
        category: "internal",
        asset: chain === "base" ? "ETH" : "BNB",
        value: p.value,
        rawContract: { address: null },
      };
    } else if (rc) {
      payout = receiptPayout(rc, chain, w, c.outs);
      // A successful trace is authoritative for native payouts; only recover missing ERC-20 proceeds.
      if (tr && payout?.category === "internal") payout = null;
    }
    const synthetic = payout
      ? { ...payout, hash: c.h, to: w, blockNum: c.blockNum, metadata: c.metadata, uniqueId: c.h + ":recovered" }
      : null;
    if (tr || rc) {
      remember(c.key, synthetic);
      await cachePut("sell/" + c.key.replace(/\|/g, "/"), { done: true, payout: synthetic }, 30 * 86400);
    }
    if (synthetic) additions.push(synthetic);
  }
  return [...transfers, ...additions];
}
