/**
 * CopyLive runtime configuration: chains, API endpoints, and swap settings.
 */
export const C = {
  brand: "CopyLive",
  domain: "copylive.fun",
  api: "api/index.php",
  d1Api: "https://copylive-collector.gooddevweb3.workers.dev/api",
  refresh: { liveMs: 60000, tradesMs: 15000 },
  twitchParents: ["copylive.fun", "www.copylive.fun", "localhost", "127.0.0.1"],
  chains: {
    solana: { label: "Solana", short: "SOL", color: "#9aa4b2" },
    base: { label: "Base", short: "BASE", color: "#3c7dff" },
    bnb: { label: "BNB Chain", short: "BNB", color: "#e0b23a" },
  },
  solana: {
    solMint: "So11111111111111111111111111111111111111112",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    referralAccount: "",
    referralFeeBps: 0,
  },
  evm: {
    enabled: false,
    base: { chainId: 8453, swapProvider: "Uniswap" },
    bnb: { chainId: 56, swapProvider: "PancakeSwap" },
    feeRecipient: "",
    feeBps: 0,
  },
};

window.COPYLIVE_CONFIG = C;
