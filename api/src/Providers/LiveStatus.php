<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Http;

final class LiveStatus
{
    public static function sparkAvatars(): array {
      return [
        'cmxyzwb6400010gjr85vaecs0' => '/assets/avatars/spark-cmxyzwb6400010gjr85vaecs0.webp',
        'cmy01mqxb00hg0gigr6ru48rz' => '/assets/avatars/spark-cmy01mqxb00hg0gigr6ru48rz.webp',
        'cmxw2pd6h01wl0hl0opk47a66' => '/assets/avatars/spark-cmxw2pd6h01wl0hl0opk47a66.webp',
        'cmxvhfdt001t90gjq8d0ogac2' => '/assets/avatars/spark-cmxvhfdt001t90gjq8d0ogac2.webp',
        'cmy03ybgu005q0hkut7svpg8f' => '/assets/avatars/spark-cmy03ybgu005q0hkut7svpg8f.webp',
        'cmxyh3jda00070gjytmlmg2pw' => '/assets/avatars/spark-cmxyh3jda00070gjytmlmg2pw.webp',
        'cmxynah5p000x0glds0t0w9ek' => '/assets/avatars/spark-cmxynah5p000x0glds0t0w9ek.webp',
        'cmxyu9gv800310fl0596kqo48' => '/assets/avatars/spark-cmxyu9gv800310fl0596kqo48.webp',
        'cmxv3wuqh01ar0hlh8gop1u56' => '/assets/avatars/spark-cmxv3wuqh01ar0hlh8gop1u56.webp',
        'cmxzyfnk401gj0gldfs0u9qvc' => '/assets/avatars/spark-cmxzyfnk401gj0gldfs0u9qvc.webp',
        'cmxq0ms66031j0ijtfavo41hx' => '/assets/avatars/spark-cmxq0ms66031j0ijtfavo41hx.webp',
      ];
    }

    // ---------- Spark public homepage ----------
    public static function sparkArrays(string $html): array {
      $flight = '';
      $marker = 'self.__next_f.push([1,';
      $offset = 0; $htmlLen = strlen($html);
      while (($p = strpos($html, $marker, $offset)) !== false) {
        $begin = $p + strlen($marker);
        $offset = $begin;
        if (($html[$begin] ?? '') !== '"') continue;
        for ($j = $begin + 1; $j < $htmlLen; $j++) {
          if ($html[$j] === '\\') { $j++; continue; }
          if ($html[$j] === '"') {
            $v = json_decode(substr($html, $begin, $j - $begin + 1), true);
            if (is_string($v)) $flight .= $v;
            $offset = $j + 1;
            break;
          }
        }
      }
      $result = [];
      foreach (['/get_all_live_list?language=', '/get_all_live_list?language=&live_only=true', '/get_top_record_list'] as $key) {
        $needle = '"' . $key . '":[';
        $pos = strpos($flight, $needle);
        if ($pos === false) continue;
        $start = $pos + strlen($needle) - 1;
        $depth = 0; $inString = false; $escaped = false; $len = strlen($flight);
        for ($i = $start; $i < $len; $i++) {
          $c = $flight[$i];
          if ($inString) {
            if ($escaped) $escaped = false;
            elseif ($c === '\\') $escaped = true;
            elseif ($c === '"') $inString = false;
          } elseif ($c === '"') $inString = true;
          elseif ($c === '[') $depth++;
          elseif ($c === ']') {
            $depth--;
            if ($depth === 0) {
              $arr = json_decode(substr($flight, $start, $i - $start + 1), true);
              if (is_array($arr)) $result[$key] = $arr;
              break;
            }
          }
        }
      }
      return $result;
    }

