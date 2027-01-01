/**
 * Solana swap helpers: Jupiter quote formatting, fee estimation, and web3.js loader.
 */
import { C } from "../config.js";
import { tokenText } from "../format.js";
import { SW, fromUnits, swNativeDec } from "./index.js";

export function swSolFee(quote, t, side) {
  if (quote.platformFee && Number(quote.platformFee.feeBps) > 0)
    return (Number(quote.platformFee.feeBps) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
  const steps = (quote.routePlan || []).map((r) => r.swapInfo).filter(Boolean);
  const fees = new Map();
  for (const st of steps) {
    if (st.feeAmount == null || !st.feeMint || !/^\d+$/.test(String(st.feeAmount))) continue;
    const amount = BigInt(st.feeAmount);
    if (amount <= 0n) continue;
    fees.set(st.feeMint, (fees.get(st.feeMint) || 0n) + amount);
  }
  if (fees.size === 1) {
    const [mint, amount] = [...fees][0];
    let dec = null,
      sym = "";
    if (mint === C.solana.solMint) {
      dec = 9;
      sym = "SOL";
    } else if (mint === C.solana.usdcMint) {
      dec = 6;
      sym = "USDC";
    } else if (mint === t.mint && SW.token && SW.token.mint === t.mint && SW.decimals != null) {
      dec = SW.decimals;
      sym = tokenText(t);
    }
    if (dec != null) {
      const n = Number(fromUnits(amount, dec, 18));
      return "~" + n.toLocaleString("en-US", { maximumFractionDigits: 9, maximumSignificantDigits: 3 }) + " " + sym;
    }
  }
  return fees.size === 0 ? "~0.000005 SOL" : "";
}
export function swFormatSolQuote(t, side, amount, bps, quote) {
  const tokenDecimals = SW.decimals;
  const outDecimals = side === "buy" ? tokenDecimals : swNativeDec(t.chain);
  const labels = [...new Set((quote.routePlan || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean))];
  const pf = quote.platformFee && quote.platformFee.feeBps;
  let fees = 0;
  for (const r of quote.routePlan || []) if (r.swapInfo && r.swapInfo.feeAmount != null) fees++;
  return {
    chain: t.chain,
    side,
    mint: t.mint,
    amount: amount.toString(),
    out: String(quote.outAmount),
    minOut: String(quote.otherAmountThreshold),
    outDecimals,
    impact: quote.priceImpactPct != null ? Math.abs(Number(quote.priceImpactPct)) * 100 : null,
    fee: swSolFee(quote, t, side),
    route: labels.join(" + ") || "Jupiter",
    via: "Jupiter",
    raw: quote,
    bps,
    at: Date.now(),
  };
}

let solWeb3Loading = null;
export function swSolWeb3() {
  if (window.solanaWeb3) return Promise.resolve(window.solanaWeb3);
  if (!solWeb3Loading)
    solWeb3Loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/@solana/web3.js@1.95.3/lib/index.iife.min.js";
      s.onload = () =>
        window.solanaWeb3 ? resolve(window.solanaWeb3) : reject(new Error("Could not load transaction signer"));
      s.onerror = () => {
        s.remove();
        solWeb3Loading = null;
        reject(new Error("Could not load transaction signer"));
      };
      document.head.appendChild(s);
    });
  return solWeb3Loading;
}
export function from64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
export function to64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
