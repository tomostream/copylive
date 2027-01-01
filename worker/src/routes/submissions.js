/**
 * Public API route for community streamer submissions.
 */
import { jsonRes } from "../constants.js";

export async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleSubmission(req, env) {
  let body;
  try {
    body = await req.json();
  } catch {
    return jsonRes({ error: "invalid_json" }, req, 400);
  }

  // Honeypot field: silently succeed for bots
  if (body.website && String(body.website).trim() !== "") {
    return jsonRes({ ok: true, id: 0 }, req, 200);
  }

  const name = String(body.name || "")
    .trim()
    .slice(0, 80);
  const platform = String(body.platform || "")
    .trim()
    .toLowerCase();
  const channelUrl = String(body.channel_url || "")
    .trim()
    .slice(0, 300);
  const xHandle = String(body.x_handle || "")
    .trim()
    .replace(/^@/, "")
    .slice(0, 60);
  const evidenceUrl = String(body.evidence_url || "")
    .trim()
    .slice(0, 300);
  const notes = String(body.notes || "")
    .trim()
    .slice(0, 500);
  const rawWallets = Array.isArray(body.wallets) ? body.wallets : [];

  if (!name || name.length < 2) return jsonRes({ error: "Display name is required" }, req, 400);
  if (!["twitch", "kick", "spark", "youtube"].includes(platform))
    return jsonRes({ error: "Select a valid streaming platform" }, req, 400);
  if (!channelUrl || !/^https?:\/\//i.test(channelUrl))
    return jsonRes({ error: "Valid channel URL is required" }, req, 400);

  const wallets = [];
  for (const w of rawWallets.slice(0, 6)) {
    const chain = String(w?.chain || "").toLowerCase();
    const address = String(w?.address || "").trim();
    if (!["solana", "base", "bnb"].includes(chain)) continue;
    if (chain === "solana" && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) continue;
    if ((chain === "base" || chain === "bnb") && !/^0x[a-fA-F0-9]{40}$/.test(address)) continue;
    wallets.push({ chain, address });
  }
  if (wallets.length === 0)
    return jsonRes({ error: "At least one valid Solana, Base, or BNB wallet address is required" }, req, 400);

  // Per-IP rate limit: max 5 submissions per hour
  const ip = req.headers.get("CF-Connecting-IP") || req.headers.get("X-Forwarded-For") || "unknown";
  const ipHash = (await sha256Hex("copylive:" + ip)).slice(0, 24);
  const now = Math.floor(Date.now() / 1000);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE ip_hash = ? AND created_at >= ?")
    .bind(ipHash, now - 3600)
    .first();
  if ((recent?.c || 0) >= 5) {
    return jsonRes({ error: "Too many submissions from this network. Please try again later." }, req, 429);
  }

  const ins = await env.DB.prepare(
    "INSERT INTO submissions (name, platform, channel_url, x_handle, wallets_json, evidence_url, notes, ip_hash, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)"
  )
    .bind(name, platform, channelUrl, xHandle, JSON.stringify(wallets), evidenceUrl, notes, ipHash, now)
    .run();

  return jsonRes({ ok: true, id: ins.meta?.last_row_id || 0 }, req, 201);
}
