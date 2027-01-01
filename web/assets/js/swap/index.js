/**
 * Integrated CopyLive swap panel: token metadata, balances, multi-DEX quote
 * aggregation, and Solana/EVM execution.
 */
import { C } from "../config.js";
import { state, store, getSettings, recordCopyTrade, txLink } from "../state.js";
import { $, esc, short, chainLabel, toast, sleep } from "../utils.js";
import { fmtNum, usd, priceText, tokenText, tokenLabel, tokenUnknown } from "../format.js";
import { LD, ldCacheGet } from "../api.js";
import { feedChainsFor } from "../feed.js";
import { renderTokenBar } from "../tokenbar.js";
import { openWalletModal, ensureEvmChain } from "../wallet.js";
import { swSolFee, swFormatSolQuote, swSolWeb3, from64, to64 } from "./solana.js";
import { swCandidates, swEvmQuoteCall, swEvmOutput, swEvmTx, swEvmReceipt, swCheckEvm } from "./evm.js";

export const SW = {
  token: null,
  side: "buy",
  amount: "",
  rawOverride: null,
  slippage: 1,
  seq: 0,
  tokenSeq: 0,
  balanceSeq: 0,
  quote: null,
  market: null,
  decimals: null,
  balance: null,
  busy: false,
  review: false,
  error: "",
  loading: false,
  timer: null,
  result: null,
};

export const ABI_S = {
  decimals: "0x313ce567",
  balanceOf: "0x70a08231",
  allowance: "0xdd62ed3e",
  approve: "0x095ea7b3",
  quoteV3: "0xcdca1753",
  quoteV2: "0xd06ca61f",
  quoteAero: "0x5509a1ac",
  v2Buy: "0x7ff36ab5",
  v2Sell: "0x18cbafe5",
  aeroBuy: "0x903638a4",
  aeroSell: "0xc6b7f1b6",
  baseV3: "0xb858183f",
  bnbV3: "0xc04b8d59",
  multiBase: "0x5ae401dc",
  multiBnb: "0xac9650d8",
  unwrap: "0x49404b7c",
  refund: "0x12210e8a",
  WETH: "0x4aa4a4fc",
  weth: "0x3fc8cef3",
  v4quote: "0xaa9d21cb",
  execute: "0x3593564c",
  permitAllowance: "0x927da105",
  permitApprove: "0x87517c45",
};
export const DEX = {
  base: {
    wrapped: "0x4200000000000000000000000000000000000006",
    stable: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    native: "ETH",
    wrappedName: "WETH",
    stableName: "USDC",
    v2: "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24",
    v3: "0x2626664c2603336E57B271c5C0b26F421741e481",
    quoter: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
    fees: [500, 3000, 100, 10000],
    bridgeFee: 500,
    name: "Uniswap",
  },
  bnb: {
    wrapped: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
    stable: "0x55d398326f99059fF775485246999027B3197955",
    native: "BNB",
    wrappedName: "WBNB",
    stableName: "USDT",
    v2: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
    v3: "0x1b81D678ffb9C0263b24A97847620C99d213eB14",
    quoter: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
    fees: [2500, 500, 100, 10000],
    bridgeFee: 100,
    name: "PancakeSwap",
  },
};

export const abWord = (v) => {
  if (typeof v === "boolean") v = v ? 1 : 0;
  if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) return v.slice(2).toLowerCase().padStart(64, "0");
  return BigInt(v).toString(16).padStart(64, "0");
};
export const abBytes = (h) => {
  h = h.replace(/^0x/, "");
  return abWord(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, "0");
};
export const abAddrs = (a) => abWord(a.length) + a.map(abWord).join("");
export const abWords = (h) => {
  h = (h || "0x").replace(/^0x/, "");
  const a = [];
  for (let i = 0; i + 64 <= h.length; i += 64) a.push(BigInt("0x" + h.slice(i, i + 64)));
  return a;
};

export function toUnits(value, decimals) {
  const s = String(value ?? "").trim();
  if (!/^\d*\.?\d*$/.test(s) || !s || s === ".") throw new Error("Enter a valid amount");
  const [a, b = ""] = s.split(".");
  if (b.length > decimals && /[1-9]/.test(b.slice(decimals))) throw new Error("Too many decimal places");
  return BigInt(a || "0") * 10n ** BigInt(decimals) + BigInt((b.slice(0, decimals) || "").padEnd(decimals, "0") || "0");
}
export function fromUnits(v, decimals, max = 8) {
  if (v == null) return "";
  const neg = v < 0n;
  if (neg) v = -v;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  let f = frac.slice(0, max);
  if (whole === 0n && !/[1-9]/.test(f) && frac) {
    const first = frac.search(/[1-9]/);
    f = frac.slice(0, first + 4);
  }
  f = f.replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (f ? "." + f : "");
}
export function swapNum(v) {
  if (v == null || !isFinite(Number(v))) return "—";
  const n = Number(v);
  if (n === 0) return "0";
  if (Math.abs(n) >= 1000) return fmtNum(n);
  return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}
const SW_QUOTE_ERROR = "We couldn't load a quote right now. Please try again.";
const SW_NO_ROUTE = "There isn't enough liquidity to trade this token here right now.";
const SW_CURVE = "This token is still on its launchpad bonding curve";

function swFriendlyError(error, transaction = false) {
  const msg = String((error && typeof error === "object" ? error.message : error) || "");
  const allowed = new Set([
    "Enter a valid amount",
    "Too many decimal places",
    "Enter an amount",
    "Slippage must be between 0.01% and 50%",
    "Token details are still loading",
    SW_QUOTE_ERROR,
    SW_NO_ROUTE,
    SW_CURVE,
    "We could not prepare this swap. Please try again.",
    "Connected wallet changed. Reconnect your wallet.",
    "Solana rejected the transaction. No successful swap was recorded.",
    "Transaction is still pending. Check the transaction link before trying again.",
    "Could not check token approval",
    "Swap simulation failed. Refresh the quote or check your balance.",
    "Transaction reverted on chain",
    "Transaction failed on Solana",
  ]);
  if (allowed.has(msg) || /^Switch to .+ to continue$/.test(msg) || / does not support transaction signing$/.test(msg))
    return msg;
  if (/^(No liquidity|No Jupiter route|No route available|Could not find any route)/i.test(msg)) return SW_NO_ROUTE;
  if (transaction) return "We couldn't complete this swap. Please refresh the quote and try again.";
  return SW_QUOTE_ERROR;
}