    public static function sparkLive(array $streamers): array {
      $wanted = [];
      foreach ($streamers as $s) foreach ($s['channels'] as $c) if ($c['platform'] === 'spark') $wanted[$c['channel']] = true;
      if (!$wanted) return [];
      $state = Cache::get('spark-live1', 365 * 86400);
      if (is_array($state) && time() - (int)($state['at'] ?? 0) < 60) return $state['status'] ?? [];

      $lock = @fopen(Cache::dir() . '/spark-live.lock', 'c');
      if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {
        fclose($lock);
        return is_array($state) ? ($state['status'] ?? []) : [];
      }
      try {
        $prev = is_array($state) ? ($state['status'] ?? []) : [];
        $html = Http::request('https://tryspark.live/', null, ['Accept: text/html', 'Accept-Encoding: identity'], 10);
        $lists = $html !== null ? self::sparkArrays($html) : [];
        $all = $lists['/get_all_live_list?language='] ?? null;
        $only = $lists['/get_all_live_list?language=&live_only=true'] ?? null;
        if ($all === null && $only === null) {
          $status = $prev;
          if (time() - (int)($state['successAt'] ?? 0) > 300) {
            foreach ($status as &$st) { $st['live'] = false; $st['viewers'] = null; }
            unset($st);
          }
          Cache::set('spark-live1', ['at' => time(), 'successAt' => $state['successAt'] ?? 0, 'status' => $status]);
          return $status;
        }
        $status = [];
        foreach (array_keys($wanted) as $id) {
          $status['spark:' . $id] = ['live' => false, 'viewers' => null, 'title' => null, 'avatar' => $prev['spark:' . $id]['avatar'] ?? null, 'lastLive' => $prev['spark:' . $id]['lastLive'] ?? null];
        }
        foreach ([$lists['/get_top_record_list'] ?? [], $all ?? [], $only ?? []] as $li => $list) {
          foreach ($list as $item) {
            if (!is_array($item)) continue;
            $id = (string)($item['uid'] ?? '');
            if (!isset($wanted[$id])) continue;
            $key = 'spark:' . $id;
            if (!empty($item['image_url']) && is_string($item['image_url'])) $status[$key]['avatar'] = $item['image_url'];
            $isLive = $li > 0 && (($item['live'] ?? null) === true || (!array_key_exists('live', $item) && ($item['types'] ?? 'live') === 'live'));
            $start = $item['start_time'] ?? null;
            $published = $item['published_at'] ?? null;
            foreach ([$start, $published] as $t) {
              if (is_numeric($t) && (int)$t > 0) {
                $t = (int)$t; if ($t > 100000000000) $t = (int)($t / 1000);
                $status[$key]['lastLive'] = max((int)$status[$key]['lastLive'], min(time(), $t));
              }
            }
            if ($isLive) {
              $status[$key]['live'] = true;
              $status[$key]['viewers'] = isset($item['viewer']) && is_numeric($item['viewer']) ? (int)$item['viewer'] : null;
              $status[$key]['title'] = is_string($item['title'] ?? null) && $item['title'] !== '$undefined' ? $item['title'] : null;
              $status[$key]['lastLive'] = time();
              if (is_numeric($start) && (int)$start > 0) $status[$key]['startedAt'] = (int)$start > 100000000000 ? (int)($start / 1000) : (int)$start;
            }
          }
        }
        Cache::set('spark-live1', ['at' => time(), 'successAt' => time(), 'status' => $status]);
        return $status;
      } finally {
        if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
      }
    }

    public static function sparkEmbedBlocked(array $streamers): bool {
      $c = Cache::get('spark-embed1', 600);
      if (is_array($c)) return !empty($c['blocked']);
      foreach ($streamers as $s) if ($s['platform'] === 'spark' && $s['channels']) {
        $url = 'https://embed.tryspark.live/embed/player?uid=' . rawurlencode($s['channels'][0]['channel']) . '&parent=copylive.fun&lang=en';
        $html = Http::request($url, null, ['Accept: text/html', 'Accept-Encoding: identity'], 8);
        $prev = Cache::get('spark-embed1', 365 * 86400);
        $blocked = $html !== null ? str_contains($html, 'ParentNotAllowed') : (is_array($prev) ? !empty($prev['blocked']) : true);
        Cache::set('spark-embed1', ['blocked' => $blocked]);
        return $blocked;
      }
      return false;
    }

