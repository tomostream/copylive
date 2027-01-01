/**
 * Live status and stream session collector (Twitch GQL & Kick).
 */
import { TWITCH_GQL_CLIENT_ID } from "../constants.js";
import { cacheGet, cachePut, tryWrite } from "../state.js";

export async function collectLiveStatus(env) {
  const now = Math.floor(Date.now() / 1000);
  const { results: streamers } = await env.DB.prepare(
    "SELECT id, platform, channels_json, is_live, live_started_at, viewers, last_live_at FROM streamers WHERE active = 1"
  ).all();
  const twChannels = [];
  const kickChannels = [];
  const channelToStreamer = new Map();

  for (const s of streamers) {
    let chs = [];
    try {
      chs = JSON.parse(s.channels_json || "[]");
    } catch {}
    for (const c of chs) {
      if (!c.channel) continue;
      const key = `${c.platform}:${c.channel.toLowerCase()}`;
      channelToStreamer.set(key, { streamerId: s.id, platform: c.platform, channel: c.channel.toLowerCase() });
      if (c.platform === "twitch") twChannels.push(c.channel.toLowerCase());
      else if (c.platform === "kick") kickChannels.push(c.channel.toLowerCase());
    }
  }

  const liveByStreamer = new Map();

  // 1. Twitch GQL (15 aliases per query -> 2-3 subrequests total)
  const uniqTw = [...new Set(twChannels)];
  for (let i = 0; i < uniqTw.length; i += 15) {
    const chunk = uniqTw.slice(i, i + 15);
    const parts = chunk.map(
      (c, idx) =>
        `c${idx}:user(login:${JSON.stringify(c)}){login stream{viewersCount title createdAt} profileImageURL(width:70) lastBroadcast{startedAt}}`
    );
    try {
      const r = await fetch("https://gql.twitch.tv/gql", {
        method: "POST",
        headers: { "Client-Id": TWITCH_GQL_CLIENT_ID, "Content-Type": "application/json" },
        body: JSON.stringify({ query: `query{${parts.join(" ")}}` }),
      });
      if (r.ok) {
        const j = await r.json();
        for (const u of Object.values(j.data || {})) {
          if (!u || !u.login) continue;
          const info = channelToStreamer.get(`twitch:${u.login.toLowerCase()}`);
          if (!info) continue;
          const isLive = Boolean(u.stream);
          const startedAt = u.stream?.createdAt ? Math.floor(Date.parse(u.stream.createdAt) / 1000) : null;
          const lastLive = u.lastBroadcast?.startedAt ? Math.floor(Date.parse(u.lastBroadcast.startedAt) / 1000) : null;
          const prev = liveByStreamer.get(info.streamerId);
          if (!prev || (isLive && !prev.isLive)) {
            liveByStreamer.set(info.streamerId, {
              isLive,
              platform: "twitch",
              channel: u.login.toLowerCase(),
              viewers: u.stream?.viewersCount ?? null,
              title: u.stream?.title ?? null,
              avatar: u.profileImageURL ?? null,
              startedAt: isLive ? startedAt || now : null,
              lastLive: isLive ? startedAt || now : lastLive,
            });
          }
        }
      }
    } catch {}
  }

  // 2. Kick (check up to 6 per run on a rotating cursor to keep subrequests low)
  const uniqKick = [...new Set(kickChannels)];
  if (uniqKick.length > 0) {
    const kRow = await cacheGet("kick_idx");
    let kIdx = kRow ? parseInt(kRow.value, 10) || 0 : 0;
    const batch = [];
    for (let i = 0; i < Math.min(6, uniqKick.length); i++) {
      batch.push(uniqKick[(kIdx + i) % uniqKick.length]);
    }
    kIdx = (kIdx + batch.length) % uniqKick.length;
    await cachePut("kick_idx", { value: String(kIdx) });

    await Promise.all(
      batch.map(async (slug) => {
        try {
          const r = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
            headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (CopyLive)" },
          });
          if (!r.ok) return;
          const d = await r.json();
          const info = channelToStreamer.get(`kick:${slug}`);
          if (!info) return;
          const ls = d.livestream;
          const isLive = Boolean(ls);
          const startRaw = ls?.start_time || ls?.created_at || null;
          const startedAt = startRaw
            ? Math.floor(Date.parse(startRaw.endsWith("Z") ? startRaw : startRaw + "Z") / 1000) || now
            : null;
          const prev = liveByStreamer.get(info.streamerId);
          if (!prev || (isLive && !prev.isLive)) {
            liveByStreamer.set(info.streamerId, {
              isLive,
              platform: "kick",
              channel: slug,
              viewers: ls?.viewer_count ?? null,
              title: ls?.session_title ?? null,
              avatar: d.user?.profile_pic ?? null,
              startedAt: isLive ? startedAt || now : null,
              lastLive: isLive ? startedAt || now : null,
            });
          }
        } catch {}
      })
    );
  }

  // Spark: the homepage embeds each room with its uid and live flag.
  const sparkIds = [...channelToStreamer.keys()].filter((k) => k.startsWith("spark:")).map((k) => k.slice(6));
  if (sparkIds.length) {
    try {
      const r = await fetch("https://tryspark.live/", {
        headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 (CopyLive)" },
      });
      if (r.ok) {
        const html = (await r.text()).replace(/\\"/g, '"');
        for (const id of sparkIds) {
          const at = html.indexOf('"uid":"' + id + '"');
          if (at < 0) continue;
          const seg = html.slice(at, at + 3000);
          const live = /"liveStatus":true/.test(seg) || /"live":true/.test(seg);
          const info = channelToStreamer.get("spark:" + id);
          if (!info) continue;
          const viewers = /"viewer":(\d+)/.exec(seg);
          liveByStreamer.set(info.streamerId, {
            isLive: live,
            platform: "spark",
            channel: id,
            viewers: viewers ? Number(viewers[1]) : null,
            title: null,
            avatar: null,
            startedAt: live ? now : null,
            lastLive: live ? now : null,
          });
        }
      }
    } catch {
      // keep previous status
    }
  }

  // Write only when something changed: live flag flips, or a viewer count moves by >= 25%.
  // Viewer-only churn and updated_at bumps were the bulk of the old per-run writes.
  const prevById = new Map(streamers.map((s) => [s.id, s]));
  const stmts = [];
  for (const [sid, st] of liveByStreamer.entries()) {
    const prev = prevById.get(sid) || {};
    const wasLive = Number(prev.is_live) === 1;
    const isLive = !!st.isLive;
    const pv = Number(prev.viewers || 0);
    const nv = Number(st.viewers || 0);
    const viewersMoved = isLive && Math.abs(nv - pv) >= Math.max(10, pv * 0.25);
    const lastLiveNewer = !isLive && st.lastLive && Number(st.lastLive) > Number(prev.last_live_at || 0) + 60;
    if (wasLive === isLive && !viewersMoved && !lastLiveNewer) continue;
    stmts.push(
      env.DB.prepare(
        "UPDATE streamers SET is_live = ?, viewers = ?, stream_title = COALESCE(?, stream_title), " +
          "avatar_url = COALESCE(?, avatar_url), " +
          "live_started_at = CASE WHEN ? = 1 THEN COALESCE(live_started_at, ?) ELSE NULL END, " +
          "last_live_at = CASE WHEN ? IS NULL THEN last_live_at ELSE MAX(COALESCE(last_live_at, 0), ?) END " +
          "WHERE id = ?"
      ).bind(
        isLive ? 1 : 0,
        isLive ? (st.viewers ?? 0) : null,
        isLive ? st.title : null,
        st.avatar,
        isLive ? 1 : 0,
        st.startedAt || now,
        isLive ? st.lastLive || now : st.lastLive,
        isLive ? st.lastLive || now : st.lastLive,
        sid
      )
    );
  }
  let writesOk = true;
  if (stmts.length > 0) writesOk = (await tryWrite(() => env.DB.batch(stmts))).ok;

  // Sessions: insert on start, close on end. No per-run last_seen/peak updates.
  const { results: openSessions } = await env.DB.prepare(
    "SELECT id, streamer_id, last_seen_at FROM stream_sessions WHERE ended_at IS NULL"
  ).all();
  const openByStreamer = new Map(openSessions.map((s) => [s.streamer_id, s]));
  const sessionStmts = [];
  for (const [sid, st] of liveByStreamer.entries()) {
    const open = openByStreamer.get(sid);
    if (st.isLive && !open) {
      sessionStmts.push(
        env.DB.prepare(
          "INSERT INTO stream_sessions (streamer_id, platform, channel, title, started_at, peak_viewers, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        ).bind(sid, st.platform, st.channel, st.title || "", st.startedAt || now, st.viewers || 0, now)
      );
    } else if (!st.isLive && open) {
      sessionStmts.push(env.DB.prepare("UPDATE stream_sessions SET ended_at = ? WHERE id = ?").bind(now, open.id));
    }
  }
  if (sessionStmts.length > 0 && writesOk) writesOk = (await tryWrite(() => env.DB.batch(sessionStmts))).ok;

  const liveNow = new Set([...liveByStreamer.entries()].filter(([, x]) => x.isLive).map(([sid]) => sid));
  // Streamers the live check did not cover (e.g. Kick channels outside this rotation) keep their stored flag.
  for (const s of streamers) if (!liveByStreamer.has(s.id) && Number(s.is_live) === 1) liveNow.add(s.id);
  return { checked: liveByStreamer.size, liveNow: liveNow.size, liveIds: [...liveNow], writesOk };
}
