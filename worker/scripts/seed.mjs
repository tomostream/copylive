#!/usr/bin/env node
/**
 * Generate idempotent SQL statements from data/streamers.json to seed D1.
 * Usage: node worker/scripts/seed.mjs > seed.sql
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataPath = resolve(__dirname, "../../data/streamers.json");
const streamers = JSON.parse(readFileSync(dataPath, "utf8"));
const now = Math.floor(Date.now() / 1000);

const sqlStr = (v) => (v == null ? "NULL" : "'" + String(v).replace(/'/g, "''") + "'");

const out = [];
for (const s of streamers) {
  const chainsJson = JSON.stringify(s.chains || []);
  const channelsJson = JSON.stringify(s.channels || []);
  out.push(
    `INSERT INTO streamers (id, name, x_handle, platform, avatar_url, chains_json, channels_json, x_followers, stream_followers, active, updated_at) ` +
      `VALUES (${sqlStr(s.id)}, ${sqlStr(s.name)}, ${sqlStr(s.handle)}, ${sqlStr(s.platform)}, ${sqlStr(s.avatar)}, ${sqlStr(chainsJson)}, ${sqlStr(channelsJson)}, ${s.followers?.x ?? "NULL"}, ${s.followers?.streaming ?? "NULL"}, 1, ${now}) ` +
      `ON CONFLICT(id) DO UPDATE SET name=excluded.name, x_handle=excluded.x_handle, platform=excluded.platform, ` +
      `avatar_url=COALESCE(excluded.avatar_url, streamers.avatar_url), chains_json=excluded.chains_json, channels_json=excluded.channels_json, ` +
      `x_followers=excluded.x_followers, stream_followers=excluded.stream_followers, updated_at=excluded.updated_at;`
  );

  for (const w of s.wallets || []) {
    if (w.chain === "solana") {
      out.push(
        `INSERT INTO wallets (streamer_id, chain, address, source, confidence) ` +
          `VALUES (${sqlStr(s.id)}, 'solana', ${sqlStr(w.address)}, ${sqlStr(w.source)}, ${sqlStr(w.confidence)}) ` +
          `ON CONFLICT(streamer_id, chain, address) DO NOTHING;`
      );
    } else if (w.chain === "evm") {
      const evmChains = (s.chains || []).filter((c) => c === "base" || c === "bnb");
      const targets = evmChains.length ? evmChains : ["base", "bnb"];
      for (const ch of targets) {
        out.push(
          `INSERT INTO wallets (streamer_id, chain, address, source, confidence) ` +
            `VALUES (${sqlStr(s.id)}, ${sqlStr(ch)}, ${sqlStr(w.address.toLowerCase())}, ${sqlStr(w.source)}, ${sqlStr(w.confidence)}) ` +
            `ON CONFLICT(streamer_id, chain, address) DO NOTHING;`
        );
      }
    }
  }
}

process.stdout.write(out.join("\n") + "\n");