export async function swApi(op, data) {
  const readOnly =
    op === "market" ||
    op === "quote" ||
    (op === "rpc" && Array.isArray(data.calls) && data.calls.every((c) => c.method !== "sendTransaction"));
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(C.api + "?action=swap", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, ...data }),
        cache: "no-store",
      });
    } catch (e) {
      if (readOnly && attempt === 0) {
        await sleep(350 + Math.random() * 150);
        continue;
      }
      throw new Error(SW_QUOTE_ERROR);
    }
    if (readOnly && attempt === 0 && [408, 429, 500, 502, 503, 504].includes(r.status)) {
      await sleep(350 + Math.random() * 150);
      continue;
    }
    let j;
    try {
      j = await r.json();
    } catch (e) {
      throw new Error(SW_QUOTE_ERROR);
    }
    if (!j || !r.ok || j.error) {
      const message = j && typeof j.error === "string" ? j.error : "";
      if (/^(No liquidity|No Jupiter route|No route available|Could not find any route)/i.test(message))
        throw new Error(SW_NO_ROUTE);
      if (op === "build") throw new Error("We could not prepare this swap. Please try again.");
      throw new Error(SW_QUOTE_ERROR);
    }
    return j;
  }
}
export const evCall = (to, data) => ({ method: "eth_call", params: [{ to, data }, "latest"] });
export async function swRpc(chain, calls) {
  const chunks = [];
  for (let i = 0; i < calls.length; i += 40) chunks.push(calls.slice(i, i + 40));
  const out = await Promise.all(chunks.map((c) => swApi("rpc", { chain, calls: c })));
  return out.flatMap((x) => x.results);
}
export function swWallet(chain = SW.token && SW.token.chain) {
  return chain === "solana" ? state.wallets.solana : state.wallets.evm;
}
export function swKind() {
  return SW.token && SW.token.chain === "solana" ? "solana" : "evm";
}
export function swNative(chain) {
  return chain === "solana" ? "SOL" : chain === "bnb" ? "BNB" : "ETH";
}
export function swNativeDec(chain) {
  return chain === "solana" ? 9 : 18;
}
export function swRoot() {
  return $("tradePanel");
}
export function swQ(s) {
  return swRoot().querySelector(s);
}

export function swPlace() {
  const p = swRoot(),
    modal = $("evmModal");
  if (!p) return;
  const mobile = window.innerWidth <= 900;
  if (mobile) {
    if (p.parentElement !== $("evmBody")) {
      p.hidden = true;
      $("evmBody").replaceChildren(p);
    }
  } else {
    const dock = $("tradeDock");
    if (p.parentElement !== dock) {
      dock.appendChild(p);
      p.hidden = false;
    }
    modal.hidden = true;
  }
}
export function swOpen(t, side = "buy", explicit = true) {
  if (!t || !t.mint || t.mint === "native" || !C.chains[t.chain]) return;
  if (SW.busy) {
    if (window.innerWidth <= 900) {
      swPlace();
      swRoot().hidden = false;
      $("evmModal").hidden = false;
    }
    return;
  }
  const same = SW.token && SW.token.chain === t.chain && SW.token.mint.toLowerCase() === t.mint.toLowerCase();
  const st = getSettings();
  if (!same || SW.side !== side) {
    SW.side = side === "sell" ? "sell" : "buy";
    SW.amount = SW.side === "buy" ? String(st.buy[t.chain] || "") : "";
    SW.rawOverride = null;
    SW.quote = null;
    SW.error = "";
    SW.review = false;
    SW.result = null;
  }
  if (!same) {
    const early = swRoot();
    if (early && early.dataset.early) {
      const ea = $("swAmount"),
        es = $("swSlippage");
      if (ea && ea.value !== early.dataset.defaultAmount) SW.draftAmount = ea.value.trim();
      if (es && es.value !== "1") SW.draftSlippage = es.value.trim();
      delete early.dataset.early;
    }
    SW.token = { ...t };
    SW.market = null;
    SW.decimals = null;
    SW.balance = null;
    SW.slippage = Number(st.slippage ?? 1);
    SW.loading = SW.side === "buy";
    SW.error = "";
    if (SW.draftAmount != null && SW.side === "buy") {
      SW.amount = SW.draftAmount;
      SW.draftAmount = null;
    }
    if (SW.draftSlippage != null) {
      SW.slippage = SW.draftSlippage;
      SW.draftSlippage = null;
    }
    const known = store.get("copylive.decimals:" + t.chain + ":" + t.mint, null);
    if (Number.isInteger(known)) SW.decimals = known;
    SW.tokenSeq++;
    SW.seq++;
    swPrefetchQuote(SW.token);
    swBuild();
    swLoadToken();
  } else {
    SW.token = { ...SW.token, ...t };
    swBuild();
    if (SW.decimals == null) swLoadToken();
    else {
      swLoadBalances();
      swSchedule(0);
    }
  }
  if (explicit) {
    SW.explicitSelection = true;
    SW.room = state.selected;
  } else if (SW.room !== state.selected) {
    SW.explicitSelection = false;
    SW.room = state.selected;
  }
  swPlace();
  if (explicit) {
    if (window.innerWidth <= 900) {
      swRoot().hidden = false;
      $("evmModal").hidden = false;
    } else {
      swRoot().hidden = false;
      $("tradeDock").classList.toggle("profile-dock", !!document.body.classList.contains("page-open"));
    }
  }
}
export const SW_PRE = { seq: 0, id: null };
export function swSavedToken(id) {
  if (!id) return null;
  const v = store.get("copylive.lastToken:" + id, null);
  if (v && v.mint && C.chains[v.chain]) return v;
  const cached = ldCacheGet(C.api + "?action=streamers");
  const s = state.streamers.find((x) => x.id === id) || ((cached && cached.streamers) || []).find((x) => x.id === id);
  const chains = s && s.wallets ? feedChainsFor(s) : ["solana", "base", "bnb"];
  for (const c of chains) {
    const j = ldCacheGet(C.api + "?action=trades&feed=1&id=" + encodeURIComponent(id) + "&chain=" + c);
    if (j && !j.error) {
      const t = j.lastBuy || (j.trades || []).find((x) => x.side === "buy") || (j.trades || [])[0];
      if (t && t.mint && C.chains[t.chain]) return t;
    }
  }
  const ov = state.overview || ldCacheGet(C.api + "?action=overview");
  const row = ov && ov.pnl && ov.pnl.find((x) => x.id === id);
  const t = row && (row.lastBuy || row.lastToken);
  return t && t.mint && C.chains[t.chain] ? t : null;
}
export function swRememberToken() {
  if (!state.selected) return;
  store.set("copylive.lastStreamer", state.selected);
  const t = state.current;
  if (t && t.mint && t.mint !== "native") {
    store.set("copylive.lastToken:" + state.selected, {
      chain: t.chain,
      mint: t.mint,
      symbol: t.symbol,
      icon: t.icon || null,
      tokenName: t.tokenName || null,
      side: t.side || "buy",
      time: t.time || 0,
      unknownSymbol: !!t.unknownSymbol,
    });
  }
}
export function swPreload(id, explicitId = true) {
  const seq = ++SW_PRE.seq;
  SW_PRE.id = id || null;
  const local = swSavedToken(id);
  if (local && !SW.busy) {
    swOpen(local, "buy", false);
    if (state.selected === id && !state.current) {
      state.current = local;
      renderTokenBar();
    }
  }
  const params = new URLSearchParams({ action: "preload" });
  if (explicitId && id) params.set("id", id);
  if (state.chain !== "all") params.set("chain", state.chain);
  fetch(C.api + "?" + params.toString(), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (seq !== SW_PRE.seq || !j || !j.token || !j.token.mint || SW.busy) return;
      if (state.selected && state.selected !== j.id) return;
      if (SW.feedReadyFor === j.id && state.selected === j.id) return;
      if (SW.explicitSelection) return;
      const t = j.token;
      if (!state.selected) {
        if (!SW.token && !document.body.classList.contains("welcome-mode")) swOpen(t, "buy", false);
        return;
      }
      if (!state.tokenPicked) {
        // Prefer a newer saved token only if its timestamp is actually later.
        if (!state.current || (Number(t.time) || 0) >= (Number(state.current.time) || 0)) state.current = t;
        renderTokenBar();
      }
    })
    .catch(() => {});
}
export function swPendingChain() {
  if (state.chain !== "all" && C.chains[state.chain]) return state.chain;
  return state.selected && C.chains[state.feedChain] ? state.feedChain : "solana";
}
export function swPendingBuild() {
  const p = swRoot();
  const st = getSettings(),
    chain = swPendingChain();
  // Keep the initial static panel and any values the user already entered.
  const oldAmount = $("swAmount"),
    oldSlip = $("swSlippage");
  if (p.dataset.early) {
    if (oldAmount && oldAmount.value !== p.dataset.defaultAmount) SW.draftAmount = oldAmount.value.trim();
    if (oldSlip && oldSlip.value !== "1") SW.draftSlippage = oldSlip.value.trim();
    delete p.dataset.early;
  }
  const loading = (!state.loaded && !state.streamersFailed) || (state.feedLoading && LD.sections.has("feed"));
  const amount = SW.draftAmount != null ? SW.draftAmount : String(st.buy[chain] || "");
  SW.amount = amount;
  SW.slippage = SW.draftSlippage != null ? SW.draftSlippage : Number(st.slippage ?? 1);
  const w = state.wallets[chain === "solana" ? "solana" : "evm"];
  p.innerHTML =
    '<div class="sw-head"><div class="sw-token">' +
    (loading
      ? '<span class="skel sw-skel-icon"></span><span class="sw-token-text"><span class="skel sw-skel-name"></span><span class="skel sw-skel-price"></span></span>'
      : '<span class="sw-token-text"><strong class="ellipsis">Select a token to trade</strong><span class="sw-price" id="swPrice">—</span></span>') +
    '</div><div class="seg sw-sides" role="group" aria-label="Trade side"><button class="seg-btn is-active" data-sw-side="buy" aria-pressed="true">Buy</button><button class="seg-btn" data-sw-side="sell" aria-pressed="false">Sell</button></div></div>' +
    '<div class="sw-amount-row"><label class="sw-input"><input id="swAmount" type="text" inputmode="decimal" autocomplete="off" aria-label="Amount" placeholder="0.0" value="' +
    esc(amount) +
    '"><span>' +
    swNative(chain) +
    "</span></label>" +
    '<div class="sw-presets">' +
    { solana: ["0.1", "0.5", "1"], base: ["0.005", "0.01", "0.05"], bnb: ["0.02", "0.05", "0.1"] }[chain]
      .map((v) => '<button class="sw-preset" data-sw-preset="' + v + '">' + v + "</button>")
      .join("") +
    "</div></div>" +
    '<div class="sw-meta"><span id="swBalance">Balance —</span><label class="sw-slip"><span>Slippage</span><span class="sw-slip-input"><input id="swSlippage" type="text" inputmode="decimal" aria-label="Slippage percentage" value="' +
    esc(SW.slippage) +
    '"><span>%</span></span></label></div>' +
    '<div class="sw-quote" id="swQuote" aria-live="polite">' +
    (loading ? swQuoteSkeleton : '<div class="sw-quote-empty">Select a token to get a quote</div>') +
    "</div>" +
    '<button class="btn sw-action btn-buy" id="swAction"' +
    (w ? " disabled>Select a token" : ">Connect wallet") +
    "</button>" +
    '<div class="sw-result" id="swResult" hidden></div>';
}

