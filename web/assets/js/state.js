/**
 * Shared application state, localStorage persistence, and trade history helpers.
 */
export const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
};

export const state = {
  streamers: [],
  chain: "all",
  q: "",
  selected: null,
  feedChain: "solana",
  trades: [],
  current: null,
  seen: new Set(),
  wallet: null,
  loaded: false,
  side: "streamers",
  followOnly: false,
  follows: store.get("copylive.follows", []) || [],
  overview: null,
  overviewLoading: false,
  feedLoading: false,
  wallets: { solana: null, evm: null },
};

export const DEFAULT_SETTINGS = {
  buy: { solana: 0.1, base: 0.01, bnb: 0.02 },
  slippage: 1,
  quickBuy: false,
  hideZero: false,
};

/** Read merged user swap preferences from localStorage. */
export function getSettings() {
  const v = store.get("copylive.settings", {}) || {};
  return { ...DEFAULT_SETTINGS, ...v, buy: { ...DEFAULT_SETTINGS.buy, ...(v.buy || {}) } };
}

/** Record an executed copy trade in local history. */
export function recordCopyTrade(t) {
  const list = store.get("copylive.history", []) || [];
  list.unshift({ ...t, at: Math.floor(Date.now() / 1000) });
  store.set("copylive.history", list.slice(0, 100));
  document.dispatchEvent(new CustomEvent("copylive:history"));
}

/** Build a block explorer transaction link for a chain and tx hash. */
export const txLink = (chain, tx) =>
  chain === "solana"
    ? "https://solscan.io/tx/" + tx
    : chain === "bnb"
      ? "https://bscscan.com/tx/" + tx
      : "https://basescan.org/tx/" + tx;

/** Read saved wallet metadata from localStorage. */
export function savedWallets() {
  return store.get("copylive.wallets", {}) || {};
}
