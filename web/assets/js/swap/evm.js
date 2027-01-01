/**
 * EVM swap helpers: Uniswap/PancakeSwap/Aerodrome ABI encoding, route candidates,
 * calldata construction, and transaction receipt polling.
 */
import { chainLabel, sleep } from "../utils.js";
import { ensureEvmChain } from "../wallet.js";
import { tokenText } from "../format.js";
import { SW, ABI_S, DEX, abWord, abBytes, abAddrs, abWords, swRpc, swNative, evCall } from "./index.js";

export function swCandidates(t, side) {
  const d = DEX[t.chain],
    token = t.mint;
  const paths = [[d.wrapped, token]];
  if (token.toLowerCase() !== d.stable.toLowerCase()) paths.push([d.wrapped, d.stable, token]);
  const out = [];
  for (const p0 of paths) {
    const path = side === "buy" ? p0 : [...p0].reverse();
    const names = (a) =>
      a
        .map((x) =>
          x.toLowerCase() === d.wrapped.toLowerCase()
            ? swNative(t.chain)
            : x.toLowerCase() === d.stable.toLowerCase()
              ? d.stableName
              : tokenText(t)
        )
        .join(" → ");
    out.push({
      type: "v2",
      path,
      via: d.name,
      router: d.v2,
      fee: t.chain === "base" ? "0.30%" : "0.25%",
      route: d.name + " V2 · " + names(path),
    });
    for (const fee of d.fees) {
      const fees = path.slice(1).map((x, i) => {
        if (path.length === 2) return fee;
        const a = path[i].toLowerCase(),
          b = path[i + 1].toLowerCase();
        const bridge =
          (a === d.wrapped.toLowerCase() && b === d.stable.toLowerCase()) ||
          (b === d.wrapped.toLowerCase() && a === d.stable.toLowerCase());
        return bridge ? d.bridgeFee : fee;
      });
      out.push({
        type: "v3",
        path,
        fees,
        via: d.name,
        router: d.v3,
        fee: fees.reduce((a, b) => a + b, 0) / 10000 + "%",
        route: d.name + " V3 · " + names(path),
      });
    }
  }
  if (t.chain === "base")
    for (const p0 of paths)
      for (const stable of [false, true]) {
        const path = side === "buy" ? p0 : [...p0].reverse();
        out.push({
          type: "aero",
          path,
          stable,
          via: "Aerodrome",
          router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
          fee: "Pool fee",
          route:
            "Aerodrome · " +
            path
              .map((x) =>
                x.toLowerCase() === d.wrapped.toLowerCase()
                  ? "ETH"
                  : x.toLowerCase() === d.stable.toLowerCase()
                    ? "USDC"
                    : tokenText(t)
              )
              .join(" → "),
        });
      }
  return out;
}
export function swRouteBytes(c) {
  return c.path
    .map((a, i) => a.slice(2).toLowerCase() + (i < c.path.length - 1 ? c.fees[i].toString(16).padStart(6, "0") : ""))
    .join("");
}
export function swAeroRoutes(c) {
  let s = abWord(c.path.length - 1);
  for (let i = 0; i < c.path.length - 1; i++)
    s +=
      abWord(c.path[i]) +
      abWord(c.path[i + 1]) +
      abWord(!!c.stable) +
      abWord("0x420DD381b31aEf6683db6B902084cB0FFECe40Da");
  return s;
}
export function swEvmQuoteCall(t, c, amount) {
  if (c.type === "v3")
    return evCall(DEX[t.chain].quoter, ABI_S.quoteV3 + abWord(64) + abWord(amount) + abBytes(swRouteBytes(c)));
  if (c.type === "v2") return evCall(c.router, ABI_S.quoteV2 + abWord(amount) + abWord(64) + abAddrs(c.path));
  return evCall(c.router, ABI_S.quoteAero + abWord(amount) + abWord(64) + swAeroRoutes(c));
}
export function swEvmOutput(c, r) {
  if (!r || r.error || !r.result || r.result === "0x") return 0n;
  const w = abWords(r.result);
  if (c.type === "v3") return w[0] || 0n;
  const start = Number(w[0] || 0n) / 32;
  const len = Number(w[start] || 0n);
  return len > 0 ? w[start + len] || 0n : 0n;
}

export function swEncodeMulti(c, calls) {
  let heads = "",
    tails = "",
    offset = calls.length * 32;
  for (const call of calls) {
    const d = abBytes(call);
    heads += abWord(offset);
    tails += d;
    offset += d.length / 2;
  }
  const arr = abWord(calls.length) + heads + tails;
  const deadline = Math.floor(Date.now() / 1000) + 600;
  return c === "base" ? ABI_S.multiBase + abWord(deadline) + abWord(64) + arr : ABI_S.multiBnb + abWord(32) + arr;
}
export function swEvmTx(q, user) {
  const c = q.candidate,
    buy = q.side === "buy",
    amount = BigInt(q.amount),
    min = BigInt(q.minOut);
  const deadline = Math.floor(Date.now() / 1000) + 600;
  let data;
  if (c.type === "v2" || c.type === "aero") {
    const routes = c.type === "v2" ? abAddrs(c.path) : swAeroRoutes(c);
    if (buy)
      data =
        (c.type === "v2" ? ABI_S.v2Buy : ABI_S.aeroBuy) +
        abWord(min) +
        abWord(128) +
        abWord(user) +
        abWord(deadline) +
        routes;
    else
      data =
        (c.type === "v2" ? ABI_S.v2Sell : ABI_S.aeroSell) +
        abWord(amount) +
        abWord(min) +
        abWord(160) +
        abWord(user) +
        abWord(deadline) +
        routes;
  } else {
    const recipient = buy ? user : c.router;
    let tuple;
    if (q.chain === "base")
      tuple = abWord(128) + abWord(recipient) + abWord(amount) + abWord(min) + abBytes(swRouteBytes(c));
    else
      tuple =
        abWord(160) + abWord(recipient) + abWord(deadline) + abWord(amount) + abWord(min) + abBytes(swRouteBytes(c));
    const swap = (q.chain === "base" ? ABI_S.baseV3 : ABI_S.bnbV3) + abWord(32) + tuple;
    const calls = [swap];
    if (!buy) calls.push(ABI_S.unwrap + abWord(min) + abWord(user));
    data = swEncodeMulti(q.chain, calls);
  }
  return { from: user, to: c.router, data, value: buy ? "0x" + amount.toString(16) : "0x0" };
}

export async function swEvmReceipt(chain, hash) {
  for (let i = 0; i < 60; i++) {
    await sleep(i === 0 ? 1200 : 2000);
    let r;
    try {
      r = (await swRpc(chain, [{ method: "eth_getTransactionReceipt", params: [hash] }]))[0].result;
    } catch (e) {
      continue;
    }
    if (r) {
      if (r.status !== "0x1") {
        const e = new Error("Transaction reverted on chain");
        e.tx = hash;
        throw e;
      }
      return r;
    }
  }
  const e = new Error("Transaction is still pending. Check the transaction link before trying again.");
  e.tx = hash;
  e.pending = true;
  throw e;
}
export async function swCheckEvm(w, chain) {
  if (!(await ensureEvmChain(chain))) throw new Error("Switch to " + chainLabel(chain) + " to continue");
  const accounts = await w.provider.request({ method: "eth_accounts" });
  if (!accounts || !accounts[0] || accounts[0].toLowerCase() !== w.address.toLowerCase())
    throw new Error("Connected wallet changed. Reconnect your wallet.");
}