export function swBuild() {
  const p = swRoot(),
    t = SW.token;
  if (!t) {
    swPendingBuild();
    return;
  }
  const buy = SW.side === "buy";
  const presets = buy
    ? { solana: ["0.1", "0.5", "1"], base: ["0.005", "0.01", "0.05"], bnb: ["0.02", "0.05", "0.1"] }[t.chain]
        .map((v) => '<button class="sw-preset" data-sw-preset="' + v + '">' + v + "</button>")
        .join("")
    : [25, 50, 100].map((v) => '<button class="sw-preset" data-sw-pct="' + v + '">' + v + "%</button>").join("");
  const icon = (SW.market && SW.market.image) || t.icon;
  p.innerHTML =
    '<div class="sw-head"><div class="sw-token"><span class="t-icon"><span class="token-icon">' +
    (icon ? '<img src="' + esc(icon) + '" alt="" referrerpolicy="no-referrer">' : esc(tokenText(t).slice(0, 2))) +
    '</span><i class="cdot c-' +
    t.chain +
    '"></i></span>' +
    '<span class="sw-token-text"><strong class="ellipsis">' +
    esc(tokenLabel(t)) +
    '</strong><span class="sw-price" id="swPrice">' +
    (SW.market ? swMarketText() : '<span class="skel sw-skel-price"></span>') +
    "</span></span></div>" +
    '<div class="seg sw-sides" role="group" aria-label="Trade side"><button class="seg-btn' +
    (buy ? " is-active" : "") +
    '" data-sw-side="buy" aria-pressed="' +
    buy +
    '">Buy</button><button class="seg-btn' +
    (!buy ? " is-active" : "") +
    '" data-sw-side="sell" aria-pressed="' +
    !buy +
    '">Sell</button></div>' +
    '<button class="icon-btn sw-close" data-sw-close aria-label="Close trade panel"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button></div>' +
    '<div class="sw-amount-row"><label class="sw-input"><input id="swAmount" type="text" inputmode="decimal" autocomplete="off" aria-label="Amount" placeholder="0.0" value="' +
    esc(SW.amount) +
    '"><span>' +
    esc(buy ? swNative(t.chain) : tokenText(t)) +
    "</span></label>" +
    '<div class="sw-presets">' +
    presets +
    "</div></div>" +
    '<div class="sw-meta"><span id="swBalance">' +
    swBalanceText() +
    '</span><label class="sw-slip"><span>Slippage</span><span class="sw-slip-input"><input id="swSlippage" type="text" inputmode="decimal" aria-label="Slippage percentage" value="' +
    esc(SW.slippage) +
    '"><span>%</span></span></label></div>' +
    '<div class="sw-quote" id="swQuote" aria-live="polite"></div>' +
    '<button class="btn sw-action ' +
    (buy ? "btn-buy" : "btn-sell") +
    '" id="swAction"></button>' +
    '<div class="sw-result" id="swResult" hidden></div>';
  swRender();
}
export function swMarketText() {
  const m = SW.market || {};
  return priceText(m.price) + " · " + (m.isFdv ? "FDV " : "MC ") + usd(m.marketCap);
}
export function swBalanceText() {
  if (!SW.token) return "";
  if (!swWallet()) return "Balance —";
  if (SW.balance == null) return "Balance …";
  const d = SW.side === "buy" ? swNativeDec(SW.token.chain) : SW.decimals;
  return (
    "Balance " +
    (d == null ? "—" : swapNum(fromUnits(SW.balance, d))) +
    " " +
    esc(SW.side === "buy" ? swNative(SW.token.chain) : tokenText(SW.token))
  );
}
export function swInputAmount() {
  if (SW.decimals == null && SW.side === "sell") throw new Error("Token details are still loading");
  const d = SW.side === "buy" ? swNativeDec(SW.token.chain) : SW.decimals;
  const a = SW.rawOverride != null ? SW.rawOverride : toUnits(SW.amount, d);
  if (a <= 0n) throw new Error("Enter an amount");
  if (SW.token.chain !== "solana" && SW.side === "buy" && a <= 0n) throw new Error("Enter an amount");
  return a;
}
function swNoticeStyles() {
  if (document.getElementById("sw-notice-styles")) return;
  const style = document.createElement("style");
  style.id = "sw-notice-styles";
  style.textContent = [
    "html body #tradePanel .sw-error.sw-notice {",
    "  display: flex;",
    "  align-items: center;",
    "  justify-content: space-between;",
    "  gap: 12px;",
    "  box-sizing: border-box;",
    "  width: 100%;",
    "  padding: 10px 12px;",
    "  border: 1px solid var(--line, #222831);",
    "  border-radius: 8px;",
    "  background: var(--panel-2, #14181e);",
    "  color: var(--text, #e9edf2);",
    '  font-family: "Geist", var(--font, sans-serif);',
    "  font-size: 13px;",
    "  line-height: 1.45;",
    "  text-align: left;",
    "}",
    "html body #tradePanel .sw-notice > span { min-width: 0; overflow-wrap: anywhere; }",
    "html body #tradePanel .sw-error.sw-notice.sw-launchpad {",
    "  flex-direction: column;",
    "  align-items: stretch;",
    "  gap: 4px;",
    "  padding: 12px;",
    "}",
    "html body #tradePanel .sw-notice-title { font-weight: 500; }",
    "html body #tradePanel .sw-notice-detail { color: var(--muted, #8b95a3); }",
    "html body #tradePanel .sw-notice-actions {",
    "  display: flex;",
    "  align-items: center;",
    "  gap: 8px;",
    "  margin-top: 8px;",
    "}",
    "html body #tradePanel .sw-notice .sw-retry,",
    "html body #tradePanel .sw-notice .sw-launch-link {",
    "  display: inline-flex;",
    "  align-items: center;",
    "  justify-content: center;",
    "  gap: 4px;",
    "  flex: none;",
    "  box-sizing: border-box;",
    "  height: 32px;",
    "  min-height: 32px;",
    "  padding: 0 12px;",
    "  border: 1px solid var(--line-2, #303844);",
    "  border-radius: 8px;",
    "  background: var(--panel-3, #1a1f26);",
    "  color: var(--text, #e9edf2);",
    '  font-family: "Geist", var(--font, sans-serif);',
    "  font-size: 13px;",
    "  font-weight: 500;",
    "  line-height: 1;",
    "  text-decoration: none;",
    "  white-space: nowrap;",
    "  cursor: pointer;",
    "}",
    "html body #tradePanel .sw-notice .sw-launch-link {",
    "  flex: 1;",
    "  background: var(--text, #e9edf2);",
    "  border-color: var(--text, #e9edf2);",
    "  color: #0f1216;",
    "}",
    "html body #tradePanel .sw-notice .sw-retry:hover { background: #242b35; }",
    "html body #tradePanel .sw-notice .sw-launch-link:hover { opacity: 0.9; }",
    "html body #tradePanel .sw-notice .sw-retry:focus-visible,",
    "html body #tradePanel .sw-notice .sw-launch-link:focus-visible {",
    "  outline: 2px solid var(--text, #e9edf2);",
    "  outline-offset: 2px;",
    "}",
  ].join("\n");
  document.head.appendChild(style);
}

