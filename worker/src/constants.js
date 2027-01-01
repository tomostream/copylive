/**
 * Shared constants and HTTP/date helpers for the CopyLive collector worker.
 */
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const QUOTES_SOL = {
  So11111111111111111111111111111111111111112: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: "USD1",
};
export const QUOTES_EVM = {
  // Base
  "0x4200000000000000000000000000000000000006": "ETH",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": "USDbC",
  "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2": "USDT",
  // BNB Chain
  "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c": "BNB",
  "0x55d398326f99059ff775485246999027b3197955": "USDT",
  "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": "USDC",
  "0xe9e7cea3dedca5984780bafc599bd69add087d56": "BUSD",
  "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d": "USD1",
};
export const STABLES = new Set(["USDC", "USDT", "USDbC", "BUSD", "USD1", "DAI"]);
export const TWITCH_GQL_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";

export function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed =
    origin === "https://copylive.fun" ||
    origin === "https://www.copylive.fun" ||
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:")
      ? origin
      : "*";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

export function jsonRes(data, req, status = 200, cacheSec = 0) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(req),
  };
  if (cacheSec > 0) headers["Cache-Control"] = `public, max-age=${cacheSec}`;
  else headers["Cache-Control"] = "no-store";
  return new Response(JSON.stringify(data), { status, headers });
}

export function rangeToSince(range, now) {
  if (range === "24h") return now - 86400;
  if (range === "7d") return now - 7 * 86400;
  if (range === "30d") return now - 30 * 86400;
  return 0; // all
}

export function dayKey(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}
