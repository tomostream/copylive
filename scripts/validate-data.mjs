#!/usr/bin/env node
/**
 * Validate data/streamers.json against data/streamers.schema.json.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const data = JSON.parse(readFileSync(resolve(root, "data/streamers.json"), "utf8"));
const schema = JSON.parse(readFileSync(resolve(root, "data/streamers.schema.json"), "utf8"));

const errors = [];
if (!Array.isArray(data) || data.length < (schema.minItems || 1)) {
  errors.push("Root must be a non-empty array");
}

const itemSchema = schema.items;
const allowedKeys = new Set(Object.keys(itemSchema.properties));
const seenIds = new Set();

data.forEach((entry, idx) => {
  const p = `streamers[${idx}] (${entry?.id || "?"})`;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    errors.push(`${p}: must be an object`);
    return;
  }
  for (const req of itemSchema.required) {
    if (!(req in entry)) errors.push(`${p}: missing required field "${req}"`);
  }
  for (const k of Object.keys(entry)) {
    if (!allowedKeys.has(k)) errors.push(`${p}: unexpected field "${k}"`);
  }
  if (!/^[a-z0-9-]+$/.test(entry.id || "")) errors.push(`${p}: invalid id format`);
  if (seenIds.has(entry.id)) errors.push(`${p}: duplicate id`);
  seenIds.add(entry.id);
  if (!["twitch", "kick", "youtube", "spark"].includes(entry.platform)) {
    errors.push(`${p}: invalid platform "${entry.platform}"`);
  }
  if (typeof entry.channel_url !== "string" || !/^https?:\/\//.test(entry.channel_url)) {
    errors.push(`${p}: invalid channel_url`);
  }
  if (!Array.isArray(entry.chains)) errors.push(`${p}: chains must be array`);
  if (!Array.isArray(entry.wallets)) {
    errors.push(`${p}: wallets must be array`);
  } else {
    entry.wallets.forEach((w, wi) => {
      if (!["solana", "evm"].includes(w.chain)) errors.push(`${p}.wallets[${wi}]: invalid chain`);
      if (typeof w.address !== "string" || w.address.length < 32) errors.push(`${p}.wallets[${wi}]: invalid address`);
      if (!["high", "medium", "unverified"].includes(w.confidence))
        errors.push(`${p}.wallets[${wi}]: invalid confidence`);
    });
  }
});

if (errors.length) {
  console.error("Schema validation failed:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
console.log(`OK: validated ${data.length} streamers against data/streamers.schema.json`);