export function swRender() {
  const p = swRoot();
  if (!p || !SW.token || !$("swAction")) return;
  $("swBalance").innerHTML = swBalanceText();
  if (SW.market) {
    $("swPrice").textContent = swMarketText();
  }
  const t = SW.token,
    q = SW.quote,
    w = swWallet();
  const outSym = SW.side === "buy" ? tokenText(t) : swNative(t.chain);
  let html = "";
  if (SW.loading) html = swQuoteSkeleton;
  else if (SW.error) {
    swNoticeStyles();
    const pad = SW.launchpad;
    const validation = [
      "Enter a valid amount",
      "Too many decimal places",
      "Enter an amount",
      "Slippage must be between 0.01% and 50%",
    ].includes(SW.error);
    html = pad
      ? '<div class="sw-error sw-notice sw-launchpad" role="status"><span class="sw-notice-title">' +
        esc(SW_CURVE) +
        '</span><span class="sw-notice-detail">Trade $' +
        esc(tokenText(t)) +
        " directly on " +
        esc(pad.name) +
        ' until it moves to PancakeSwap.</span><div class="sw-notice-actions"><a class="sw-launch-link" target="_blank" rel="noopener noreferrer" href="' +
        esc(pad.url) +
        '">Trade on ' +
        esc(pad.name) +
        ' <span aria-hidden="true">↗</span></a><button type="button" class="sw-retry" data-sw-retry>Retry</button></div></div>'
      : '<div class="sw-error sw-notice" role="status"><span>' +
        esc(swFriendlyError(SW.error)) +
        "</span>" +
        (validation ? "" : '<button type="button" class="sw-retry" data-sw-retry>Retry</button>') +
        "</div>";
  } else if (q) {
    const out = fromUnits(BigInt(q.out), q.outDecimals);
    const fmt = (v) => {
      const n = Number(v);
      if (!isFinite(n)) return "—";
      if (n === 0) return "0";
      if (n >= 1) return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (n >= 0.01) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
      return n.toLocaleString("en-US", { maximumSignificantDigits: 4 });
    };
    const minimum =
      q.minOut != null ? BigInt(q.minOut) : (BigInt(q.out) * BigInt(Math.max(0, 10000 - Number(q.bps || 0)))) / 10000n;
    const minText = fmt(fromUnits(minimum, q.outDecimals)) + " " + outSym;
    const outText = fmt(out) + " " + outSym;
    const fee = typeof q.fee === "string" && /\d/.test(q.fee) && !/network fee/i.test(q.fee) ? q.fee : "";
    let route = "";
    if (q.via === "Jupiter") {
      const labels = [
        ...new Set(((q.raw && q.raw.routePlan) || []).map((r) => r.swapInfo && r.swapInfo.label).filter(Boolean)),
      ].map((l) => String(l).replace(/\bamm\b/gi, "AMM"));
      route = "Jupiter" + (labels.length ? " · " + labels.join(" → ") : "");
    } else {
      if ((q.via === "KyberSwap" || q.via === "LI.FI") && q.route) {
        const legs = q.route.split(" · ").slice(1).join(" · ").split(" → ").filter(Boolean);
        const venue = legs.find((l) => l === "Flap" || l === "Four.meme") || legs[legs.length - 1];
        route = q.via + (venue && venue !== q.via ? " · " + venue : "");
      } else
        route =
          q.via +
          (q.route ? " · " + (q.route.indexOf(" · ") >= 0 ? q.route.slice(q.route.indexOf(" · ") + 3) : q.route) : "");
    }
    const severity =
      q.impact == null ? "" : q.impact < 1 ? "sw-impact-low" : q.impact < 5 ? "sw-impact-mid" : "sw-impact-high";
    const row = (label, value, cls = "") =>
      '<div class="sw-qline"><span class="sw-qk">' +
      label +
      '</span><span class="sw-qv ' +
      cls +
      '" title="' +
      esc(value) +
      '">' +
      esc(value) +
      "</span></div>";
    html =
      row(SW.review ? "You receive about" : "You receive", outText, "sw-qreceive") +
      row("Min received", minText) +
      row(
        "Price impact",
        q.impact == null
          ? "—"
          : Number(q.impact).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%",
        severity
      ) +
      (fee ? row("Fee", fee) : "") +
      row("Route", route);
  } else
    html = SW.decimals == null ? swQuoteSkeleton : '<div class="sw-quote-empty">Enter an amount to get a quote</div>';
  $("swQuote").innerHTML = html;
  const b = $("swAction");
  let label = SW.side === "buy" ? "Buy " + tokenLabel(t) : "Sell " + tokenLabel(t);
  let disabled = false;
  if (SW.busy) {
    label = SW.progress || "Processing…";
    disabled = true;
  } else if (!w) label = "Connect wallet";
  else if (q && SW.balance != null && BigInt(q.amount) > SW.balance) {
    label = "Insufficient balance";
    disabled = true;
  } else if (SW.review && q) label = "Confirm " + (SW.side === "buy" ? "buy" : "sell");
  else if (!q || SW.loading) disabled = true;
  b.textContent = label;
  b.disabled = disabled;
  p.querySelectorAll("input, [data-sw-side], [data-sw-preset], [data-sw-pct]").forEach((el) => {
    el.disabled = SW.busy;
  });
  const res = $("swResult");
  res.hidden = !SW.result;
  if (SW.result && SW.result.error) swNoticeStyles();
  if (SW.result && SW.result.error)
    res.innerHTML =
      '<div class="sw-error sw-notice" role="status"><span>' +
      esc(SW.result.friendly ? SW.result.text : swFriendlyError(SW.result.text, true)) +
      "</span>" +
      (SW.result.tx
        ? '<a target="_blank" rel="noopener" href="' + esc(txLink(SW.result.chain, SW.result.tx)) + '">View tx</a>'
        : '<button type="button" class="sw-retry" data-sw-retry>Retry</button>') +
      "</div>";
  else if (SW.result)
    res.innerHTML =
      '<span class="' +
      (SW.result.error ? "pnl-down" : "pnl-up") +
      '">' +
      esc(SW.result.text) +
      "</span>" +
      (SW.result.tx
        ? '<a target="_blank" rel="noopener" href="' + esc(txLink(SW.result.chain, SW.result.tx)) + '">View tx</a>'
        : "");
}

