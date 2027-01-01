/**
 * Public API route for streamer broadcast session history.
 */
import { jsonRes } from "../constants.js";

export async function handleStreamerStreams(streamerId, url, env, req) {
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "25", 10) || 25));
  const { results } = await env.DB.prepare(
    `SELECT ss.id, ss.platform, ss.channel, ss.title, ss.started_at, ss.ended_at, ss.peak_viewers, ss.last_seen_at,
      (SELECT COUNT(*) FROM trades t WHERE t.streamer_id = ss.streamer_id AND t.ts >= ss.started_at - 300 AND t.ts <= COALESCE(ss.ended_at, ss.last_seen_at) + 300) AS trades_during
    FROM stream_sessions ss
    WHERE ss.streamer_id = ?
    ORDER BY ss.started_at DESC
    LIMIT ?`
  )
    .bind(streamerId, limit)
    .all();

  const now = Math.floor(Date.now() / 1000);
  return jsonRes(
    {
      streamerId,
      sessions: results.map((s) => {
        const endTs = s.ended_at || now;
        return {
          id: s.id,
          platform: s.platform,
          channel: s.channel,
          title: s.title || "",
          startedAt: s.started_at,
          endedAt: s.ended_at,
          isLive: s.ended_at === null,
          durationSec: Math.max(0, endTs - s.started_at),
          peakViewers: s.peak_viewers || 0,
          tradesDuring: s.trades_during || 0,
        };
      }),
    },
    req,
    200,
    30
  );
}
