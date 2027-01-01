<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;
use CopyLive\Api\Streamers;

final class Highlights
{
    public static function twitchToken(): ?string {
      $k = Config::keys();
      if ($k['twitch_id'] === '' || $k['twitch_secret'] === '') return null;
      $c = Cache::get('twitch_token', 86400 * 20); if ($c !== null) return $c['token'] ?? null;
      $ch = curl_init('https://id.twitch.tv/oauth2/token');
      curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_POST => true, CURLOPT_POSTFIELDS => http_build_query(['client_id' => $k['twitch_id'], 'client_secret' => $k['twitch_secret'], 'grant_type' => 'client_credentials'])]);
      $r = curl_exec($ch); curl_close($ch);
      $j = $r ? json_decode($r, true) : null;
      if (empty($j['access_token'])) return null;
      Cache::set('twitch_token', ['token' => $j['access_token']]);
      return $j['access_token'];
    }
    public static function twitchHelixClips(string $login): ?array {
      $k = Config::keys(); $tok = self::twitchToken(); if (!$tok) return null;
      $h = ['Authorization: Bearer ' . $tok, 'Client-Id: ' . $k['twitch_id']];
      $u = Http::request('https://api.twitch.tv/helix/users?login=' . rawurlencode($login), null, $h, 10);
      $uj = $u ? json_decode($u, true) : null; $bid = $uj['data'][0]['id'] ?? null; if (!$bid) return null;
      $start = gmdate('Y-m-d\TH:i:s\Z', time() - 7 * 86400);
      $c = Http::request('https://api.twitch.tv/helix/clips?broadcaster_id=' . $bid . '&first=10&started_at=' . $start, null, $h, 10);
      $cj = $c ? json_decode($c, true) : null; if (!isset($cj['data'])) return null;
      $out = [];
      foreach ($cj['data'] as $cl) $out[] = ['type' => 'twitch-clip', 'id' => $cl['id'], 'title' => $cl['title'], 'views' => $cl['view_count'] ?? null, 'time' => strtotime($cl['created_at']), 'thumb' => $cl['thumbnail_url'] ?? null, 'duration' => $cl['duration'] ?? null, 'url' => $cl['url'], 'embed' => 'https://clips.twitch.tv/embed?clip=' . rawurlencode($cl['id'])];
      usort($out, fn($a, $b) => ($b['views'] ?? 0) <=> ($a['views'] ?? 0));
      return $out;
    }
    public static function gql(string $q) {
      $r = Http::request('https://gql.twitch.tv/gql', ['query' => $q], ['Client-Id: kimne78kx3ncx6brgo4mv6wki5h1ko'], 12);
      return $r ? json_decode($r, true) : null;
    }
    public static function twitchPublicMedia(string $login): array {
      $clips = []; $vods = [];
      $j = self::gql('query{user(login:' . json_encode($login) . '){clips(first:10, criteria:{period:LAST_WEEK, sort:VIEWS_DESC}){edges{node{slug title viewCount createdAt durationSeconds thumbnailURL}}} videos(first:3, sort:TIME, type:ARCHIVE){edges{node{id title publishedAt lengthSeconds viewCount previewThumbnailURL}}}}}');
      $u = $j['data']['user'] ?? null;
      foreach (($u['clips']['edges'] ?? []) as $e) { $n = $e['node']; $clips[] = ['type' => 'twitch-clip', 'id' => $n['slug'], 'title' => $n['title'], 'views' => $n['viewCount'] ?? null, 'time' => strtotime($n['createdAt']), 'thumb' => $n['thumbnailURL'] ?? null, 'duration' => $n['durationSeconds'] ?? null, 'url' => 'https://clips.twitch.tv/' . $n['slug'], 'embed' => 'https://clips.twitch.tv/embed?clip=' . rawurlencode($n['slug'])]; }
      foreach (($u['videos']['edges'] ?? []) as $e) { $n = $e['node']; $vods[] = ['type' => 'twitch-vod', 'id' => $n['id'], 'title' => $n['title'], 'views' => $n['viewCount'] ?? null, 'time' => strtotime($n['publishedAt']), 'thumb' => isset($n['previewThumbnailURL']) ? str_replace(['{width}', '{height}'], ['640', '360'], $n['previewThumbnailURL']) : null, 'duration' => $n['lengthSeconds'] ?? null, 'url' => 'https://www.twitch.tv/videos/' . $n['id'], 'embed' => 'https://player.twitch.tv/?video=' . rawurlencode($n['id'])]; }
      return ['clips' => $clips, 'vods' => $vods, 'source' => 'twitch-public'];
    }
    public static function kickMedia(string $slug): array {
      $clips = []; $vods = [];
      $body = Http::request('https://kick.com/api/v2/channels/' . rawurlencode($slug) . '/clips', null, [], 12);
      $j = $body ? json_decode($body, true) : null;
      foreach (($j['clips'] ?? []) as $c) {
        if (($c['privacy'] ?? 'public') !== 'public') continue;
        $clips[] = ['type' => 'kick-clip', 'id' => $c['id'], 'title' => $c['title'], 'views' => $c['views'] ?? $c['view_count'] ?? null, 'time' => strtotime($c['created_at']), 'thumb' => $c['thumbnail_url'] ?? null, 'duration' => $c['duration'] ?? null, 'url' => 'https://kick.com/' . $slug . '?clip=' . $c['id'], 'hls' => $c['clip_url'] ?? $c['video_url'] ?? null];
      }
      usort($clips, fn($a, $b) => ($b['views'] ?? 0) <=> ($a['views'] ?? 0));
      $body = Http::request('https://kick.com/api/v2/channels/' . rawurlencode($slug) . '/videos', null, [], 12);
      $arr = $body ? json_decode($body, true) : null;
      if (is_array($arr)) foreach (array_slice($arr, 0, 3) as $v) {
        $uuid = $v['video']['uuid'] ?? null; if (!$uuid) continue;
        $thumb = $v['thumbnail']['src'] ?? null;
        $vods[] = ['type' => 'kick-vod', 'id' => $uuid, 'title' => $v['session_title'] ?? 'Kick stream', 'views' => $v['views'] ?? null, 'time' => strtotime(($v['start_time'] ?? $v['created_at']) . ' UTC'), 'thumb' => $thumb, 'duration' => isset($v['duration']) ? (int)round($v['duration'] / 1000) : null, 'url' => 'https://kick.com/' . $slug . '/videos/' . $uuid, 'embed' => 'https://kick.com/' . $slug . '/videos/' . $uuid];
      }
      return ['clips' => $clips, 'vods' => $vods, 'source' => 'kick'];
    }
    // YouTube: resolve channel id from the CSV URL (cached), then read the public RSS feed.
    public static function youtubeChannelId(string $url): ?string {
      if (preg_match('~youtube\.com/channel/(UC[A-Za-z0-9_-]{22})~i', $url, $m)) return $m[1];
      $ck = 'ytid:' . strtolower($url);
      $c = Cache::get($ck, 86400 * 30); if ($c !== null) return $c['id'] ?? null;
      $html = Http::request($url, null, ['Accept-Language: en'], 12);
      $id = null;
      if ($html) {
        if (preg_match('~feeds/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{22})~', $html, $m)) $id = $m[1];
        elseif (preg_match('~"externalId":"(UC[A-Za-z0-9_-]{22})"~', $html, $m)) $id = $m[1];
      }
      if ($id) Cache::set($ck, ['id' => $id]);
      return $id;
    }
    public static function youtubeMedia(string $url): array {
      $vods = [];
      $cid = self::youtubeChannelId($url);
      if (!$cid) return ['clips' => [], 'vods' => [], 'source' => 'youtube'];
      $xml = Http::request('https://www.youtube.com/feeds/videos.xml?channel_id=' . $cid, null, [], 12);
      if ($xml && preg_match_all('~<entry>(.*?)</entry>~s', $xml, $mm)) {
        foreach ($mm[1] as $e) {
          if (!preg_match('~<yt:videoId>([^<]+)</yt:videoId>~', $e, $v)) continue;
          $title = preg_match('~<title>([^<]*)</title>~', $e, $t) ? html_entity_decode($t[1], ENT_QUOTES) : '';
          $pub = preg_match('~<published>([^<]+)</published>~', $e, $p) ? strtotime($p[1]) : null;
          $views = preg_match('~<media:statistics views="(\d+)"~', $e, $w) ? (int)$w[1] : null;
          $vid = $v[1];
          $vods[] = ['type' => 'youtube', 'id' => $vid, 'title' => $title, 'views' => $views, 'time' => $pub, 'thumb' => 'https://i.ytimg.com/vi/' . $vid . '/hqdefault.jpg', 'duration' => null, 'url' => 'https://www.youtube.com/watch?v=' . $vid, 'embed' => 'https://www.youtube-nocookie.com/embed/' . $vid];
        }
      }
      return ['clips' => [], 'vods' => $vods, 'source' => 'youtube'];
    }
    public static function list(?string $only = null): array {
      $ck = 'highlights2:' . ($only ?? 'all');
      $c = Cache::get($ck, 900); if ($c !== null) return $c;
      $items = []; $sources = [];
      // Helix stays dormant unless the owner adds Twitch app keys; nothing here depends on it.
      $helix = self::twitchToken() !== null;
      $streamers = Streamers::all();
      if ($only) $streamers = array_values(array_filter($streamers, fn($s) => $s['id'] === $only));
      foreach ($streamers as $s) {
        $chans = $s['channels'];
        // Prefer the streamer's own YouTube uploads, then Kick clips. Twitch clips only via Helix when keys exist.
        usort($chans, fn($a, $b) => (['youtube' => 0, 'kick' => 1, 'twitch' => 2][$a['platform']] ?? 3) <=> (['youtube' => 0, 'kick' => 1, 'twitch' => 2][$b['platform']] ?? 3));
        $picked = [];
        foreach ($chans as $ch) {
          $mk = 'media2:' . $ch['platform'] . ':' . strtolower($ch['channel']);
          $media = Cache::get($mk, 1800);
          if ($media === null) {
            if ($ch['platform'] === 'youtube') $media = self::youtubeMedia($ch['url']);
            elseif ($ch['platform'] === 'kick') $media = self::kickMedia($ch['channel']);
            elseif ($ch['platform'] === 'twitch' && $helix) { $hc = self::twitchHelixClips($ch['channel']); $media = ['clips' => $hc ?? [], 'vods' => [], 'source' => 'twitch-helix']; }
            else continue;
            Cache::set($mk, $media);
          }
          $sources[$media['source']] = true;
          $list = $media['clips'] ? $media['clips'] : $media['vods'];
          foreach (array_slice($list, 0, $only ? 6 : 2) as $m) $picked[] = $m;
          if ($picked && !$only) break;
        }
        foreach ($picked as $m) { $m['streamer'] = $s['id']; $m['streamerName'] = $s['name']; $items[] = $m; }
      }
      usort($items, fn($a, $b) => ($b['time'] ?? 0) <=> ($a['time'] ?? 0));
      $out = ['items' => array_slice($items, 0, 24), 'twitchHelix' => $helix, 'sources' => array_keys($sources), 'updated' => time()];
      Cache::set($ck, $out);
      return $out;
    }

    // ---------- routes ----------
}