export async function swLoadToken() {
  const t = SW.token,
    id = SW.tokenSeq;
  try {
    const marketP = swApi("market", { chain: t.chain, token: t.mint });
    if (t.chain === "solana") {
      let m;
      try {
        m = await marketP;
      } catch (e) {
        const r = await swRpc("solana", [{ method: "getAccountInfo", params: [t.mint, { encoding: "jsonParsed" }] }]);
        const d = r[0]?.result?.value?.data?.parsed?.info?.decimals;
        if (!Number.isInteger(d)) throw e;
        m = { decimals: d, price: null, marketCap: null, pools: [] };
      }
      if (id !== SW.tokenSeq) return;
      SW.market = m;
      if (m.decimals == null) throw new Error("Could not read this token's decimals");
      SW.decimals = m.decimals;
    } else {
      const r = await swRpc(t.chain, [evCall(t.mint, ABI_S.decimals)]);
      if (id !== SW.tokenSeq) return;
      if (!r[0].result || r[0].result === "0x") throw new Error("Could not read this token's decimals");
      SW.decimals = Number(BigInt(r[0].result));
      marketP
        .then((m) => {
          if (id === SW.tokenSeq) {
            SW.market = m;
            swRender();
          }
        })
        .catch(() => {
          if (id === SW.tokenSeq && $("swPrice")) $("swPrice").textContent = "—";
        });
    }
    store.set("copylive.decimals:" + t.chain + ":" + t.mint, SW.decimals);
    if (!sameIcon()) swBuild();
    else swRender();
    swLoadBalances();
    if (!(SW.quote && Date.now() - SW.quote.at < 12000)) swSchedule(0);
  } catch (e) {
    if (id !== SW.tokenSeq) return;
    SW.error = swFriendlyError(e);
    SW.launchpad = null;
    SW.loading = false;
    $("swPrice").textContent = "—";
    swRender();
  }
  function sameIcon() {
    const img = swQ(".sw-token .token-icon img");
    return !!img || !(SW.market && SW.market.image);
  }
}
export async function swLoadBalances() {
  const t = SW.token;
  if (!t) return;
  const id = SW.tokenSeq,
    side = SW.side,
    bs = ++SW.balanceSeq,
    w = swWallet();
  SW.balance = null;
  if ($("swBalance")) $("swBalance").innerHTML = swBalanceText();
  if (!w || SW.decimals == null) {
    swRender();
    return;
  }
  try {
    let call;
    if (t.chain === "solana")
      call =
        side === "buy"
          ? { method: "getBalance", params: [w.address, { commitment: "confirmed" }] }
          : {
              method: "getTokenAccountsByOwner",
              params: [w.address, { mint: t.mint }, { encoding: "jsonParsed", commitment: "confirmed" }],
            };
    else
      call =
        side === "buy"
          ? { method: "eth_getBalance", params: [w.address, "latest"] }
          : evCall(t.mint, ABI_S.balanceOf + abWord(w.address));
    const r = (await swRpc(t.chain, [call]))[0];
    if (r.error || r.result == null) throw new Error("Could not load balance");
    if (id !== SW.tokenSeq || side !== SW.side || bs !== SW.balanceSeq) return;
    if (t.chain === "solana")
      SW.balance =
        side === "buy"
          ? BigInt(r.result.value)
          : (r.result.value || []).reduce((a, x) => a + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n);
    else SW.balance = BigInt(r.result);
    swRender();
  } catch (e) {
    if (id === SW.tokenSeq && bs === SW.balanceSeq && $("swBalance"))
      $("swBalance").textContent = "Balance unavailable";
  }
}