    // ---------- live status ----------
    public static function live(array $streamers): array {
      $cached = Cache::get('live2', 60);
      if ($cached !== null) return $cached;
      $tw = []; $kk = [];
      foreach ($streamers as $s) foreach ($s['channels'] as $c) {
        if ($c['platform'] === 'twitch') $tw[$c['channel']] = true;
        if ($c['platform'] === 'kick') $kk[$c['channel']] = true;
      }
      $status = [];
      $tw = array_keys($tw);
      if ($tw) {
        $parts = [];
        foreach ($tw as $i => $c) $parts[] = 'c' . $i . ':user(login:' . json_encode($c) . '){login stream{viewersCount title} profileImageURL(width:70) lastBroadcast{startedAt}}';
        // Twitch allows at most 15 root aliases per query, so batch.
        $reqs = [];
        foreach (array_chunk($parts, 15) as $bi => $chunk) $reqs[$bi] = ['url' => 'https://gql.twitch.tv/gql', 'post' => ['query' => 'query{' . implode(' ', $chunk) . '}'], 'headers' => ['Client-Id: kimne78kx3ncx6brgo4mv6wki5h1ko']];
        $users = [];
        foreach (Http::multi($reqs, 12) as $body) { $j = $body ? json_decode($body, true) : null; foreach (($j['data'] ?? []) as $u) $users[] = $u; }
        foreach ($users as $u) {
          if (!$u || empty($u['login'])) continue;
          $status['twitch:' . strtolower($u['login'])] = ['live' => !empty($u['stream']), 'viewers' => $u['stream']['viewersCount'] ?? null, 'title' => $u['stream']['title'] ?? null, 'avatar' => $u['profileImageURL'] ?? null, 'lastLive' => isset($u['lastBroadcast']['startedAt']) ? strtotime($u['lastBroadcast']['startedAt']) : null];
        }
      }
      if ($kk) {
        $reqs = [];
        foreach (array_keys($kk) as $c) $reqs[$c] = ['url' => 'https://kick.com/api/v2/channels/' . rawurlencode($c)];
        foreach (Http::multi($reqs, 10) as $c => $body) {
          if (!$body) continue;
          $d = json_decode($body, true); if (!is_array($d)) continue;
          $ls = $d['livestream'] ?? null;
          $status['kick:' . $c] = ['live' => !empty($ls), 'viewers' => $ls['viewer_count'] ?? null, 'title' => $ls['session_title'] ?? null, 'avatar' => $d['user']['profile_pic'] ?? null, 'startedAt' => !empty($ls['start_time']) ? (strtotime($ls['start_time'] . (preg_match('/(Z|[+-]\d\d:?\d\d)$/', $ls['start_time']) ? '' : ' UTC')) ?: null) : (!empty($ls['created_at']) ? (strtotime($ls['created_at'] . (preg_match('/(Z|[+-]\d\d:?\d\d)$/', $ls['created_at']) ? '' : ' UTC')) ?: null) : null)];
        }
      }
      // Kick: last stream start from the channel videos list
      foreach (array_keys($kk) as $c) {
        $vk = 'kickvod:' . $c; $v = Cache::get($vk, 1800);
        if ($v === null) {
          $body = Http::request('https://kick.com/api/v2/channels/' . rawurlencode($c) . '/videos', null, [], 10);
          $arr = $body ? json_decode($body, true) : null;
          $v = ['lastLive' => null];
          if (is_array($arr)) { foreach ($arr as $vid) { $ts = isset($vid['start_time']) ? strtotime($vid['start_time'] . ' UTC') : null; if ($ts) $v['lastLive'] = max($v['lastLive'] ?? 0, $ts); } Cache::set($vk, $v); }
        }
        $key = 'kick:' . $c;
        if (!isset($status[$key])) $status[$key] = ['live' => false, 'viewers' => null, 'title' => null, 'avatar' => null];
        $status[$key]['lastLive'] = $v['lastLive'] ?? null;
      }
      Cache::set('live2', $status);
      return $status;
    }

}
