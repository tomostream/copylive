/**
 * CopyLive Cloudflare Worker: scheduled trade/live collector and public D1 API.
 */
import { corsHeaders, jsonRes } from "./constants.js";
import { handleStreamerFeed } from "./routes/feed.js";
import { handleTicker } from "./routes/ticker.js";
import { handleOverviewData } from "./routes/overview.js";
import { collectLiveStatus } from "./collectors/live.js";
import {
  collectAllWallets,
  collectTradesBatch,
  collectWalletIds,
  internalCollectorToken,
  recomputePnlDaily,
  syncMissingWallets,
  dailyMaintenance,
  writeHeartbeat,
} from "./db.js";
import { handlePnlLeaderboard, handleStreamerPnl } from "./routes/pnl.js";
import { handleStreamerTrades } from "./routes/trades.js";
import { handleStreamerStreams } from "./routes/streams.js";
import { handleSubmission } from "./routes/submissions.js";
import { noteVisit, recentVisitor } from "./visits.js";

export async function runCollection(env) {
        const live = await collectLiveStatus(env);
        let writesOk = live.writesOk !== false;
        if (writesOk) {
          try {
            const sync = await syncMissingWallets(env);
            if (sync.ok === false) writesOk = false;
          } catch (e) {
            console.error("Wallet sync failed", e?.message || String(e));
          }
        }
        const trades = await collectAllWallets(env, { liveIds: live.liveIds || [] });
        if (writesOk) writesOk = await writeHeartbeat(env, { live: live.liveNow, wallets: trades.walletsPolled });
        if (writesOk) await dailyMaintenance(env);
        return { live: live.liveNow, wallets: trades.walletsPolled };
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    // Any site traffic (ticker, feed, overview, live list) marks a visit; KV write throttled to 1 per 5 min.
    let visit = { catchUp: false };
    if (req.method === "GET" && (path === "/api/ticker" || path === "/api/overview-data" || path === "/api/streamers" || /^\/api\/streamer\//.test(path))) {
      visit = await noteVisit(env);
      // First visitor after an idle stretch: one incremental catch-up (from stored cursors, no backfill).
      if (visit.catchUp) ctx.waitUntil(runCollection(env).catch((e) => console.error("Catch-up failed", e?.message || String(e))));
    }

    try {
      if (path === "/" || path === "/api/health") {
        const counts = await env.DB.prepare(
          `SELECT
            (SELECT COUNT(*) FROM streamers) AS streamers,
            (SELECT COUNT(*) FROM wallets) AS wallets,
            (SELECT COUNT(*) FROM trades) AS trades,
            (SELECT COUNT(*) FROM stream_sessions) AS sessions,
            (SELECT COUNT(*) FROM pnl_daily) AS pnl_daily,
            (SELECT COUNT(*) FROM submissions) AS submissions`
        ).first();
        return jsonRes({ ok: true, service: "copylive-collector", db: "copylive", counts }, req, 200, 10);
      }

      if (path === "/api/ticker" && req.method === "GET") {
        return handleTicker(env, req);
      }

      if (path === "/api/overview-data" && req.method === "GET") {
        return handleOverviewData(env, req);
      }

      if (path === "/api/pnl" && req.method === "GET") {
        return handlePnlLeaderboard(url, env, req);
      }

      const mPnl = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/pnl$/);
      if (mPnl && req.method === "GET") {
        return handleStreamerPnl(mPnl[1], url, env, req);
      }

      const mFeed = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/feed$/);
      if (mFeed && req.method === "GET") {
        return handleStreamerFeed(mFeed[1], url, env, req, ctx);
      }

      const mTrades = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/trades$/);
      if (mTrades && req.method === "GET") {
        return handleStreamerTrades(mTrades[1], url, env, req);
      }

      const mStreams = path.match(/^\/api\/streamer\/([a-z0-9-]+)\/streams$/);
      if (mStreams && req.method === "GET") {
        return handleStreamerStreams(mStreams[1], url, env, req);
      }

      if (path === "/api/submissions" && req.method === "POST") {
        return handleSubmission(req, env);
      }

      if (path === "/api/collect-shard" && req.method === "POST") {
        if (!env.HELIUS_API_KEY || req.headers.get("X-Collector-Token") !== (await internalCollectorToken(env))) {
          return jsonRes({ error: "forbidden" }, req, 403);
        }
        const body = await req.json().catch(() => null);
        const ids = Array.isArray(body?.ids) ? body.ids : [];
        const shard = await collectWalletIds(env, ids);
        return jsonRes({ ok: true, ...shard, trades: (shard.trades || []).slice(0, 200) }, req);
      }

      if (path === "/api/collect" && req.method === "POST") {
        if (url.searchParams.get("all") === "1") {
          const out = await collectAllWallets(env, { backfillOnly: url.searchParams.get("backfill") === "1" });
          return jsonRes({ ok: true, ...out }, req);
        }
        const onlyStreamer = url.searchParams.get("streamer") || null;
        const batchSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("batch") || "12", 10) || 12));
        const doLive = url.searchParams.get("live") === "1";
        const out = {};
        if (doLive) out.live = await collectLiveStatus(env);
        out.trades = await collectTradesBatch(env, { batchSize, onlyStreamer });
        return jsonRes({ ok: true, ...out }, req);
      }

      return jsonRes({ error: "not_found" }, req, 404);
    } catch (err) {
      return jsonRes({ error: "internal_error", detail: String(err?.message || err) }, req, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        if (!(await recentVisitor(env))) return; // nobody on the site: no Helius, Alchemy or D1 calls
        await runCollection(env);
      })()
    );
  },
};