export function swSchedule(delay = 300) {
  clearTimeout(SW.timer);
  SW.seq++;
  if (SW.busy) return;
  SW.quote = null;
  SW.review = false;
  SW.error = "";
  SW.launchpad = null;
  if (!SW.token || SW.decimals == null) {
    swRender();
    return;
  }
  try {
    swInputAmount();
  } catch (e) {
    SW.loading = false;
    if (SW.amount) SW.error = e.message;
    swRender();
    return;
  }
  const slip = Number(SW.slippage);
  if (!isFinite(slip) || slip < 0.01 || slip > 50) {
    SW.loading = false;
    SW.error = "Slippage must be between 0.01% and 50%";
    swRender();
    return;
  }
  SW.loading = true;
  swRender();
  const seq = SW.seq;
  SW.timer = setTimeout(async () => {
    try {
      const q = await swDisplayQuote(SW.token, SW.side, swInputAmount(), Math.round(slip * 100));
      if (seq !== SW.seq) return;
      SW.quote = q;
      SW.error = "";
      SW.launchpad = null;
    } catch (e) {
      if (seq !== SW.seq) return;
      SW.quote = null;
      SW.error = swFriendlyError(e);
      SW.launchpad = e.launchpad || null;
      if (
        SW.launchpad &&
        !/^https:\/\/(four\.meme\/token\/|flap\.sh\/bnb\/)0x[a-fA-F0-9]{40}$/.test(SW.launchpad.url || "")
      )
        SW.launchpad = { name: "Four.meme", url: "https://four.meme/token/" + SW.token.mint };
    }
    SW.loading = false;
    swRender();
  }, delay);
}

const swPreQuotes = new Map();
const swQuoteSkeleton =
  '<div class="sw-quote-loading" role="status" aria-label="Loading quote"><span class="skel sw-skel-quote"></span></div>';
export function swQuoteKey(t, side, amount, bps) {
  return [t.chain, side, t.chain === "solana" ? t.mint : String(t.mint).toLowerCase(), amount.toString(), bps].join(
    "|"
  );
}
export function swPrefetchQuote(t) {
  if (!t || !t.mint || t.mint === "native" || !C.chains[t.chain]) return;
  const st = getSettings();
  const side = SW.side === "sell" ? "sell" : "buy";
  let amount;
  try {
    amount = toUnits(SW.amount || String(st.buy[t.chain] || ""), side === "buy" ? swNativeDec(t.chain) : SW.decimals);
  } catch (e) {
    return;
  }
  if (amount <= 0n) return;
  const slip = Number(SW.slippage ?? st.slippage ?? 1);
  if (!isFinite(slip) || slip < 0.01 || slip > 50) return;
  const bps = Math.round(slip * 100);
  const key = swQuoteKey(t, side, amount, bps);
  const old = swPreQuotes.get(key);
  if (old && Date.now() - old.at < 12000) return;
  let promise;
  if (t.chain === "solana") {
    const inputMint = side === "buy" ? C.solana.solMint : t.mint;
    const outputMint = side === "buy" ? t.mint : C.solana.solMint;
    promise = swApi("quote", { chain: "solana", inputMint, outputMint, amount: amount.toString(), slippageBps: bps });
  } else {
    if (side !== "buy") return;
    promise = swGetQuote({ ...t }, side, amount, bps);
  }
  const entry = { at: Date.now(), promise };
  swPreQuotes.set(key, entry);
  promise.catch(() => {
    if (swPreQuotes.get(key) === entry) swPreQuotes.delete(key);
  });
  if (swPreQuotes.size > 30) swPreQuotes.delete(swPreQuotes.keys().next().value);
}
export async function swDisplayQuote(t, side, amount, bps) {
  const key = swQuoteKey(t, side, amount, bps);
  const entry = swPreQuotes.get(key);
  if (!entry || Date.now() - entry.at >= 12000) {
    swPreQuotes.delete(key);
    return swGetQuote(t, side, amount, bps);
  }
  const q = await entry.promise;
  if (t.chain !== "solana")
    return {
      ...q,
      outDecimals:
        side === "buy"
          ? SW.token && SW.token.chain === t.chain && SW.token.mint === t.mint
            ? SW.decimals
            : q.outDecimals
          : swNativeDec(t.chain),
    };
  return swFormatSolQuote(t, side, amount, bps, q.quote);
}

export async function swGetQuote(t, side, amount, bps) {
  const tokenDecimals = SW.decimals;
  const outDecimals = side === "buy" ? tokenDecimals : swNativeDec(t.chain);
  if (t.chain === "solana") {
    const inputMint = side === "buy" ? C.solana.solMint : t.mint;
    const outputMint = side === "buy" ? t.mint : C.solana.solMint;
    const { quote } = await swApi("quote", {
      chain: "solana",
      inputMint,
      outputMint,
      amount: amount.toString(),
      slippageBps: bps,
    });
    return swFormatSolQuote(t, side, amount, bps, quote);
  }
  const candidates = swCandidates(t, side).filter((c) => t.mint.toLowerCase() !== DEX[t.chain].wrapped.toLowerCase());
  const primary = candidates.filter((c) => c.type !== "aero");
  async function run(list) {
    const res = await swRpc(
      t.chain,
      list.map((c) => swEvmQuoteCall(t, c, amount))
    );
    let best = null;
    list.forEach((c, i) => {
      const out = swEvmOutput(c, res[i]);
      if (out > 0n && (!best || out > best.out)) best = { c, out };
    });
    return best;
  }
  let best = null;
  let directError = null;
  try {
    const first = await run(primary);
    best = first;
    if (!best && candidates.some((c) => c.type === "aero"))
      best = await run(candidates.filter((c) => c.type === "aero"));
  } catch (e) {
    directError = e;
  }
  if (!best) {
    const response = await swApi("quote", {
      chain: t.chain,
      token: t.mint,
      side,
      amount: amount.toString(),
      slippageBps: bps,
    });
    if (response.quote) {
      const q = response.quote;
      return {
        chain: t.chain,
        side,
        mint: t.mint,
        amount: amount.toString(),
        out: String(q.out),
        minOut: ((BigInt(q.out) * BigInt(10000 - bps)) / 10000n).toString(),
        outDecimals,
        impact: q.impact,
        fee: "Pool fee",
        route: q.route,
        via: String(q.router).toLowerCase() === "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae" ? "LI.FI" : "KyberSwap",
        candidate: { type: "kyber", router: q.router, quoteId: q.id },
        bps,
        at: Date.now(),
      };
    }
    const e = new Error(response.launchpad ? SW_CURVE : directError ? SW_QUOTE_ERROR : SW_NO_ROUTE);
    if (response.launchpad) e.launchpad = response.launchpad;
    throw e;
  }
  let impact = null;
  const small = amount / 100n;
  if (small > 0n) {
    try {
      const r = (await swRpc(t.chain, [swEvmQuoteCall(t, best.c, small)]))[0];
      const so = swEvmOutput(best.c, r);
      if (so > 0n) {
        const ratio = Number((best.out * 1000000n) / (so * 100n)) / 1000000;
        impact = Math.max(0, (1 - ratio) * 100);
      }
    } catch (e) {}
  }
  return {
    chain: t.chain,
    side,
    mint: t.mint,
    amount: amount.toString(),
    out: best.out.toString(),
    minOut: ((best.out * BigInt(10000 - bps)) / 10000n).toString(),
    outDecimals,
    impact,
    fee: best.c.fee,
    route: best.c.route,
    via: best.c.via,
    candidate: best.c,
    bps,
    at: Date.now(),
  };
}

export async function swAction() {
  if (SW.busy || !SW.token) return;
  const w = swWallet();
  if (!w) {
    if (window.innerWidth <= 900) $("evmModal").hidden = true;
    openWalletModal(swKind());
    return;
  }
  if (!SW.quote || SW.loading) return;
  if (!SW.review) {
    SW.review = true;
    SW.result = null;
    swRender();
    return;
  }

  const t = { ...SW.token },
    side = SW.side,
    previous = SW.quote;
  SW.busy = true;
  SW.result = null;
  SW.progress = "Refreshing quote…";
  swRender();
  const nt = toast("Preparing swap", "pending", { sticky: true });
  const progress = (msg, tx) => {
    SW.progress = msg;
    swRender();
    nt.update(msg, "pending", { sticky: true, ...(tx ? { link: txLink(t.chain, tx) } : {}) });
  };
  let hash = null;
  try {
    if (t.chain !== "solana") await swCheckEvm(w, t.chain);
    const q = await swGetQuote(t, side, BigInt(previous.amount), previous.bps);
    if (BigInt(q.out) < BigInt(previous.minOut)) {
      SW.quote = q;
      SW.review = true;
      SW.busy = false;
      nt.update("The price changed. Review the new quote.", "info");
      swRender();
      return;
    }
    SW.quote = q;
    if (t.chain === "solana") {
      const provider = w.provider;
      if (!provider.publicKey || provider.publicKey.toString() !== w.address)
        throw new Error("Connected wallet changed. Reconnect your wallet.");
      const [built, web3] = await Promise.all([
        swApi("build", { chain: "solana", quote: q.raw, user: w.address }),
        swSolWeb3(),
      ]);
      const tx = web3.VersionedTransaction.deserialize(from64(built.transaction));
      progress("Confirm swap in " + w.name);
      if (typeof provider.signTransaction !== "function")
        throw new Error(w.name + " does not support transaction signing");
      const signedResult = await provider.signTransaction(tx);
      const signed = signedResult && signedResult.serialize ? signedResult : tx;
      progress("Sending swap…");
      const sent = (
        await swRpc("solana", [
          {
            method: "sendTransaction",
            params: [to64(signed.serialize()), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }],
          },
        ])
      )[0];
      if (sent.error || !sent.result)
        throw new Error("Solana rejected the transaction. No successful swap was recorded.");
      hash = sent.result;
      progress("Waiting for confirmation…", hash);
      let done = false;
      for (let i = 0; i < 45; i++) {
        await sleep(2000);
        let r;
        try {
          r = (
            await swRpc("solana", [
              { method: "getSignatureStatuses", params: [[hash], { searchTransactionHistory: true }] },
            ])
          )[0].result;
        } catch (e) {
          continue;
        }
        const st = r && r.value && r.value[0];
        if (st && st.err) throw new Error("Transaction failed on Solana");
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
          done = true;
          break;
        }
      }
      if (!done) {
        const e = new Error("Transaction is still pending. Check the transaction link before trying again.");
        e.pending = true;
        throw e;
      }
    } else {
      if (side === "sell") {
        const router = q.candidate.router;
        const allowanceCall = evCall(t.mint, ABI_S.allowance + abWord(w.address) + abWord(router));
        const a = (await swRpc(t.chain, [allowanceCall]))[0];
        if (a.error || !a.result) throw new Error("Could not check token approval");
        const allowance = BigInt(a.result);
        if (allowance < BigInt(q.amount)) {
          if (allowance > 0n) {
            progress("Reset token approval in " + w.name);
            const reset = await w.provider.request({
              method: "eth_sendTransaction",
              params: [{ from: w.address, to: t.mint, data: ABI_S.approve + abWord(router) + abWord(0), value: "0x0" }],
            });
            progress("Waiting for approval reset…", reset);
            await swEvmReceipt(t.chain, reset);
          }
          await swCheckEvm(w, t.chain);
          progress("Approve " + tokenText(t) + " in " + w.name);
          const approval = await w.provider.request({
            method: "eth_sendTransaction",
            params: [
              {
                from: w.address,
                to: t.mint,
                data: ABI_S.approve + abWord(router) + abWord(BigInt(q.amount)),
                value: "0x0",
              },
            ],
          });
          progress("Waiting for approval…", approval);
          await swEvmReceipt(t.chain, approval);
          nt.update("Token approved", "pending", { sticky: true });
        }
      }
      await swCheckEvm(w, t.chain);
      let finalQ = q;
      if (Date.now() - q.at > 20000) {
        finalQ = await swGetQuote(t, side, BigInt(q.amount), q.bps);
        if (BigInt(finalQ.out) < BigInt(previous.minOut)) {
          SW.quote = finalQ;
          SW.busy = false;
          SW.review = true;
          nt.update("The price changed. Review the new quote.", "info");
          swRender();
          return;
        }
        if (side === "sell" && finalQ.candidate.router.toLowerCase() !== q.candidate.router.toLowerCase()) {
          const a = (
            await swRpc(t.chain, [
              evCall(t.mint, ABI_S.allowance + abWord(w.address) + abWord(finalQ.candidate.router)),
            ])
          )[0];
          if (a.error || !a.result || BigInt(a.result) < BigInt(finalQ.amount)) {
            SW.quote = finalQ;
            SW.busy = false;
            SW.review = true;
            nt.update("The route changed. Confirm the new quote to approve it.", "info");
            swRender();
            return;
          }
        }
      }
      let tx;
      if (finalQ.candidate.type === "kyber") {
        const built = await swApi("build", {
          chain: t.chain,
          token: t.mint,
          side,
          amount: finalQ.amount,
          slippageBps: finalQ.bps,
          quoteId: finalQ.candidate.quoteId,
          router: finalQ.candidate.router,
          user: w.address,
        });
        if (
          !["0x6131b5fae19ea4f9d964eac0408e4408b66337b5", "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae"].includes(
            String(built.to).toLowerCase()
          ) ||
          String(built.to).toLowerCase() !== String(finalQ.candidate.router).toLowerCase()
        )
          throw new Error("We could not prepare this swap. Please try again.");
        if (BigInt(built.out) < BigInt(previous.minOut)) {
          const refreshed = await swGetQuote(t, side, BigInt(finalQ.amount), finalQ.bps);
          SW.quote = refreshed;
          SW.review = true;
          SW.busy = false;
          nt.update("The price changed. Review the new quote.", "info");
          swRender();
          return;
        }
        tx = {
          from: w.address,
          to: built.to,
          data: built.data,
          value: "0x" + BigInt(built.value).toString(16),
        };
      } else tx = swEvmTx(finalQ, w.address);
      const sim = (await swRpc(t.chain, [{ method: "eth_call", params: [tx, "latest"] }]))[0];
      if (sim.error) throw new Error("Swap simulation failed. Refresh the quote or check your balance.");
      progress("Confirm swap in " + w.name);
      await swCheckEvm(w, t.chain);
      hash = await w.provider.request({ method: "eth_sendTransaction", params: [tx] });
      progress("Waiting for confirmation…", hash);
      await swEvmReceipt(t.chain, hash);
    }
    recordCopyTrade({
      time: Math.floor(Date.now() / 1000),
      chain: t.chain,
      side,
      mint: t.mint,
      symbol: tokenText(t),
      tx: hash,
      wallet: w.address,
    });
    SW.result = { text: side === "buy" ? "Buy confirmed" : "Sell confirmed", tx: hash, chain: t.chain };
    nt.update(SW.result.text, "success", { link: txLink(t.chain, hash) });
    SW.review = false;
    SW.quote = null;
    if (side === "sell") {
      SW.amount = "";
      SW.rawOverride = null;
    }
  } catch (e) {
    hash = e.tx || hash;
    const msg =
      e && (e.code === 4001 || e.code === "ACTION_REJECTED") ? "Request rejected in wallet" : swFriendlyError(e, true);
    SW.result = { text: msg, error: true, friendly: true, tx: hash, chain: t.chain };
    nt.update(msg, e && e.pending ? "info" : "error", hash ? { link: txLink(t.chain, hash) } : {});
    SW.review = false;
  } finally {
    if (SW.busy) {
      SW.busy = false;
      SW.progress = "";
      if (SW.result && !SW.result.error) {
        swBuild();
        swLoadBalances();
      } else {
        swRender();
        swLoadBalances();
      }
    }
  }
}

export function swInit() {
  const p = swRoot();
  p.addEventListener("input", (e) => {
    if (SW.busy) return;
    if (e.target.id === "swAmount") {
      SW.amount = e.target.value.trim();
      if (!SW.token) SW.draftAmount = SW.amount;
      SW.rawOverride = null;
      SW.result = null;
      swSchedule();
    }
    if (e.target.id === "swSlippage") {
      SW.slippage = e.target.value.trim();
      if (!SW.token) SW.draftSlippage = SW.slippage;
      swSchedule();
    }
  });
  p.addEventListener("click", (e) => {
    if (e.target.closest("[data-sw-close]")) {
      if (window.innerWidth <= 900) $("evmModal").hidden = true;
      $("tradeDock").classList.remove("profile-dock");
      return;
    }
    if (SW.busy) return;
    const side = e.target.closest("[data-sw-side]");
    if (side) {
      swOpen(SW.token, side.dataset.swSide, false);
      return;
    }
    const preset = e.target.closest("[data-sw-preset]");
    if (preset) {
      SW.amount = preset.dataset.swPreset;
      if (!SW.token) SW.draftAmount = SW.amount;
      SW.rawOverride = null;
      $("swAmount").value = SW.amount;
      SW.result = null;
      swSchedule(0);
      return;
    }
    const pct = e.target.closest("[data-sw-pct]");
    if (pct) {
      if (SW.balance == null) {
        if (!swWallet()) {
          if (window.innerWidth <= 900) $("evmModal").hidden = true;
          openWalletModal(swKind());
        } else toast("Balance is not available yet", "info");
        return;
      }
      SW.rawOverride = (SW.balance * BigInt(pct.dataset.swPct)) / 100n;
      SW.amount = fromUnits(SW.rawOverride, SW.decimals, SW.decimals);
      $("swAmount").value = SW.amount;
      SW.result = null;
      swSchedule(0);
      return;
    }
    if (e.target.closest("[data-sw-retry]")) {
      swPreQuotes.clear();
      if (SW.result && SW.result.error && !SW.result.tx) SW.result = null;
      if (SW.decimals == null) {
        SW.error = "";
        SW.loading = true;
        swRender();
        swLoadToken();
      } else swSchedule(0);
      return;
    }
    if (e.target.closest("#swAction")) {
      if (!SW.token) {
        const c = swPendingChain();
        openWalletModal(c === "solana" ? "solana" : "evm");
        return;
      }
      swAction();
    }
  });
  document.addEventListener("copylive:wallet", () => {
    if (!SW.token) return;
    if (!SW.busy) swSchedule(0);
    swLoadBalances();
  });
  window.addEventListener("resize", swPlace);
  window.addEventListener("hashchange", () => {
    if (!location.hash || location.hash === "#") $("tradeDock").classList.remove("profile-dock");
  });
  setInterval(() => {
    if (!SW.token || SW.busy || SW.loading || SW.review || document.hidden || !SW.quote) return;
    if (window.innerWidth <= 900 && $("evmModal").hidden) return;
    if (Date.now() - SW.quote.at < 15000) return;
    const seq = SW.seq,
      t = SW.token,
      side = SW.side;
    let amount;
    try {
      amount = swInputAmount();
    } catch (e) {
      return;
    }
    swGetQuote(t, side, amount, Math.round(Number(SW.slippage) * 100))
      .then((q) => {
        if (seq === SW.seq && !SW.busy && !SW.review) {
          SW.quote = q;
          swRender();
        }
      })
      .catch(() => {});
  }, 5000);
  swBuild();
  swPlace();
}

/** Open the swap panel for a Solana mint. */
export async function openSolSwap(mint, side, meta) {
  swOpen({ chain: "solana", mint, ...(meta || {}) }, side, true);
}

/** Open the swap panel for an EVM token trade. */
export async function openEvmSwap(t, side) {
  swOpen(t, side, true);
}

/** Route a Buy/Sell action from a trade row to the swap panel. */
export function tradeAction(t, side) {
  if (!t) return;
  const s = state.streamers.find((x) => x.id === state.selected);
  if (s) {
    state.current = t;
    state.tokenPicked = true;
    renderTokenBar();
  }
  swOpen(t, side, true);
}
