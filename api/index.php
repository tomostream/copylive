<?php
// CopyLive API: streamer list (from streamers.csv), live status, wallet trade feeds.
// API keys stay server-side: read from environment, or from ../cl-data/keys.php (outside web root) or ./cl-data/keys.php (blocked by .htaccess).
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function cl_keys(): array {
  static $k = null;
  if ($k !== null) return $k;
  $k = ['helius' => getenv('HELIUS_API_KEY') ?: '', 'alchemy' => getenv('ALCHEMY_API_KEY') ?: '', 'alchemy_keys' => [], 'twitch_id' => getenv('TWITCH_CLIENT_ID') ?: '', 'twitch_secret' => getenv('TWITCH_CLIENT_SECRET') ?: ''];
  foreach ([getenv('ALCHEMY_API_KEY_PREMIUM') ?: '', getenv('ALCHEMY_API_KEY') ?: ''] as $a) if ($a !== '') $k['alchemy_keys'][] = $a;
  foreach (explode(',', getenv('ALCHEMY_API_KEYS_BACKUP') ?: '') as $a) { $a = trim($a); if ($a !== '') $k['alchemy_keys'][] = $a; }
  foreach ([__DIR__ . '/../cl-data/keys.php', __DIR__ . '/../../cl-data/keys.php', __DIR__ . '/cl-data/keys.php'] as $f) {
    if (is_file($f)) {
      $j = include $f;
      if (is_array($j)) {
        foreach (['helius','alchemy','twitch_id','twitch_secret'] as $n) if (empty($k[$n]) && !empty($j[$n])) $k[$n] = $j[$n];
        if (!empty($j['alchemy_keys']) && is_array($j['alchemy_keys'])) foreach ($j['alchemy_keys'] as $a) if ($a && !in_array($a, $k['alchemy_keys'], true)) $k['alchemy_keys'][] = $a;
      }
    }
  }
  if ($k['alchemy'] !== '' && !in_array($k['alchemy'], $k['alchemy_keys'], true)) $k['alchemy_keys'][] = $k['alchemy'];
  if ($k['alchemy'] === '' && $k['alchemy_keys']) $k['alchemy'] = $k['alchemy_keys'][0];
  $k['alchemy_keys'] = array_values(array_unique($k['alchemy_keys']));
  return $k;
}

function cl_cache_dir(): string {
  static $d = null;
  if ($d !== null) return $d;
  $d = __DIR__ . '/../cl-data/cache'; // protected by .htaccess
  if (!is_dir($d)) { @mkdir($d, 0700, true); }
  if (!is_dir($d) || !is_writable($d)) {
    $t = sys_get_temp_dir() . '/copylive-cache';
    if (!is_dir($t)) @mkdir($t, 0700, true);
    if (is_writable($t)) $d = $t;
  }
  return $d;
}
function cl_cache_get(string $key, int $ttl) {
  $f = cl_cache_dir() . '/' . sha1($key) . '.json';
  if (is_file($f) && time() - filemtime($f) < $ttl) { $j = json_decode((string)file_get_contents($f), true); if ($j !== null) return $j; }
  return null;
}
function cl_cache_set(string $key, $val): void {
  @file_put_contents(cl_cache_dir() . '/' . sha1($key) . '.json', json_encode($val), LOCK_EX);
}

function cl_http(string $url, ?array $post = null, array $headers = [], int $timeout = 12, bool $keepErrors = false): ?string {
  $ch = curl_init($url);
  $h = array_merge(['Accept: application/json', 'User-Agent: Mozilla/5.0 (CopyLive)'], $headers);
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_HTTPHEADER => $h]);
  if ($post !== null) { curl_setopt($ch, CURLOPT_POST, true); curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($post)); $h[] = 'Content-Type: application/json'; curl_setopt($ch, CURLOPT_HTTPHEADER, $h); }
  $r = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  curl_close($ch);
  if ($r === false || ($code >= 400 && !$keepErrors)) return null;
  return (string)$r;
}
function cl_http_multi(array $reqs, int $timeout = 12): array {
  $mh = curl_multi_init(); $hs = [];
  curl_multi_setopt($mh, CURLMOPT_MAX_HOST_CONNECTIONS, 24);
  foreach ($reqs as $i => $q) {
    $ch = curl_init($q['url']);
    $h = array_merge(['Accept: application/json', 'User-Agent: Mozilla/5.0 (CopyLive)'], $q['headers'] ?? []);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6]);
    if (isset($q['post'])) { curl_setopt($ch, CURLOPT_POST, true); curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($q['post'])); $h[] = 'Content-Type: application/json'; }
    curl_setopt($ch, CURLOPT_HTTPHEADER, $h);
    curl_multi_add_handle($mh, $ch); $hs[$i] = $ch;
  }
  do { $st = curl_multi_exec($mh, $running); if ($running) curl_multi_select($mh, 0.5); } while ($running && $st == CURLM_OK);
  $out = [];
  foreach ($hs as $i => $ch) { $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE); $body = curl_multi_getcontent($ch); $out[$i] = ($code >= 200 && $code < 400) || ($code == 404 && !empty($reqs[$i]['keep404'])) ? $body : null; curl_multi_remove_handle($mh, $ch); curl_close($ch); }
  curl_multi_close($mh);
  return $out;
}
function cl_rpc(string $url, string $method, array $params) {
  $r = cl_http($url, ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => $params]);
  if ($r === null) return null;
  $j = json_decode($r, true);
  return $j['result'] ?? null;
}

// ---------- streamers ----------
function cl_slug(string $s): string { return trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($s)), '-'); }
function cl_channel_from_url(string $platform, string $url): string {
  $url = trim($url);
  if ($platform === 'twitch' && preg_match('~twitch\.tv/([^/?\s]+)~i', $url, $m)) return strtolower($m[1]);
  if ($platform === 'kick' && preg_match('~kick\.com/([^/?\s]+)~i', $url, $m)) return strtolower($m[1]);
  if ($platform === 'spark' && preg_match('~(?:www\.)?tryspark\.live/([a-zA-Z0-9]+)~i', $url, $m)) return $m[1];
  if ($platform === 'youtube' && preg_match('~youtube\.com/(@[^/?\s]+|channel/[^/?\s]+)~i', $url, $m)) return $m[1];
  return '';
}
function cl_streamers(): array {
  $f = __DIR__ . '/../data/streamers.csv';
  if (!is_file($f)) return [];
  $fh = fopen($f, 'r');
  $head = fgetcsv($fh);
  if ($head) $head[0] = preg_replace('/^\xEF\xBB\xBF/', '', $head[0]);
  $out = []; $seen = [];
  while (($row = fgetcsv($fh)) !== false) {
    if (count($row) < 5) continue;
    $r = array_combine($head, array_pad($row, count($head), ''));
    $name = trim($r['display_name'] ?? '');
    if ($name === '') continue;
    $id = cl_slug($name);
    if (strtolower(trim($r['main_streaming_platform'] ?? '')) === 'spark') {
      $sparkId = cl_slug(ltrim(trim($r['x_handle'] ?? ''), '@')) ?: $id;
      $id = 'spark-' . ($sparkId ?: substr(sha1($name), 0, 10));
    }
    if (isset($seen[$id])) continue;
    $seen[$id] = true;
    $platRaw = strtolower($r['main_streaming_platform'] ?? '');
    $platform = str_contains($platRaw, 'kick') ? 'kick' : (str_contains($platRaw, 'youtube') ? 'youtube' : (str_contains($platRaw, 'twitch') ? 'twitch' : $platRaw));
    $channels = [];
    $main = cl_channel_from_url($platform, $r['channel_url'] ?? '');
    if ($main !== '') $channels[] = ['platform' => $platform, 'channel' => $main, 'url' => trim($r['channel_url'])];
    foreach (explode(';', $r['other_platforms'] ?? '') as $p) {
      $p = trim($p);
      foreach (['twitch', 'kick', 'youtube'] as $pl) {
        $c = cl_channel_from_url($pl, $p);
        if ($c !== '' && preg_match('~^' . $pl . '~i', $p)) {
          $dup = false; foreach ($channels as $x) if ($x['platform'] === $pl && strtolower($x['channel']) === strtolower($c)) $dup = true;
          if (!$dup) $channels[] = ['platform' => $pl, 'channel' => $c, 'url' => trim(substr($p, strpos($p, ':') + 1))];
        }
      }
    }
    $chains = [];
    foreach (explode(';', strtolower($r['chains_traded'] ?? '')) as $c) { $c = trim($c); if ($c === 'bsc' || $c === 'bnb' || $c === 'bnb chain') $c = 'bnb'; if (in_array($c, ['solana','base','bnb','ethereum'])) $chains[] = $c; }
    $sol = array_values(array_filter(array_map('trim', explode(';', $r['solana_wallets'] ?? ''))));
    $evm = array_values(array_filter(array_map('trim', explode(';', $r['evm_wallets'] ?? ''))));
    $followers = null;
    if (preg_match('/\d+/', str_replace(',', '', $r['streaming_followers'] ?? ''), $m)) $followers = (int)$m[0];
    $out[] = [
      'id' => $id, 'name' => $name, 'x' => ltrim(trim($r['x_handle'] ?? ''), '@'),
      'platform' => $platform, 'channels' => $channels,
      'chains' => array_values(array_unique($chains)),
      'wallets' => ['solana' => $sol, 'evm' => $evm],
      'confidence' => trim($r['wallet_confidence'] ?? ''),
      'walletSource' => trim($r['wallet_source_url'] ?? ''),
      'followers' => $followers, 'live' => false, 'viewers' => null, 'title' => null, 'avatar' => $platform === 'spark' ? (cl_spark_avatars()[$main] ?? null) : null, 'lastLive' => null,
      'xFollowers' => preg_match('/\d+/', str_replace(',', '', $r['x_followers'] ?? ''), $mx) ? (int)$mx[0] : null,
      'streamFollowers' => preg_match('/\d+/', str_replace(',', '', $r['streaming_followers'] ?? ''), $ms) ? (int)$ms[0] : null,
      'walletEvidence' => trim($r['wallet_evidence'] ?? ''),
    ];
  }
  fclose($fh);
  return $out;
}

function cl_spark_avatars(): array {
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
function cl_spark_arrays(string $html): array {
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

function cl_spark_live(array $streamers): array {
  $wanted = [];
  foreach ($streamers as $s) foreach ($s['channels'] as $c) if ($c['platform'] === 'spark') $wanted[$c['channel']] = true;
  if (!$wanted) return [];
  $state = cl_cache_get('spark-live1', 365 * 86400);
  if (is_array($state) && time() - (int)($state['at'] ?? 0) < 60) return $state['status'] ?? [];

  $lock = @fopen(cl_cache_dir() . '/spark-live.lock', 'c');
  if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {
    fclose($lock);
    return is_array($state) ? ($state['status'] ?? []) : [];
  }
  try {
    $prev = is_array($state) ? ($state['status'] ?? []) : [];
    $html = cl_http('https://tryspark.live/', null, ['Accept: text/html', 'Accept-Encoding: identity'], 10);
    $lists = $html !== null ? cl_spark_arrays($html) : [];
    $all = $lists['/get_all_live_list?language='] ?? null;
    $only = $lists['/get_all_live_list?language=&live_only=true'] ?? null;
    if ($all === null && $only === null) {
      $status = $prev;
      if (time() - (int)($state['successAt'] ?? 0) > 300) {
        foreach ($status as &$st) { $st['live'] = false; $st['viewers'] = null; }
        unset($st);
      }
      cl_cache_set('spark-live1', ['at' => time(), 'successAt' => $state['successAt'] ?? 0, 'status' => $status]);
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
    cl_cache_set('spark-live1', ['at' => time(), 'successAt' => time(), 'status' => $status]);
    return $status;
  } finally {
    if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
  }
}

function cl_spark_embed_blocked(array $streamers): bool {
  $c = cl_cache_get('spark-embed1', 600);
  if (is_array($c)) return !empty($c['blocked']);
  foreach ($streamers as $s) if ($s['platform'] === 'spark' && $s['channels']) {
    $url = 'https://embed.tryspark.live/embed/player?uid=' . rawurlencode($s['channels'][0]['channel']) . '&parent=copylive.fun&lang=en';
    $html = cl_http($url, null, ['Accept: text/html', 'Accept-Encoding: identity'], 8);
    $prev = cl_cache_get('spark-embed1', 365 * 86400);
    $blocked = $html !== null ? str_contains($html, 'ParentNotAllowed') : (is_array($prev) ? !empty($prev['blocked']) : true);
    cl_cache_set('spark-embed1', ['blocked' => $blocked]);
    return $blocked;
  }
  return false;
}

// ---------- live status ----------
function cl_live(array $streamers): array {
  $cached = cl_cache_get('live2', 60);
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
    foreach (cl_http_multi($reqs, 12) as $body) { $j = $body ? json_decode($body, true) : null; foreach (($j['data'] ?? []) as $u) $users[] = $u; }
    foreach ($users as $u) {
      if (!$u || empty($u['login'])) continue;
      $status['twitch:' . strtolower($u['login'])] = ['live' => !empty($u['stream']), 'viewers' => $u['stream']['viewersCount'] ?? null, 'title' => $u['stream']['title'] ?? null, 'avatar' => $u['profileImageURL'] ?? null, 'lastLive' => isset($u['lastBroadcast']['startedAt']) ? strtotime($u['lastBroadcast']['startedAt']) : null];
    }
  }
  if ($kk) {
    $reqs = [];
    foreach (array_keys($kk) as $c) $reqs[$c] = ['url' => 'https://kick.com/api/v2/channels/' . rawurlencode($c)];
    foreach (cl_http_multi($reqs, 10) as $c => $body) {
      if (!$body) continue;
      $d = json_decode($body, true); if (!is_array($d)) continue;
      $ls = $d['livestream'] ?? null;
      $status['kick:' . $c] = ['live' => !empty($ls), 'viewers' => $ls['viewer_count'] ?? null, 'title' => $ls['session_title'] ?? null, 'avatar' => $d['user']['profile_pic'] ?? null, 'startedAt' => !empty($ls['start_time']) ? (strtotime($ls['start_time'] . (preg_match('/(Z|[+-]\d\d:?\d\d)$/', $ls['start_time']) ? '' : ' UTC')) ?: null) : (!empty($ls['created_at']) ? (strtotime($ls['created_at'] . (preg_match('/(Z|[+-]\d\d:?\d\d)$/', $ls['created_at']) ? '' : ' UTC')) ?: null) : null)];
    }
  }
  // Kick: last stream start from the channel videos list
  foreach (array_keys($kk) as $c) {
    $vk = 'kickvod:' . $c; $v = cl_cache_get($vk, 1800);
    if ($v === null) {
      $body = cl_http('https://kick.com/api/v2/channels/' . rawurlencode($c) . '/videos', null, [], 10);
      $arr = $body ? json_decode($body, true) : null;
      $v = ['lastLive' => null];
      if (is_array($arr)) { foreach ($arr as $vid) { $ts = isset($vid['start_time']) ? strtotime($vid['start_time'] . ' UTC') : null; if ($ts) $v['lastLive'] = max($v['lastLive'] ?? 0, $ts); } cl_cache_set($vk, $v); }
    }
    $key = 'kick:' . $c;
    if (!isset($status[$key])) $status[$key] = ['live' => false, 'viewers' => null, 'title' => null, 'avatar' => null];
    $status[$key]['lastLive'] = $v['lastLive'] ?? null;
  }
  cl_cache_set('live2', $status);
  return $status;
}

// ---------- token metadata ----------
function cl_unknown_symbol(?string $symbol, string $mint): bool {
  if ($symbol === null || trim($symbol) === '' || $symbol === '?') return true;
  return $symbol === substr($mint, 0, 4) . '..' || $symbol === cl_short_mint($mint);
}
function cl_short_mint(string $mint): string {
  return strlen($mint) > 9 ? substr($mint, 0, 4) . '…' . substr($mint, -4) : $mint;
}
function cl_token_clean($v): string {
  return is_string($v) || is_int($v) ? trim(str_replace("\0", '', (string)$v)) : '';
}
function cl_sol_tokens(array $mints, bool $cacheOnly = false): array {
  $mints = array_values(array_unique(array_filter($mints))); $out = []; $need = [];
  foreach ($mints as $m) {
    $c = cl_cache_get('tok:' . $m, 86400);
    if ($c !== null && cl_token_clean($c['symbol'] ?? '') !== '') $out[$m] = $c;
    elseif (!$cacheOnly && cl_cache_get('tokmiss2:' . $m, 300) === null) $need[] = $m;
  }
  if (!$need) return $out;
  $save = function ($m, $symbol, $name, $icon) use (&$out, &$need) {
    $symbol = cl_token_clean($symbol);
    if ($symbol === '' || isset($out[$m])) return;
    // The requested address must match exactly (EVM addresses are case-insensitive).
    foreach ($need as $n) {
      if ($n === $m || (str_starts_with((string)$n, '0x') && strtolower((string)$n) === strtolower((string)$m))) {
        $v = ['symbol' => $symbol, 'name' => cl_token_clean($name), 'icon' => is_string($icon) && $icon !== '' ? $icon : null];
        $out[$n] = $v; cl_cache_set('tok:' . $n, $v); return;
      }
    }
  };
  $missing = function () use (&$need, &$out) { return array_values(array_filter($need, fn($m) => !isset($out[$m]))); };
  $reqs = [];
  $sol = array_values(array_filter($need, fn($m) => !str_starts_with((string)$m, '0x')));
  foreach (array_chunk($sol, 50) as $i => $chunk) $reqs[$i] = ['url' => 'https://lite-api.jup.ag/tokens/v2/search?query=' . rawurlencode(implode(',', $chunk))];
  if ($reqs) foreach (cl_http_multi($reqs, 6) as $body) {
    $arr = $body ? json_decode($body, true) : null;
    if (!is_array($arr)) continue;
    foreach ($arr as $t) if (is_array($t) && !empty($t['id'])) $save($t['id'], $t['symbol'] ?? null, $t['name'] ?? null, $t['icon'] ?? null);
  }
  $reqs = [];
  foreach (array_chunk($missing(), 30) as $i => $chunk) $reqs[$i] = ['url' => 'https://api.dexscreener.com/latest/dex/tokens/' . implode(',', array_map('rawurlencode', $chunk))];
  if ($reqs) foreach (cl_http_multi($reqs, 6) as $body) {
    $j = $body ? json_decode($body, true) : null;
    foreach (($j['pairs'] ?? []) ?: [] as $pair) {
      foreach (['baseToken', 'quoteToken'] as $side) {
        $t = $pair[$side] ?? null;
        if (!is_array($t) || empty($t['address'])) continue;
        $save($t['address'], $t['symbol'] ?? null, $t['name'] ?? null, $side === 'baseToken' ? ($pair['info']['imageUrl'] ?? null) : null);
      }
    }
  }
  $key = cl_keys()['helius'];
  $left = array_values(array_filter($missing(), fn($m) => !str_starts_with((string)$m, '0x')));
  $reqs = [];
  if ($key !== '') foreach (array_chunk($left, 100) as $i => $chunk) $reqs[$i] = [
    'url' => 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($key),
    'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'getAssetBatch', 'params' => ['ids' => $chunk]],
  ];
  if ($reqs) foreach (cl_http_multi($reqs, 6) as $body) {
    $j = $body ? json_decode($body, true) : null;
    foreach (($j['result'] ?? []) ?: [] as $t) {
      if (!is_array($t) || empty($t['id'])) continue;
      $md = $t['content']['metadata'] ?? [];
      $symbol = cl_token_clean($md['symbol'] ?? '') ?: cl_token_clean($t['token_info']['symbol'] ?? '');
      $save($t['id'], $symbol, $md['name'] ?? null, $t['content']['links']['image'] ?? null);
    }
  }
  foreach ($missing() as $m) cl_cache_set('tokmiss2:' . $m, ['missing' => true]);
  return $out;
}

// Refresh token labels even when the trade or overview itself comes from cache.
function cl_enrich_tokens(array $data): array {
  $need = [];
  $collect = function ($v) use (&$collect, &$need) {
    if (!is_array($v)) return;
    if (isset($v['mint']) && is_string($v['mint']) && array_key_exists('symbol', $v) && $v['mint'] !== 'native') {
      if (cl_unknown_symbol(isset($v['symbol']) ? (string)$v['symbol'] : null, $v['mint'])) $need[] = $v['mint'];
    }
    foreach ($v as $x) if (is_array($x)) $collect($x);
  };
  $collect($data);
  if (!$need) return $data;
  $meta = cl_sol_tokens(array_values(array_unique($need)));
  $apply = function ($v) use (&$apply, $meta) {
    if (isset($v['mint']) && is_string($v['mint']) && array_key_exists('symbol', $v) && $v['mint'] !== 'native') {
      if (cl_unknown_symbol(isset($v['symbol']) ? (string)$v['symbol'] : null, $v['mint'])) {
        $m = $meta[$v['mint']] ?? null;
        if ($m) {
          $v['symbol'] = $m['symbol']; $v['icon'] = $m['icon'] ?? ($v['icon'] ?? null);
          if (array_key_exists('tokenName', $v)) $v['tokenName'] = $m['name'] ?? null;
          unset($v['unknownSymbol']);
        } else {
          $v['symbol'] = cl_short_mint($v['mint']); $v['unknownSymbol'] = true;
        }
      }
    }
    foreach ($v as $k => $x) if (is_array($x)) $v[$k] = $apply($x);
    return $v;
  };
  return $apply($data);
}

function cl_json_tokens(array $data): string { return (string)json_encode(cl_enrich_tokens($data)); }

// ---------- Solana feed ----------
const CL_SOL = 'So11111111111111111111111111111111111111112';
const CL_QUOTES_SOL = [
  'So11111111111111111111111111111111111111112' => ['SOL', 9],
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' => ['USDC', 6],
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' => ['USDT', 6],
];
function cl_sol_trades(string $wallet, ?array $historyPage = null): array {
  $key = cl_keys()['helius'];
  if ($key === '') return ['trades' => [], 'error' => 'feed_unavailable'];
  $ck = 'sol3:' . $wallet;
  $c = $historyPage === null ? cl_cache_get($ck, !empty($GLOBALS['cl_fast']) ? 300 : 20) : null; if ($c !== null && empty($c['error'])) return $c;
  $url = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($wallet) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP';
  if ($historyPage !== null) $r = $historyPage['body'];
  else if (array_key_exists($wallet, $GLOBALS['cl_pre'] ?? [])) { $r = $GLOBALS['cl_pre'][$wallet]; unset($GLOBALS['cl_pre'][$wallet]); }
  else $r = cl_http($url, null, [], 20, true);
  $txs = $r ? json_decode($r, true) : null;
  if (!is_array($txs) || isset($txs['error'])) {
    // Helius returns an error object when no SWAP is found inside its search window.
    $res = ['trades' => [], 'checked' => 0, 'next' => null, 'oldest' => null];
    if (is_array($txs) && isset($txs['error']) && is_string($txs['error']) && preg_match('/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/', $txs['error'], $m)) $res['next'] = $m[1];
    if ($r === null && $txs === null) $res['error'] = 'feed_unavailable';
    if ($historyPage === null) cl_cache_set($ck, $res);
    return $res;
  }
  $trades = []; $checked = 0; $notPayer = 0;
  foreach ($txs as $t) {
    if (($t['type'] ?? '') !== 'SWAP' || !empty($t['transactionError'])) continue;
    if (($t['feePayer'] ?? '') !== $wallet) $notPayer++;
    $delta = []; $native = 0; $involved = (($t['feePayer'] ?? '') === $wallet);
    foreach ($t['accountData'] ?? [] as $a) {
      if (($a['account'] ?? '') === $wallet) $native += (int)($a['nativeBalanceChange'] ?? 0);
      foreach ($a['tokenBalanceChanges'] ?? [] as $tb) {
        if (($tb['userAccount'] ?? '') !== $wallet) continue;
        $involved = true;
        $ra = $tb['rawTokenAmount'] ?? [];
        $amt = ((float)($ra['tokenAmount'] ?? 0)) / pow(10, (int)($ra['decimals'] ?? 0));
        $delta[$tb['mint']] = ($delta[$tb['mint']] ?? 0) + $amt;
      }
    }
    foreach ($t['tokenTransfers'] ?? [] as $tt) {
      if (($tt['toUserAccount'] ?? '') === $wallet || ($tt['fromUserAccount'] ?? '') === $wallet) $involved = true;
    }
    if (!$involved) continue;
    $checked++;
    // Fallback when token balance changes are not attributed: use transfers to/from the wallet.
    if (!$delta) {
      foreach ($t['tokenTransfers'] ?? [] as $tt) {
        $m = $tt['mint']; $amt = (float)$tt['tokenAmount'];
        if (($tt['toUserAccount'] ?? '') === $wallet) $delta[$m] = ($delta[$m] ?? 0) + $amt;
        if (($tt['fromUserAccount'] ?? '') === $wallet) $delta[$m] = ($delta[$m] ?? 0) - $amt;
      }
    }
    $solDelta = $native / 1e9;
    if (abs($solDelta) > 0.0005) $delta[CL_SOL] = ($delta[CL_SOL] ?? 0) + $solDelta + ((($t['feePayer'] ?? '') === $wallet) ? ((int)($t['fee'] ?? 0)) / 1e9 : 0);
    $ins = []; $outs = [];
    foreach ($delta as $m => $v) { if ($v > 0) $ins[$m] = $v; elseif ($v < 0) $outs[$m] = -$v; }
    if (!$ins || !$outs) continue;
    $side = null; $mint = null; $amt = null; $qMint = null; $qAmt = null;
    $nonQuoteIn = array_filter($ins, fn($m) => !isset(CL_QUOTES_SOL[$m]), ARRAY_FILTER_USE_KEY);
    $nonQuoteOut = array_filter($outs, fn($m) => !isset(CL_QUOTES_SOL[$m]), ARRAY_FILTER_USE_KEY);
    if ($nonQuoteIn && !$nonQuoteOut) { $side = 'buy'; $mint = array_key_first($nonQuoteIn); $amt = $nonQuoteIn[$mint]; $qMint = array_key_first($outs); $qAmt = $outs[$qMint]; }
    elseif ($nonQuoteOut && !$nonQuoteIn) { $side = 'sell'; $mint = array_key_first($nonQuoteOut); $amt = $nonQuoteOut[$mint]; $qMint = array_key_first($ins); $qAmt = $ins[$qMint]; }
    elseif ($nonQuoteIn && $nonQuoteOut) { $side = 'swap'; $mint = array_key_first($nonQuoteIn); $amt = $nonQuoteIn[$mint]; $qMint = array_key_first($nonQuoteOut); $qAmt = $nonQuoteOut[$qMint]; }
    else continue;
    $trades[] = [
      'chain' => 'solana', 'side' => $side, 'mint' => $mint, 'amount' => $amt,
      'quoteSymbol' => CL_QUOTES_SOL[$qMint][0] ?? null, 'quoteAmount' => $qAmt, 'quoteMint' => $qMint,
      'time' => (int)$t['timestamp'], 'tx' => $t['signature'], 'txUrl' => 'https://solscan.io/tx/' . $t['signature'],
      'source' => $t['source'] ?? null, 'wallet' => $wallet, 'signed' => (($t['feePayer'] ?? '') === $wallet),
    ];
  }
  // Only swaps signed (fee-paid) by the wallet itself count. Wallets that merely appear in other
  // people's swaps (tracker labels that are not the trader's own wallet) produce no trades.
  $unsigned = 0;
  $trades = array_values(array_filter($trades, function ($tr) use (&$unsigned) { if (!empty($tr['signed'])) return true; $unsigned++; return false; }));
  $seen = []; $dedup = [];
  foreach ($trades as $tr) { $k = $tr['tx'] . '|' . $tr['side'] . '|' . $tr['mint']; if (isset($seen[$k])) continue; $seen[$k] = true; $dedup[] = $tr; }
  $trades = $dedup;
  $lastTx = end($txs);
  $next = $lastTx && !empty($lastTx['signature']) ? $lastTx['signature'] : null;
  $oldest = $lastTx && isset($lastTx['timestamp']) ? (int)$lastTx['timestamp'] : null;
  $meta = cl_sol_tokens(array_column($trades, 'mint'), !empty($GLOBALS['cl_fast']) || $historyPage !== null);
  foreach ($trades as &$tr) { $m = $meta[$tr['mint']] ?? null; $tr['symbol'] = $m['symbol'] ?? (substr($tr['mint'], 0, 4) . '..'); $tr['icon'] = $m['icon'] ?? null; $tr['tokenName'] = $m['name'] ?? null; }
  unset($tr);
  $res = ['trades' => array_slice($trades, 0, 100), 'checked' => $checked, 'unsigned' => $unsigned + $notPayer, 'next' => $next, 'oldest' => $oldest];
  if ($historyPage !== null) return $res;
  cl_cache_set($ck, $res);
  return $res;
}

// ---------- EVM feed (Base via Alchemy, BNB via Alchemy if enabled, else public RPC logs) ----------
const CL_EVM = [
  'base' => ['alchemy' => 'base-mainnet', 'native' => 'ETH', 'quotes' => [
      '0x4200000000000000000000000000000000000006' => 'WETH',
      '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' => 'USDC',
      '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2' => 'USDT',
      '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca' => 'USDbC'],
    'explorer' => 'https://basescan.org/tx/'],
  'bnb' => ['alchemy' => 'bnb-mainnet', 'native' => 'BNB', 'quotes' => [
      '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' => 'WBNB',
      '0x55d398326f99059ff775485246999027b3197955' => 'USDT',
      '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d' => 'USDC',
      '0xe9e7cea3dedca5984780bafc599bd69add087d56' => 'BUSD'],
    'explorer' => 'https://bscscan.com/tx/', 'rpc' => 'https://bsc-dataseed.bnbchain.org'],
];
function cl_evm_transfers_alchemy(string $chain, string $wallet): ?array {
  $keys = cl_keys()['alchemy_keys']; if (!$keys) return null;
  if (cl_cache_get('alchoff:' . $chain, 3600) !== null) return null; // network not enabled on our apps
  $try = $chain === 'bnb' ? array_slice($keys, 0, 1) : $keys;
  foreach ($try as $key) {
    $r = cl_evm_transfers_alchemy_key($chain, $wallet, $key);
    if ($r !== null) return $r;
  }
  if ($chain === 'bnb') cl_cache_set('alchoff:' . $chain, ['off' => true]);
  return null;
}
function cl_evm_transfers_alchemy_key(string $chain, string $wallet, string $key): ?array {
  $url = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $key;
  $all = [];
  foreach (['fromAddress', 'toAddress'] as $dir) {
    $res = cl_rpc($url, 'alchemy_getAssetTransfers', [[$dir => $wallet, 'category' => ['external', 'erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true]]);
    if ($res === null) return null;
    foreach ($res['transfers'] ?? [] as $tr) $all[] = $tr;
  }
  return $all;
}
function cl_evm_trades_from_transfers(string $chain, string $wallet, array $transfers): array {
  $w = strtolower($wallet); $byTx = [];
  foreach ($transfers as $tr) {
    $h = $tr['hash'];
    $token = strtolower($tr['rawContract']['address'] ?? '');
    $cat = $tr['category'];
    $sym = $tr['asset'] ?? '?';
    $val = (float)($tr['value'] ?? 0);
    $isQuote = ($cat === 'external') || isset(CL_EVM[$chain]['quotes'][$token]);
    if ($cat === 'external') { $sym = CL_EVM[$chain]['native']; $token = 'native'; }
    elseif (isset(CL_EVM[$chain]['quotes'][$token])) $sym = CL_EVM[$chain]['quotes'][$token];
    $dir = strtolower($tr['from'] ?? '') === $w ? 'out' : 'in';
    $ts = isset($tr['metadata']['blockTimestamp']) ? strtotime($tr['metadata']['blockTimestamp']) : 0;
    $byTx[$h]['time'] = $ts;
    $byTx[$h]['legs'][] = ['dir' => $dir, 'token' => $token, 'symbol' => $sym, 'amount' => $val, 'quote' => $isQuote];
  }
  return cl_evm_classify($chain, $wallet, $byTx);
}
function cl_evm_classify(string $chain, string $wallet, array $byTx): array {
  $trades = [];
  foreach ($byTx as $h => $tx) {
    $in = []; $out = [];
    foreach ($tx['legs'] as $l) { if ($l['amount'] <= 0) continue; if ($l['dir'] === 'in') $in[] = $l; else $out[] = $l; }
    if (!$in || !$out) continue;
    $nqIn = array_values(array_filter($in, fn($l) => !$l['quote']));
    $nqOut = array_values(array_filter($out, fn($l) => !$l['quote']));
    $qIn = array_values(array_filter($in, fn($l) => $l['quote']));
    $qOut = array_values(array_filter($out, fn($l) => $l['quote']));
    if ($nqIn && !$nqOut) { $side = 'buy'; $tok = $nqIn[0]; $q = $qOut[0] ?? null; }
    elseif ($nqOut && !$nqIn) { $side = 'sell'; $tok = $nqOut[0]; $q = $qIn[0] ?? null; }
    elseif ($nqIn && $nqOut) { $side = 'swap'; $tok = $nqIn[0]; $q = $nqOut[0]; }
    else continue;
    $trades[] = ['chain' => $chain, 'side' => $side, 'mint' => $tok['token'], 'symbol' => $tok['symbol'], 'amount' => $tok['amount'],
      'quoteSymbol' => $q['symbol'] ?? null, 'quoteAmount' => $q['amount'] ?? null, 'time' => $tx['time'], 'tx' => $h,
      'txUrl' => CL_EVM[$chain]['explorer'] . $h, 'wallet' => strtolower($wallet), 'icon' => null];
  }
  usort($trades, fn($a, $b) => $b['time'] <=> $a['time']);
  return $trades;
}
function cl_bnb_logs(string $wallet): ?array {
  // Public BNB RPC fallback: ERC-20 Transfer logs to/from the wallet over a recent block window.
  $rpc = CL_EVM['bnb']['rpc'];
  $head = cl_rpc($rpc, 'eth_blockNumber', []); if (!$head) return null;
  $headN = hexdec($head);
  $topic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  $pad = '0x' . str_pad(substr(strtolower($wallet), 2), 64, '0', STR_PAD_LEFT);
  $span = 120000; $step = 20000; $logs = [];
  $reqs = [];
  for ($end = $headN; $end > $headN - $span; $end -= $step) {
    $start = max(0, $end - $step + 1);
    $reqs[] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_getLogs', 'params' => [['fromBlock' => '0x' . dechex($start), 'toBlock' => '0x' . dechex($end), 'topics' => [$topic, $pad]]]]];
    $reqs[] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_getLogs', 'params' => [['fromBlock' => '0x' . dechex($start), 'toBlock' => '0x' . dechex($end), 'topics' => [$topic, null, $pad]]]]];
  }
  $blocks = [];
  foreach (cl_http_multi($reqs, 15) as $body) {
    $j = $body ? json_decode($body, true) : null;
    foreach (($j['result'] ?? []) as $lg) { $logs[] = $lg; $blocks[$lg['blockNumber']] = true; }
  }
  $breqs = [];
  foreach (array_keys($blocks) as $b) $breqs[$b] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_getBlockByNumber', 'params' => [$b, false]]];
  $bts = [];
  foreach (cl_http_multi($breqs, 15) as $b => $body) { $j = $body ? json_decode($body, true) : null; if (isset($j['result']['timestamp'])) $bts[$b] = hexdec($j['result']['timestamp']); }
  $meta = [];
  $w = strtolower($wallet); $byTx = [];
  foreach ($logs as $lg) {
    $token = strtolower($lg['address']);
    if (!isset($meta[$token])) {
      $dec = cl_rpc($rpc, 'eth_call', [['to' => $token, 'data' => '0x313ce567'], 'latest']);
      $symHex = cl_rpc($rpc, 'eth_call', [['to' => $token, 'data' => '0x95d89b41'], 'latest']);
      $sym = '';
      if ($symHex && strlen($symHex) > 130) { $len = hexdec(substr($symHex, 66, 64)); $sym = hex2bin(substr($symHex, 130, $len * 2)) ?: ''; }
      elseif ($symHex) $sym = rtrim(hex2bin(substr($symHex, 2)) ?: '', "\0");
      $meta[$token] = ['dec' => $dec ? hexdec($dec) : 18, 'sym' => trim($sym) ?: substr($token, 0, 6)];
    }
    $raw = $lg['data'];
    $amt = hexdec(substr($raw, 2, 32)) * pow(16, 0); // placeholder replaced below
    $amt = cl_hex_to_float($raw) / pow(10, $meta[$token]['dec']);
    $from = '0x' . substr($lg['topics'][1], 26); $to = '0x' . substr($lg['topics'][2], 26);
    $dir = strtolower($from) === $w ? 'out' : 'in';
    $isQuote = isset(CL_EVM['bnb']['quotes'][$token]);
    $h = $lg['transactionHash'];
    $byTx[$h]['time'] = $bts[$lg['blockNumber']] ?? 0;
    $byTx[$h]['legs'][] = ['dir' => $dir, 'token' => $token, 'symbol' => $isQuote ? CL_EVM['bnb']['quotes'][$token] : $meta[$token]['sym'], 'amount' => $amt, 'quote' => $isQuote];
  }
  return cl_evm_classify('bnb', $wallet, $byTx);
}
function cl_hex_to_float(string $hex): float {
  $hex = ltrim(substr($hex, 2), '0'); if ($hex === '') return 0;
  $v = 0.0; foreach (str_split($hex) as $c) $v = $v * 16 + hexdec($c); return $v;
}
function cl_is_gmgn(array $s): bool {
  return ($s['platform'] ?? '') === 'spark' && strpos($s['walletEvidence'] ?? '', 'gmgn.ai/profile/') !== false;
}

const CL_BNB_ARCHIVE = 'https://bsc-mainnet.public.blastapi.io';

function cl_bnb_archive_batch(array $calls, float $deadline): array {
  if (!$calls) return [];
  $calls = array_values($calls);
  $heavy = in_array($calls[0][0] ?? '', ['eth_getBlockByNumber','eth_getTransactionReceipt'], true);
  $chunks = array_chunk($calls, $heavy ? 4 : 30, true);
  $reqs = [];
  foreach ($chunks as $ci => $chunk) {
    $batch = [];
    foreach ($chunk as $i => $c) $batch[] = ['jsonrpc'=>'2.0','id'=>$i,'method'=>$c[0],'params'=>$c[1]];
    $reqs[$ci] = ['url'=>CL_BNB_ARCHIVE,'post'=>$batch];
  }
  $out = array_fill(0,count($calls),null);
  foreach (array_chunk($reqs, 12, true) as $part) {
    for ($attempt=0; $attempt<2 && $part; $attempt++) {
      if (microtime(true)>$deadline) throw new RuntimeException('BNB lookup timed out');
      $bodies = cl_http_multi($part,8);
      $retry = [];
      foreach ($part as $ci=>$req) {
        $j = isset($bodies[$ci]) ? json_decode((string)$bodies[$ci],true) : null;
        $valid = is_array($j) && count($j)===count($req['post']);
        if ($valid) foreach ($j as $r) if (!is_array($r) || !array_key_exists('id',$r) || isset($r['error'])) { $valid=false; break; }
        if (!$valid) { $retry[$ci]=$req; continue; }
        foreach ($j as $r) $out[(int)$r['id']] = $r['result'] ?? null;
      }
      $part=$retry;
      if ($part) usleep(300000);
    }
    if ($part) throw new RuntimeException('BNB RPC unavailable');
  }
  return $out;
}

function cl_bnb_string($hex, string $fallback): string {
  if (!is_string($hex) || strlen($hex)<4) return $fallback;
  $bin=@hex2bin(substr($hex,2,strlen($hex)-2 - ((strlen($hex)-2)%2)));
  if ($bin===false) return $fallback;
  if (strlen($bin)>=64) {
    $off=(int)hexdec(bin2hex(substr($bin,24,8)));
    if ($off>=0 && $off+32<=strlen($bin)) {
      $len=(int)hexdec(bin2hex(substr($bin,$off+28,4)));
      if ($len>0 && $len<=128 && $off+32+$len<=strlen($bin)) {
        $v=trim(substr($bin,$off+32,$len),"\0 \t\n\r");
        if ($v!=='' && preg_match('//u',$v)) return $v;
      }
    }
  }
  $v=trim(substr($bin,0,32),"\0 \t\n\r");
  return $v!=='' && preg_match('//u',$v) ? $v : $fallback;
}

// Locate signed transactions by historical nonce when indexed BNB history is unavailable.
function cl_bnb_prefetch(array $wallets): void {
  $wallets=array_values(array_unique(array_map('strtolower',$wallets)));
  $need=[];
  foreach ($wallets as $w) {
    $c=cl_cache_get('bnb-archive1:'.$w,120);
    if ($c===null && empty($GLOBALS['cl_bnb_failed'][$w]) && cl_cache_get('bnb-fail:'.$w,30)===null) $need[]=$w;
  }
  if (!$need) return;
  if (cl_cache_get('bnb-archive-off',20)!==null) return;
  $deadline=microtime(true)+25;
  $locks=[]; $active=[]; $prev=[];
  foreach ($need as $w) {
    $lf=@fopen(cl_cache_dir().'/bnb-'.sha1($w).'.lock','c');
    if ($lf && !flock($lf,LOCK_EX|LOCK_NB)) { fclose($lf); continue; }
    $locks[]=$lf;
    $active[]=$w;
    $prev[$w]=cl_cache_get('bnb-archive1:'.$w,30*86400) ?? ['trades'=>[],'provider'=>'bnb-archive'];
  }
  if (!$active) return;
  try {
    $head=(int)hexdec(cl_bnb_archive_batch([['eth_blockNumber',[]]],$deadline)[0])-3;
    $calls=[];
    foreach ($active as $w) $calls[]=['eth_getTransactionCount',[$w,'0x'.dechex($head)]];
    $vals=cl_bnb_archive_batch($calls,$deadline);
    $current=[]; $hist=[]; $changed=[];
    foreach ($active as $i=>$w) {
      if ($vals[$i]===null) throw new RuntimeException('BNB nonce unavailable');
      $current[$w]=(int)hexdec($vals[$i]);
      $hist[$w]=[$head=>$current[$w]];
      if (isset($prev[$w]['nonce']) && $prev[$w]['nonce']===$current[$w]) {
        cl_cache_set('bnb-archive1:'.$w,$prev[$w]);
        cl_cache_set('evm:bnb:'.$w,$prev[$w]);
      } else $changed[]=$w;
    }
    if (!$changed) return;

    $spans=[1000,2000,4000,8000,16000,32000,64000,128000,256000,512000,1024000,2048000,4096000,5760000];
    $calls=[]; $keys=[];
    foreach ($changed as $w) {
      $min=$prev[$w]['head'] ?? 0;
      if ($min>0 && $min<$head && isset($prev[$w]['nonce'])) {
        // Previous head is archived, so its nonce remains valid.
        $hist[$w][$min]=(int)$prev[$w]['nonce'];
      }
      foreach ($spans as $span) {
        $b=$head-$span;
        if ($b<=0 || $b<=$min) continue;
        $calls[]=['eth_getTransactionCount',[$w,'0x'.dechex($b)]];
        $keys[]=[$w,$b];
      }
    }
    $vals=cl_bnb_archive_batch($calls,$deadline);
    foreach ($keys as $i=>[$w,$b]) if ($vals[$i]!==null) $hist[$w][$b]=(int)hexdec($vals[$i]);

    $search=[];
    foreach ($changed as $w) {
      ksort($hist[$w]);
      $top=$current[$w];
      $previous=$prev[$w]['nonce'] ?? 0;
      $limit=max((int)$previous,$top-16,0);
      $pts=$hist[$w];
      for ($target=$top;$target>$limit;$target--) {
        $lo=null; $hi=null;
        foreach ($pts as $b=>$n) {
          if ($n<$target) $lo=$b;
          else { $hi=$b; break; }
        }
        if ($lo!==null && $hi!==null) $search[]=['w'=>$w,'target'=>$target,'lo'=>(int)$lo,'hi'=>(int)$hi];
      }
    }

    for ($iter=0;$iter<20;$iter++) {
      $calls=[]; $keys=[]; $seen=[];
      foreach ($search as $s) {
        $range=$s['hi']-$s['lo'];
        if ($range<=1) continue;
        $parts=min(4,$range);
        for ($j=1;$j<$parts;$j++) {
          $b=$s['lo']+(int)floor($range*$j/$parts);
          $key=$s['w'].':'.$b;
          if ($b<=$s['lo'] || $b>=$s['hi'] || isset($seen[$key]) || isset($hist[$s['w']][$b])) continue;
          $seen[$key]=true;
          $calls[]=['eth_getTransactionCount',[$s['w'],'0x'.dechex($b)]];
          $keys[]=[$s['w'],$b];
        }
      }
      if (!$calls) break;
      $vals=cl_bnb_archive_batch($calls,$deadline);
      foreach ($keys as $i=>[$w,$b]) {
        if ($vals[$i]===null) throw new RuntimeException('BNB historical nonce unavailable');
        $hist[$w][$b]=(int)hexdec($vals[$i]);
      }
      $sorted=[];
      foreach ($changed as $w) { $sorted[$w]=$hist[$w]; ksort($sorted[$w]); }
      foreach ($search as &$s) {
        if ($s['hi']-$s['lo']<=1) continue;
        foreach ($sorted[$s['w']] as $b=>$n) {
          if ($b<=$s['lo']) continue;
          if ($b>=$s['hi']) break;
          if ($n<$s['target']) $s['lo']=(int)$b;
          else { $s['hi']=(int)$b; break; }
        }
      }
      unset($s);
    }
    foreach ($search as $s) if ($s['hi']-$s['lo']>1) throw new RuntimeException('BNB search incomplete');

    $blocks=array_values(array_unique(array_column($search,'hi')));
    $calls=[];
    foreach ($blocks as $b) $calls[]=['eth_getBlockByNumber',['0x'.dechex($b),true]];
    $vals=cl_bnb_archive_batch($calls,$deadline);
    $bm=array_combine($blocks,$vals) ?: [];
    $found=[];
    foreach ($search as $s) {
      $b=$bm[$s['hi']] ?? null;
      if (!$b) throw new RuntimeException('BNB block unavailable');
      foreach ($b['transactions'] as $tx) {
        if (strtolower($tx['from'] ?? '')===$s['w'] && (int)hexdec($tx['nonce'])===$s['target']-1) {
          $found[]=['w'=>$s['w'],'tx'=>$tx,'time'=>(int)hexdec($b['timestamp'])];
          break;
        }
      }
    }
    $calls=[];
    foreach ($found as $f) $calls[]=['eth_getTransactionReceipt',[$f['tx']['hash']]];
    $receipts=cl_bnb_archive_batch($calls,$deadline);
    $transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
    $gmgn='0x8619026a40';
    $tokens=[]; $parsed=[];
    foreach ($found as $i=>$f) {
      $rc=$receipts[$i] ?? null;
      if (!$rc) throw new RuntimeException('BNB receipt unavailable');
      if (($rc['status'] ?? '')!=='0x1') continue;
      $legs=[]; $router=null;
      foreach ($rc['logs'] ?? [] as $l) {
        $tp=$l['topics'] ?? [];
        if (count($tp)===3 && ($tp[0] ?? '')===$transfer && strlen($l['data'] ?? '')===66) {
          $from='0x'.strtolower(substr($tp[1],-40)); $to='0x'.strtolower(substr($tp[2],-40));
          if ($from!==$f['w'] && $to!==$f['w']) continue;
          $token=strtolower($l['address']);
          $dir=$to===$f['w']?'in':'out';
          $legs[]=['dir'=>$dir,'token'=>$token,'raw'=>$l['data']];
          $tokens[$token]=true;
        } elseif (count($tp)===4 && str_starts_with($tp[0] ?? '', $gmgn) && strtolower($l['address'])==='0x1de460f363af910f51726def188f9004276bf4bc'
          && '0x'.strtolower(substr($tp[1],-40))===$f['w']) {
          $router=$l;
        }
      }
      $f['legs']=$legs; $f['router']=$router;
      $parsed[]=$f;
    }

    $meta=[]; $calls=[]; $keys=[];
    foreach (array_keys($tokens) as $token) {
      $token=(string)$token;
      $c=cl_cache_get('bnb-token1:'.$token,30*86400);
      if ($c!==null) { $meta[$token]=$c; continue; }
      $calls[]=['eth_call',[['to'=>$token,'data'=>'0x313ce567'],'latest']]; $keys[]=[$token,'dec'];
      $calls[]=['eth_call',[['to'=>$token,'data'=>'0x95d89b41'],'latest']]; $keys[]=[$token,'sym'];
    }
    // Metadata calls may revert for unusual tokens; use public fallback below if needed.
    try {
      $vals=$calls ? cl_bnb_archive_batch($calls,microtime(true)+8) : [];
    } catch (Throwable $e) { $vals=[]; }
    foreach ($keys as $i=>[$token,$field]) {
      if ($field==='dec') {
        $v=$vals[$i] ?? null;
        $meta[$token]['dec']=is_string($v) && preg_match('/^0x[0-9a-fA-F]{1,64}$/',$v) ? (int)cl_hex_to_float($v) : 18;
      } else {
        $meta[$token]['sym']=cl_bnb_string($vals[$i] ?? null,substr($token,0,6));
        if (!empty($vals[$i])) cl_cache_set('bnb-token1:'.$token,$meta[$token]);
      }
    }

    $byWallet=[]; foreach ($changed as $w) $byWallet[$w]=[];
    foreach ($parsed as $f) {
      $w=$f['w']; $legs=[];
      foreach ($f['legs'] as $l) {
        $token=$l['token']; $dec=$meta[$token]['dec'] ?? 18;
        $isQuote=isset(CL_EVM['bnb']['quotes'][$token]);
        $legs[]=['dir'=>$l['dir'],'token'=>$token,'symbol'=>$isQuote?CL_EVM['bnb']['quotes'][$token]:($meta[$token]['sym'] ?? substr($token,0,6)),
          'amount'=>cl_hex_to_float($l['raw'])/pow(10,$dec),'quote'=>$isQuote];
      }
      $value=cl_hex_to_float($f['tx']['value'] ?? '0x0');
      if ($value>0) $legs[]=['dir'=>'out','token'=>'native','symbol'=>'BNB','amount'=>$value/1e18,'quote'=>true];
      elseif ($f['router']) {
        $r=$f['router'];
        $data=substr($r['data'] ?? '',2);
        $hasQuote=false;
        foreach ($legs as $l) if ($l['quote']) $hasQuote=true;
        // GMGN swap event: sender, recipient, and quote; zero quote denotes native BNB.
        if (!$hasQuote && strlen($data)>=128) {
          $quote='0x'.strtolower(substr($r['topics'][3],-40));
          if ($quote==='0x0000000000000000000000000000000000000000') {
            $outs=array_filter($legs,fn($l)=>$l['dir']==='out');
            $ins=array_filter($legs,fn($l)=>$l['dir']==='in');
            if ($outs && !$ins) {
              $amount=cl_hex_to_float('0x'.substr($data,64,64))/1e18;
              if ($amount>0) $legs[]=['dir'=>'in','token'=>'native','symbol'=>'BNB','amount'=>$amount,'quote'=>true];
            }
          }
        }
      }
      if ($legs) {
        // Combine fees and principal transfers of the same token.
        $net=[];
        foreach ($legs as $l) {
          $token=$l['token'];
          if (!isset($net[$token])) { $net[$token]=$l; $net[$token]['amount']=0.0; }
          $net[$token]['amount'] += $l['dir']==='in' ? $l['amount'] : -$l['amount'];
        }
        $combined=[];
        foreach ($net as $l) {
          if (abs($l['amount']) < 1e-18) continue;
          $l['dir']=$l['amount']>0?'in':'out';
          $l['amount']=abs($l['amount']);
          $combined[]=$l;
        }
        $tx=$f['tx']['hash'];
        $byWallet[$w][$tx]=['time'=>$f['time'],'legs'=>$combined];
      }
    }
    foreach ($changed as $w) {
      $trades=cl_merge_trades(cl_evm_classify('bnb',$w,$byWallet[$w]),$prev[$w]['trades'] ?? []);
      $trades=array_values(array_filter($trades,fn($t)=>$t['time']>=time()-35*86400));
      usort($trades,fn($a,$b)=>$b['time']<=>$a['time']);
      $res=['trades'=>array_slice($trades,0,500),'provider'=>'bnb-archive','nonce'=>$current[$w],'head'=>$head];
      cl_cache_set('bnb-archive1:'.$w,$res);
      cl_cache_set('evm:bnb:'.$w,$res);
    }
  } catch (Throwable $e) {
    foreach ($active as $w) $GLOBALS['cl_bnb_failed'][$w]=true;
    foreach ($active as $w) cl_cache_set('bnb-fail:'.$w,['at'=>time()]);
    error_log('CopyLive BNB: '.$e->getMessage());
  } finally {
    foreach ($locks as $lf) if ($lf) { flock($lf,LOCK_UN); fclose($lf); }
  }
}

function cl_evm_trades(string $chain, string $wallet): array {
  if ($chain === 'bnb' && !empty($GLOBALS['cl_bnb_wallets'][strtolower($wallet)])) {
    $w = strtolower($wallet);
    cl_bnb_prefetch([$w]);
    $cached = cl_cache_get('bnb-archive1:' . $w, 30 * 86400);
    if ($cached !== null) return $cached;
    return ['trades' => [], 'provider' => 'skipped', 'error' => 'feed_unavailable'];
  }
  $ck = 'evm:' . $chain . ':' . strtolower($wallet);
  $c = cl_cache_get($ck, $chain === 'bnb' ? 900 : 120); if ($c !== null && (empty($c['error']) || ($c['provider'] ?? '') !== 'skipped')) {
    if (empty($c['error'])) return $c;
  }
  $trs = cl_evm_transfers_alchemy($chain, $wallet);
  if ($trs !== null) $res = ['trades' => array_slice(cl_evm_trades_from_transfers($chain, $wallet, $trs), 0, 500), 'provider' => 'alchemy'];
  elseif ($chain === 'bnb' && !empty($GLOBALS['cl_fast'])) { $res = ['trades' => [], 'provider' => 'skipped', 'error' => 'feed_unavailable']; }
  elseif ($chain === 'bnb') { $t = cl_bnb_logs($wallet); $res = ['trades' => array_slice($t ?? [], 0, 30), 'provider' => 'bnb-rpc']; if ($t === null) $res['error'] = 'feed_unavailable'; }
  else $res = ['trades' => [], 'error' => 'feed_unavailable'];
  cl_cache_set($ck, $res);
  return $res;
}


// ---------- aggregate: 24h PnL per streamer + trending tokens (cached) ----------
function cl_prices(): array {
  $c = cl_cache_get('prices', 300); if ($c !== null) return $c;
  $out = ['SOL' => null, 'ETH' => null, 'BNB' => null];
  $r = cl_http('https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,binancecoin&vs_currencies=usd', null, [], 10);
  $j = $r ? json_decode($r, true) : null;
  if (is_array($j)) { $out['SOL'] = $j['solana']['usd'] ?? null; $out['ETH'] = $j['ethereum']['usd'] ?? null; $out['BNB'] = $j['binancecoin']['usd'] ?? null; }
  if ($out['SOL'] === null) {
    $r = cl_http('https://lite-api.jup.ag/price/v3?ids=' . CL_SOL . ',0x4200000000000000000000000000000000000006', null, [], 10);
    $j = $r ? json_decode($r, true) : null;
    if (is_array($j)) { $out['SOL'] = $j[CL_SOL]['usdPrice'] ?? null; $out['ETH'] = $j['0x4200000000000000000000000000000000000006']['usdPrice'] ?? null; }
  }
  if ($out['SOL'] !== null) cl_cache_set('prices', $out);
  return $out;
}
function cl_quote_usd(?string $sym, array $px): ?float {
  if ($sym === null) return null;
  $s = strtoupper($sym);
  if (in_array($s, ['USDC', 'USDT', 'USDBC', 'BUSD', 'USD1'])) return 1.0;
  if ($s === 'SOL' || $s === 'WSOL') return $px['SOL'] !== null ? (float)$px['SOL'] : null;
  if ($s === 'ETH' || $s === 'WETH') return $px['ETH'] !== null ? (float)$px['ETH'] : null;
  if ($s === 'BNB' || $s === 'WBNB') return $px['BNB'] !== null ? (float)$px['BNB'] : null;
  return null;
}
// Realized PnL (average cost) over swaps in the window. Returns null when it cannot be computed reliably.
function cl_realized(array $trades, int $since, array $px): array {
  usort($trades, fn($a, $b) => $a['time'] <=> $b['time']);
  $pos = []; $pnl = 0.0; $unknown = false; $n24 = 0; $last = null; $counts = [];
  foreach ($trades as $t) {
    $k = $t['chain'] . ':' . strtolower($t['mint']);
    $inWin = $t['time'] >= $since;
    if ($inWin) { $n24++; $last = max($last ?? 0, $t['time']); $counts[$k] = ($counts[$k] ?? 0) + 1; }
    $q = cl_quote_usd($t['quoteSymbol'] ?? null, $px);
    $amt = (float)$t['amount']; $qa = isset($t['quoteAmount']) ? (float)$t['quoteAmount'] : null;
    if ($t['side'] === 'buy') {
      if ($q === null || $qa === null) { $pos[$k] = ['qty' => ($pos[$k]['qty'] ?? 0) + $amt, 'cost' => null]; continue; }
      $p = $pos[$k] ?? ['qty' => 0, 'cost' => 0.0];
      if ($p['cost'] === null) { $p['qty'] += $amt; } else { $p['qty'] += $amt; $p['cost'] += $qa * $q; }
      $pos[$k] = $p;
    } elseif ($t['side'] === 'sell') {
      $p = $pos[$k] ?? null;
      if ($p && $p['qty'] > 0 && $p['cost'] !== null && $q !== null && $qa !== null) {
        $sold = min($amt, $p['qty']);
        $avg = $p['cost'] / $p['qty'];
        if ($inWin) {
          if ($amt > $p['qty'] * 1.02) $unknown = true; // sold more than was bought in the fetched history
          $pnl += ($qa * $q) * ($sold / $amt) - $avg * $sold;
        }
        $p['qty'] -= $sold; $p['cost'] -= $avg * $sold;
        if ($p['qty'] <= 1e-12) $p = ['qty' => 0, 'cost' => 0.0];
        $pos[$k] = $p;
      } else {
        if ($inWin) $unknown = true;
        $pos[$k] = ['qty' => 0, 'cost' => 0.0];
      }
    } else {
      // token-to-token swap: treat outgoing token as sold at unknown proceeds
      if ($inWin) $unknown = true;
    }
  }
  return ['pnl' => $unknown ? null : round($pnl, 2), 'trades24h' => $n24, 'last' => $last, 'counts' => $counts, 'unknown' => $unknown];
}
function cl_bnb_prepare(array $s): void {
  if (!cl_is_gmgn($s)) return;
  foreach ($s['wallets']['evm'] as $w) $GLOBALS['cl_bnb_wallets'][strtolower($w)] = true;
  foreach (array_chunk($s['wallets']['evm'], 3) as $chunk) cl_bnb_prefetch($chunk);
}

function cl_streamer_trades_all(array $s): array {
  cl_bnb_prepare($s);
  $all = []; $has = false; $unsigned = 0; $ok = 0; $bad = 0;
  $add = function ($r) use (&$all, &$ok, &$bad) { $all = array_merge($all, $r['trades']); if (!empty($r['error'])) $bad++; else $ok++; };
  foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) { $has = true; $r = cl_sol_trades($w); $add($r); $unsigned += (int)($r['unsigned'] ?? 0); }
  foreach ($s['wallets']['evm'] as $wi => $w) foreach (['base', 'bnb'] as $c) {
    if ($wi >= 2 && !($c === 'bnb' && cl_is_gmgn($s))) continue;
    $has = true;
    if ($c === 'bnb' && !cl_is_gmgn($s) && cl_cache_get('alchoff:bnb', 3600) !== null) {
      $r = cl_cache_get('evm:bnb:' . strtolower($w), 900);
      if ($r !== null && empty($r['error'])) $add($r);
      continue;
    }
    $r = cl_evm_trades($c, $w);
    if ($c === 'bnb' && ($r['provider'] ?? '') === 'skipped') continue;
    $add($r);
  }
  $seen = []; $ded = [];
  foreach ($all as $t) { $k = $t['chain'] . $t['tx'] . $t['mint'] . $t['side']; if (isset($seen[$k])) continue; $seen[$k] = true; $ded[] = $t; }
  return ['trades' => $ded, 'error' => $bad > 0 && $ok === 0, 'hasWallet' => $has, 'unsignedOnly' => !$ded && $unsigned > 0];
}
function cl_merge_trades(array $a, array $b): array {
  $seen = []; $out = [];
  foreach (array_merge($a, $b) as $t) {
    $k = $t['chain'] . '|' . $t['tx'] . '|' . $t['mint'] . '|' . $t['side'];
    if (isset($seen[$k])) continue;
    $seen[$k] = true; $out[] = $t;
  }
  return $out;
}
function cl_history_init(array &$hist, array $s): void {
  $since = time() - 30 * 86400;
  foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
    $c = cl_cache_get('sol3:' . $w, 86400);
    if (!$c || !empty($c['error'])) continue;
    if (!isset($hist['sol:' . $w])) {
      $next = $c['next'] ?? null;
      // Don't page through wallets whose transactions are signed by someone else.
      if (empty($c['trades']) && !empty($c['unsigned'])) $next = null;
      $hist['sol:' . $w] = ['chain' => 'solana', 'wallet' => $w, 'next' => $next, 'pages' => 0, 'trades' => [], 'fails' => 0,
        'done' => !$next || (!empty($c['oldest']) && $c['oldest'] < $since)];
    }
  }
}
function cl_history_pending(array $hist): int {
  $n = 0; foreach ($hist as $h) if (empty($h['done'])) $n++;
  return $n;
}
function cl_history_step(array &$hist, float $t0): void {
  $key = cl_keys()['helius'];
  if ($key === '') return;
  $since = time() - 30 * 86400;
  do {
    $reqs = [];
    foreach ($hist as $id => $h) {
      if (!empty($h['done']) || $h['chain'] !== 'solana') continue;
      $reqs[$h['wallet']] = ['url' => 'https://api.helius.xyz/v0/addresses/' . rawurlencode($h['wallet']) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP&before-signature=' . rawurlencode($h['next']), 'keep404' => true];
      if (count($reqs) >= 24) break;
    }
    if (!$reqs) break;
    $bodies = cl_http_multi($reqs, 18);
    foreach ($bodies as $w => $body) {
      $id = 'sol:' . $w; $h = $hist[$id];
      if ($body === null) {
        $h['fails']++;
        if ($h['fails'] >= 2) $h['done'] = true;
      } else {
        $r = cl_sol_trades((string)$w, ['body' => $body]);
        $h['trades'] = cl_merge_trades($h['trades'], $r['trades']);
        $h['pages']++;
        $next = $r['next'] ?? null;
        if (!$next || $next === $h['next'] || $h['pages'] >= 4 || (!empty($r['oldest']) && $r['oldest'] < $since)) $h['done'] = true;
        $h['next'] = $next;
      }
      $hist[$id] = $h;
    }
    cl_cache_set('history3', $hist);
  } while (microtime(true) - $t0 < 10);
}
function cl_tok(array $t): array {
  return ['chain' => $t['chain'], 'mint' => $t['mint'], 'symbol' => $t['symbol'] ?? null, 'icon' => $t['icon'] ?? null];
}
function cl_trade_usd(array $t, array $px): ?float {
  $q = cl_quote_usd($t['quoteSymbol'] ?? null, $px);
  return $q !== null && isset($t['quoteAmount']) ? abs((float)$t['quoteAmount']) * $q : null;
}
function cl_window_stats(array $trades, int $since, array $px): array {
  usort($trades, fn($a, $b) => $a['time'] <=> $b['time']);
  $pos = []; $pnl = 0.0; $volume = 0.0; $n = 0; $wins = 0; $closed = 0; $unpriced = 0; $unknown = 0; $best = null; $top = [];
  foreach ($trades as $t) {
    $k = $t['chain'] . ':' . strtolower($t['mint']);
    $in = $t['time'] >= $since;
    $usd = cl_trade_usd($t, $px);
    $amt = (float)$t['amount'];
    if ($in) {
      $n++;
      if ($usd !== null) $volume += $usd; else $unpriced++;
      if (!isset($top[$k])) { $top[$k] = cl_tok($t); $top[$k]['trades'] = 0; $top[$k]['volume'] = 0.0; }
      $top[$k]['trades']++; $top[$k]['volume'] += $usd ?? 0;
    }
    if ($amt <= 0) continue;
    if ($t['side'] === 'buy') {
      $p = $pos[$k] ?? ['qty' => 0.0, 'cost' => 0.0];
      $p['qty'] += $amt;
      $p['cost'] = ($usd === null || $p['cost'] === null) ? null : $p['cost'] + $usd;
      $pos[$k] = $p;
    } elseif ($t['side'] === 'sell') {
      $p = $pos[$k] ?? null;
      if ($p && $p['qty'] > 0 && $p['cost'] !== null && $usd !== null) {
        $sold = min($amt, $p['qty']);
        $cost = ($p['cost'] / $p['qty']) * $sold;
        if ($in) {
          $gain = $usd * ($sold / $amt) - $cost;
          $pnl += $gain; $closed++;
          if ($gain > 0) $wins++;
          if ($best === null || $gain > $best['pnl']) {
            $best = cl_tok($t); $best['pnl'] = round($gain, 2);
            $best['pct'] = $cost > 0 ? round($gain / $cost * 100, 1) : null;
          }
          if ($amt > $p['qty'] * 1.02) $unknown++;
        }
        $p['qty'] -= $sold; $p['cost'] -= $cost;
        if ($p['qty'] <= 1e-12) $p = ['qty' => 0.0, 'cost' => 0.0];
        $pos[$k] = $p;
      } else {
        if ($in) $unknown++;
        $pos[$k] = ['qty' => 0.0, 'cost' => 0.0];
      }
    } elseif ($in) $unknown++;
  }
  usort($top, fn($a, $b) => ($b['trades'] <=> $a['trades']) ?: ($b['volume'] <=> $a['volume']));
  foreach ($top as &$x) $x['volume'] = round($x['volume'], 2);
  unset($x);
  return [
    'pnl' => $closed ? round($pnl, 2) : null,
    'volume' => $n && $unpriced === $n ? null : round($volume, 2),
    'trades' => $n,
    'winRate' => $closed ? round($wins / $closed * 100, 1) : null,
    'wins' => $wins, 'closed' => $closed,
    'best' => $best, 'partial' => $unknown > 0,
    'top' => array_slice(array_values($top), 0, 4),
  ];
}
function cl_market_data(array $o): array {
  $sets = ['trending'];
  $all = [];
  $collect = function ($list) use (&$all) {
    foreach ($list as $t) if (in_array($t['chain'], ['solana','base','bnb'], true)) $all[$t['chain'] . '|' . $t['mint']] = [$t['chain'], $t['mint']];
  };
  $collect($o['trending'] ?? []);
  foreach ($o['trendingWindows'] ?? [] as $l) $collect($l);
  $market = []; $need = [];
  foreach ($all as $k => [$c, $m]) {
    $v = cl_cache_get('market:' . $k, 60);
    if ($v !== null) $market[$k] = $v;
    else $need[$c][] = $m;
  }
  $reqs = []; $groups = [];
  foreach ($need as $c => $mints) foreach (array_chunk($mints, 30) as $chunk) {
    $i = count($reqs); $groups[$i] = [$c, $chunk];
    $dex = $c === 'bnb' ? 'bsc' : $c;
    $reqs[$i] = ['url' => 'https://api.dexscreener.com/tokens/v1/' . $dex . '/' . implode(',', array_map('rawurlencode', $chunk))];
  }
  if ($reqs) foreach (cl_http_multi($reqs, 6) as $i => $body) {
    [$c, $chunk] = $groups[$i];
    $pairs = $body ? json_decode($body, true) : null;
    $dex = $c === 'bnb' ? 'bsc' : $c;
    foreach ($chunk as $m) {
      $best = null; $same = fn($a) => $c === 'solana' ? $a === $m : strtolower((string)$a) === strtolower($m);
      if (is_array($pairs)) foreach ($pairs as $pair) {
        if (($pair['chainId'] ?? '') !== $dex || !$same($pair['baseToken']['address'] ?? '')) continue;
        if ($best === null || (float)($pair['liquidity']['usd'] ?? 0) > (float)($best['liquidity']['usd'] ?? 0)) $best = $pair;
      }
      $k = $c . '|' . $m;
      if ($best) {
        $v = [
          'price' => isset($best['priceUsd']) ? (float)$best['priceUsd'] : null,
          'change24h' => isset($best['priceChange']['h24']) ? (float)$best['priceChange']['h24'] : null,
          'marketCap' => isset($best['marketCap']) ? (float)$best['marketCap'] : (isset($best['fdv']) ? (float)$best['fdv'] : null),
          'fdv' => !isset($best['marketCap']) && isset($best['fdv']),
          'liquidity' => isset($best['liquidity']['usd']) ? (float)$best['liquidity']['usd'] : null,
          'url' => $best['url'] ?? null, 'image' => $best['info']['imageUrl'] ?? null,
        ];
        $market[$k] = $v; cl_cache_set('market:' . $k, $v);
      } elseif (($old = cl_cache_get('market:' . $k, 3600)) !== null) {
        $market[$k] = $old;
      } else {
        $v = ['price' => null, 'change24h' => null, 'marketCap' => null, 'liquidity' => null];
        $market[$k] = $v; cl_cache_set('market:' . $k, $v);
      }
    }
  }
  $apply = function ($list) use ($market) {
    foreach ($list as &$t) {
      $v = $market[$t['chain'] . '|' . $t['mint']] ?? null;
      if ($v) { $t['market'] = $v; if (empty($t['icon']) && !empty($v['image'])) $t['icon'] = $v['image']; }
    }
    unset($t);
    return $list;
  };
  if (isset($o['trending'])) $o['trending'] = $apply($o['trending']);
  foreach ($o['trendingWindows'] ?? [] as $w => $l) $o['trendingWindows'][$w] = $apply($l);
  return $o;
}

function cl_feed_activity(array $s, string $chain): array {
  if (cl_is_gmgn($s)) foreach ($s['wallets']['evm'] as $w) $GLOBALS['cl_bnb_wallets'][strtolower($w)] = true;
  @set_time_limit(90);
  if ($chain === 'bnb') cl_bnb_prepare($s);
  $t0 = microtime(true);
  $wallets = $chain === 'solana' ? $s['wallets']['solana'] : $s['wallets']['evm'];
  $sources = [];
  if ($s['wallets']['solana']) foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) $sources[] = ['solana', $w];
  foreach ($s['wallets']['evm'] as $wi => $w) foreach (['base','bnb'] as $c) {
    if ($wi < 2 || ($c === 'bnb' && cl_is_gmgn($s))) $sources[] = [$c, $w];
  }
  if (!$sources) return ['trades' => [], 'wallets' => [], 'reason' => 'no_wallet', 'chain' => $chain];
  $order = array_merge(
    array_values(array_filter($sources, fn($x) => $x[0] === $chain)),
    array_values(array_filter($sources, fn($x) => $x[0] !== $chain))
  );
  $hist = cl_cache_get('history3', 7 * 86400) ?? [];
  $data = cl_cache_get('overview2-data', 86400) ?? [];
  $saved = $data[$s['id']]['trades'] ?? [];
  $buys = fn($arr) => array_values(array_filter($arr, fn($t) => $t['side'] === 'buy'));
  $selected = []; $other = []; $fallbacks = []; $errors = 0; $calls = 0; $loaded = [];
  $gather = function ($src) use (&$loaded, &$errors, &$calls, $hist, $saved) {
    [$c,$w] = $src; $k = $c . ':' . $w;
    if (isset($loaded[$k])) return $loaded[$k];
    $calls++;
    $r = $c === 'solana' ? cl_sol_trades($w) : cl_evm_trades($c, $w);
    if (!empty($r['error'])) $errors++;
    $all = $r['trades'];
    if ($c === 'solana' && isset($hist['sol:' . $w])) $all = cl_merge_trades($all, $hist['sol:' . $w]['trades']);
    $mine = array_values(array_filter($saved, fn($t) => $t['chain'] === $c && strtolower($t['wallet'] ?? '') === strtolower($w)));
    $all = cl_merge_trades($all, $mine);
    return $loaded[$k] = $all;
  };
  foreach ($order as $src) if ($src[0] === $chain) $selected = cl_merge_trades($selected, $gather($src));
  $selectedBuys = $buys($selected);
  if (count($selectedBuys) < 3) {
    // Use cached history and then other chains before fetching older pages.
    foreach ($order as $src) {
      if ($src[0] === $chain) continue;
      if (count($buys($other)) >= 3 && count($selectedBuys) === 0) break;
      if ($src[0] === 'bnb' && cl_cache_get('alchoff:bnb', 3600) !== null && cl_cache_get('evm:bnb:' . strtolower($src[1]), 900) === null) continue;
      $other = cl_merge_trades($other, $gather($src));
    }
  }
  $combined = cl_merge_trades($selected, $other);
  if (count($buys($combined)) < 3) {
    $ck = 'feed-deep:' . sha1(json_encode([$s['id'], $s['wallets']]));
    $deep = cl_cache_get($ck, 600);
    if ($deep === null) {
      $deep = ['trades' => [], 'error' => false];
      foreach ($order as [$c,$w]) {
        if (count($buys(cl_merge_trades($combined, $deep['trades']))) >= 3 || microtime(true) - $t0 > 45) break;
        if ($c === 'solana') {
          $key = cl_keys()['helius']; if ($key === '') continue;
          $first = cl_cache_get('sol3:' . $w, 86400) ?? [];
          $next = $hist['sol:' . $w]['next'] ?? ($first['next'] ?? null);
          if (!$next) continue;
          $cursor = $next;
          // Continue from the oldest cached history page when available, otherwise start after the latest page.
          for ($page = 0; $page < 6 && $cursor && microtime(true) - $t0 < 45; $page++) {
            $pk = 'feed-page:sol:' . $w . ':' . $cursor;
            $pr = cl_cache_get($pk, 86400);
            if ($pr === null) {
              $url = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP&before-signature=' . rawurlencode($cursor);
              $body = cl_http($url, null, [], 15, true);
              if ($body === null) { $deep['error'] = true; break; }
              $pr = cl_sol_trades($w, ['body' => $body]);
              cl_cache_set($pk, $pr);
            }
            $deep['trades'] = cl_merge_trades($deep['trades'], $pr['trades']);
            if (count($buys(cl_merge_trades($combined, $deep['trades']))) >= 3) break;
            $n = $pr['next'] ?? null;
            if (!$n || $n === $cursor) break;
            $cursor = $n;
          }
        } else {
          $keys = cl_keys()['alchemy_keys']; if (!$keys) continue;
          if ($c === 'bnb' && cl_cache_get('alchoff:bnb', 3600) !== null) continue;
          $url = 'https://' . CL_EVM[$c]['alchemy'] . '.g.alchemy.com/v2/' . $keys[0];
          $pages = []; $transfers = [];
          foreach (['fromAddress','toAddress'] as $dir) $pages[$dir] = null;
          $active = ['fromAddress' => true, 'toAddress' => true];
          for ($page = 0; $page < 4 && ($active['fromAddress'] || $active['toAddress']) && microtime(true) - $t0 < 45; $page++) {
            foreach (['fromAddress','toAddress'] as $dir) {
              if (!$active[$dir]) continue;
              $params = [$dir => $w, 'category' => ['external','erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true];
              if ($pages[$dir]) $params['pageKey'] = $pages[$dir];
              $res = cl_rpc($url, 'alchemy_getAssetTransfers', [$params]);
              if ($res === null) { $deep['error'] = true; $active[$dir] = false; continue; }
              $transfers = array_merge($transfers, $res['transfers'] ?? []);
              $pages[$dir] = $res['pageKey'] ?? null;
              $active[$dir] = !empty($pages[$dir]);
            }
            $deep['trades'] = cl_merge_trades($deep['trades'], cl_evm_trades_from_transfers($c, $w, $transfers));
            $transfers = [];
            if (count($buys(cl_merge_trades($combined, $deep['trades']))) >= 3) break;
          }
        }
      }
      cl_cache_set($ck, $deep);
    }
    foreach ($deep['trades'] as $t) {
      if ($t['chain'] === $chain) $selected = cl_merge_trades($selected, [$t]);
      else $other = cl_merge_trades($other, [$t]);
    }
  }
  usort($selected, fn($a,$b) => $b['time'] <=> $a['time']);
  usort($other, fn($a,$b) => $b['time'] <=> $a['time']);
  $out = array_slice($selected, 0, 30);
  $have = count($buys($out));
  if ($have < 3) {
    foreach ($buys($selected) as $t) {
      if ($have >= 3) break;
      foreach ($out as $o) if ($o['tx'] === $t['tx'] && $o['mint'] === $t['mint'] && $o['side'] === $t['side']) continue 2;
      $out[] = $t; $have++;
    }
    foreach ($buys($other) as $t) {
      if ($have >= 3) break;
      $out[] = $t; $have++;
    }
  }
  if (!$out && $other) $out = array_slice($other, 0, 3);
  usort($out, fn($a,$b) => $b['time'] <=> $a['time']);
  $all = cl_merge_trades($selected, $other);
  usort($all, fn($a,$b) => $b['time'] <=> $a['time']);
  $lastBuy = null; foreach ($buys($all) as $t) if ($t['chain'] === $chain) { $lastBuy = $t; break; }
  if (!$lastBuy && $buys($all)) $lastBuy = $buys($all)[0];
  $err = null;
  if (!$out && ($errors > 0 || !empty($deep['error']))) $err = 'feed_unavailable';
  return ['trades' => $out, 'lastBuy' => $lastBuy, 'wallets' => $wallets, 'chain' => $chain, 'error' => $err, 'fallback' => (bool)array_filter($out, fn($t) => $t['chain'] !== $chain)];
}

function cl_overview(bool $force = false): array {
  $cached = cl_cache_get('overview2', 180);
  if ($cached !== null && !$force && empty($cached['pending']) && ($cached['version'] ?? 0) === 4) return $cached;
  $lock = cl_cache_dir() . '/overview2.lock';
  $lf = @fopen($lock, 'c');
  if ($lf && !flock($lf, LOCK_EX | LOCK_NB)) {
    $stale = cl_cache_get('overview2', 86400);
    if ($stale !== null) { $stale['pending'] = max(1, (int)($stale['pending'] ?? 0)); if ($cached !== null && empty($cached['pending'])) $stale['pending'] = 0; return $stale; }
    return ['pnl' => [], 'trending' => [], 'recap' => [], 'prices' => [], 'window' => '24h', 'updated' => time(), 'pending' => 1];
  }
  @set_time_limit(60);
  $t0 = microtime(true);
  $GLOBALS['cl_fast'] = true;
  $streamers = cl_streamers();
  $data = cl_cache_get('overview2-data', 86400) ?? [];
  if (($cached['version'] ?? 0) !== 4) foreach ($data as $id => $d) if (!empty($d['error'])) unset($data[$id]);
  $due = [];
  foreach ($streamers as $s) {
    $d = $data[$s['id']] ?? null;
    $ttl = $d && !empty($d['error']) ? 30 : 300;
    if ($d === null) $due[] = [0, $s];
    elseif (time() - $d['at'] >= $ttl || ($force && $d['at'] < time() - 60)) $due[] = [$d['at'], $s];
  }
  usort($due, fn($a, $b) => $a[0] <=> $b[0]);
  $hist = cl_cache_get('history3', 7 * 86400) ?? [];
  $key = cl_keys()['helius'];
  cl_cache_set('overview-progress', cl_overview_progress($streamers, $data, $hist));
  foreach (array_chunk($due, 25) as $chunk) {
    if (microtime(true) - $t0 > 10) break;
    $reqs = [];
    foreach ($chunk as [, $s]) {
      if ($key !== '') foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
        if (cl_cache_get('sol3:' . $w, 300) === null) $reqs['sol:' . $w] = ['url' => 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP', 'keep404' => true];
      }
      $ak = cl_keys()['alchemy'];
      foreach (array_slice($s['wallets']['evm'], 0, 2) as $w) {
        if ($ak === '' || cl_cache_get('evm:base:' . strtolower($w), 120) !== null) continue;
        foreach (['fromAddress','toAddress'] as $dir) $reqs['base:' . $w . ':' . $dir] = [
          'url' => 'https://' . CL_EVM['base']['alchemy'] . '.g.alchemy.com/v2/' . $ak,
          'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'alchemy_getAssetTransfers', 'params' => [[$dir => $w, 'category' => ['external','erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true]]],
        ];
      }
    }
    if ($reqs) {
      $bodies = cl_http_multi($reqs, 25);
      $retry = [];
      foreach ($bodies as $id => $body) if ($body === null && str_starts_with((string)$id, 'sol:')) $retry[$id] = $reqs[$id];
      if ($retry && microtime(true) - $t0 < 30) {
        foreach (array_chunk(array_keys($retry), 5) as $group) {
          if (microtime(true) - $t0 > 35) break;
          usleep(300000);
          $q = []; foreach ($group as $id) $q[$id] = $retry[$id];
          foreach (cl_http_multi($q, 15) as $id => $body) $bodies[$id] = $body;
        }
      }
      foreach ($bodies as $id => $body) {
        if (str_starts_with((string)$id, 'sol:')) $GLOBALS['cl_pre'][substr($id, 4)] = $body === null ? null : (string)$body;
      }
      foreach ($chunk as [, $s]) foreach (array_slice($s['wallets']['evm'], 0, 2) as $w) {
        if (!isset($reqs['base:' . $w . ':fromAddress'])) continue;
        $all = []; $good = true;
        foreach (['fromAddress','toAddress'] as $dir) {
          $body = $bodies['base:' . $w . ':' . $dir] ?? null;
          $j = $body ? json_decode($body, true) : null;
          if (!isset($j['result']['transfers']) || !is_array($j['result']['transfers'])) { $good = false; break; }
          $all = array_merge($all, $j['result']['transfers']);
        }
        if ($good) cl_cache_set('evm:base:' . strtolower($w), ['trades' => array_slice(cl_evm_trades_from_transfers('base', $w, $all), 0, 500), 'provider' => 'alchemy']);
      }
    }
    foreach ($chunk as $chunkIndex => [, $s]) {
      if (!empty($GLOBALS['cl_overview_processed']) && microtime(true) - $t0 > 30) break;
      $GLOBALS['cl_overview_processed'] = true;
      $r = cl_streamer_trades_all($s);
      $prev = $data[$s['id']] ?? null;
      if ($r['error'] && $prev && empty($prev['error'])) { $prev['at'] = time() - 240; $data[$s['id']] = $prev; }
      else {
        if ($prev && !empty($prev['trades'])) {
          $old = array_values(array_filter($prev['trades'], fn($t) => $t['time'] >= time() - 35 * 86400));
          $r['trades'] = cl_merge_trades($r['trades'], $old);
          if ($r['trades']) $r['unsignedOnly'] = false;
        }
        $r['at'] = time(); $data[$s['id']] = $r;
      }
      cl_history_init($hist, $s);
      if (cl_is_gmgn($s)) {
        cl_cache_set('overview2-data', $data);
        cl_cache_set('overview-progress', cl_overview_progress($streamers, $data, $hist));
      }
    }
    $GLOBALS['cl_pre'] = [];
    cl_cache_set('overview2-data', $data);
    cl_cache_set('history3', $hist);
    cl_cache_set('overview-progress', cl_overview_progress($streamers, $data, $hist));
  }
  foreach ($streamers as $s) if (isset($data[$s['id']])) cl_history_init($hist, $s);
  cl_cache_set('overview-progress', cl_overview_progress($streamers, $data, $hist));
  $initialPending = 0;
  foreach ($streamers as $s) if (!isset($data[$s['id']])) $initialPending++;
  if (!$initialPending && cl_history_pending($hist) && microtime(true) - $t0 < 12) cl_history_step($hist, $t0);
  $pending = 0;
  foreach ($streamers as $s) if (!isset($data[$s['id']])) $pending++;
  if (!$pending) $pending = cl_history_pending($hist);
  $since = time() - 86400;
  $since7 = time() - 7 * 86400;
  $windows = ['24h' => 86400, '7d' => 7 * 86400, '30d' => 30 * 86400];
  $trends = ['24h' => [], '7d' => [], '30d' => []];
  $recap = [];
  $px = cl_prices();
  $pnl = []; $trend = [];
  foreach (cl_streamers() as $s) {
    $loaded = isset($data[$s['id']]);
    $r = $data[$s['id']] ?? ['trades' => [], 'error' => true, 'hasWallet' => (bool)($s['wallets']['solana'] || $s['wallets']['evm']), 'unsignedOnly' => false];
    if (cl_is_gmgn($s)) {
      $available = [];
      foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) $available[] = 'sol3:' . $w;
      foreach ($s['wallets']['evm'] as $wi => $w) {
        if ($wi < 2) $available[] = 'evm:base:' . strtolower($w);
        $available[] = 'bnb-archive1:' . strtolower($w);
      }
      foreach ($available as $ck) {
        $c = cl_cache_get($ck, 7 * 86400);
        if (is_array($c) && empty($c['error']) && isset($c['trades'])) {
          $r['trades'] = cl_merge_trades($r['trades'], $c['trades']);
          if (!$loaded && $c['trades']) { $loaded = true; $r['error'] = false; }
        }
      }
      if ($r['trades']) $r['unsignedOnly'] = false;
    }
    $row = ['id' => $s['id'], 'pnl' => null, 'trades24h' => null, 'lastTrade' => null, 'top' => [], 'status' => 'ok'];
    if (!$r['hasWallet']) $row['status'] = 'no_wallet';
    elseif (!$loaded) $row['status'] = 'loading';
    elseif ($r['error'] && !$r['trades']) $row['status'] = 'unavailable';
    elseif ($r['unsignedOnly']) $row['status'] = 'unverified_wallet';
    else {
      foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) if (isset($hist['sol:' . $w])) $r['trades'] = cl_merge_trades($r['trades'], $hist['sol:' . $w]['trades']);
      if ($r['trades']) {
        $r['unsignedOnly'] = false;
      }
      usort($r['trades'], fn($a, $b) => $b['time'] <=> $a['time']);
      foreach ($windows as $wn => $secs) {
        $row['windows'][$wn] = cl_window_stats($r['trades'], time() - $secs, $px);
        foreach ($r['trades'] as $t) {
          if ($t['time'] < time() - $secs || $t['side'] !== 'buy') continue;
          $k = $t['chain'] . ':' . strtolower($t['mint']);
          if (!isset($trends[$wn][$k])) $trends[$wn][$k] = cl_tok($t) + ['buyers' => [], 'buys' => 0, 'lastBuy' => 0, 'buyVolume' => 0.0, 'pricedBuys' => 0, 'firstId' => $s['id'], 'firstName' => $s['name'], 'firstBuy' => $t['time']];
          $tr = &$trends[$wn][$k];
          $tr['buyers'][$s['id']] = $s['name']; $tr['buys']++; $tr['lastBuy'] = max($tr['lastBuy'], $t['time']);
          $usd = cl_trade_usd($t, $px);
          if ($usd !== null) { $tr['buyVolume'] += $usd; $tr['pricedBuys']++; }
          if ($t['time'] < $tr['firstBuy']) { $tr['firstBuy'] = $t['time']; $tr['firstId'] = $s['id']; $tr['firstName'] = $s['name']; }
          unset($tr);
        }
      }
      $row['lastToken'] = null;
      $row['lastBuy'] = null;
      foreach ($r['trades'] as $lt) if ($lt['side'] === 'buy') { $row['lastBuy'] = cl_tok($lt) + ['time' => $lt['time'], 'side' => 'buy']; break; }
      if ($r['trades']) {
        $lt = $r['trades'][0];
        $row['lastToken'] = cl_tok($lt) + ['time' => $lt['time'], 'side' => $lt['side']];
      }
      $c = cl_realized($r['trades'], $since, $px);
      $row['pnl'] = $c['pnl']; $row['trades24h'] = $c['trades24h'];
      $lastAny = null; foreach ($r['trades'] as $t) $lastAny = max($lastAny ?? 0, $t['time']);
      $row['lastTrade'] = $lastAny;
      $byMint = [];
      foreach ($r['trades'] as $t) {
        if ($t['time'] < $since) continue;
        $k = $t['chain'] . ':' . strtolower($t['mint']);
        if (!isset($byMint[$k])) $byMint[$k] = ['chain' => $t['chain'], 'mint' => $t['mint'], 'symbol' => $t['symbol'], 'icon' => $t['icon'] ?? null, 'trades' => 0];
        $byMint[$k]['trades']++;
        if ($t['side'] === 'buy') {
          if (!isset($trend[$k])) $trend[$k] = ['chain' => $t['chain'], 'mint' => $t['mint'], 'symbol' => $t['symbol'], 'icon' => $t['icon'] ?? null, 'buyers' => [], 'buys' => 0, 'lastBuy' => 0];
          $trend[$k]['buyers'][$s['id']] = $s['name']; $trend[$k]['buys']++; $trend[$k]['lastBuy'] = max($trend[$k]['lastBuy'], $t['time']);
        }
      }
      usort($byMint, fn($a, $b) => $b['trades'] <=> $a['trades']);
      $row['top'] = array_slice(array_values($byMint), 0, 3);
      foreach (cl_round_trips($r['trades'], $since7) as $rt) { $rt['streamer'] = $s['id']; $rt['streamerName'] = $s['name']; $recap[] = $rt; }
      if ($c['unknown']) $row['status'] = 'partial_history';
    }
    $pnl[] = $row;
  }
  $tl = [];
  foreach ($trend as $t) { $t['streamers'] = array_values($t['buyers']); $t['buyerIds'] = array_keys($t['buyers']); $t['buyerCount'] = count($t['buyers']); unset($t['buyers']); $tl[] = $t; }
  usort($tl, fn($a, $b) => ($b['buyerCount'] <=> $a['buyerCount']) ?: ($b['buys'] <=> $a['buys']) ?: ($b['lastBuy'] <=> $a['lastBuy']));
  usort($recap, fn($a, $b) => $b['pct'] <=> $a['pct']);
  $tw = [];
  foreach ($trends as $wn => $items) {
    $arr = [];
    foreach ($items as $t) {
      $t['streamers'] = array_values($t['buyers']); $t['buyerIds'] = array_keys($t['buyers']); $t['buyerCount'] = count($t['buyers']); unset($t['buyers']);
      $t['buyVolume'] = $t['pricedBuys'] ? round($t['buyVolume'], 2) : null; unset($t['pricedBuys']);
      $arr[] = $t;
    }
    usort($arr, fn($a, $b) => ($b['buyerCount'] <=> $a['buyerCount']) ?: ($b['buyVolume'] <=> $a['buyVolume']) ?: ($b['buys'] <=> $a['buys']));
    $tw[$wn] = array_slice($arr, 0, 30);
  }
  $progress = cl_overview_progress(cl_streamers(), $data, $hist);
  cl_cache_set('overview-progress', $progress);
  $out = ['progress' => $progress, 'pnl' => $pnl, 'trending' => $tw['7d'], 'trendingWindows' => $tw, 'recap' => array_slice($recap, 0, 60), 'prices' => $px, 'window' => '7d', 'updated' => time(), 'pending' => $pending, 'version' => 4];
  cl_cache_set('overview2', $out);
  if ($lf) { flock($lf, LOCK_UN); fclose($lf); }
  return $out;
}

// ---------- viewer balances (real RPC reads) ----------
function cl_balances(?string $sol, ?string $evm): array {
  $out = [];
  $k = cl_keys();
  if ($sol && preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $sol)) {
    $url = $k['helius'] ? 'https://mainnet.helius-rpc.com/?api-key=' . $k['helius'] : 'https://api.mainnet-beta.solana.com';
    $b = cl_rpc($url, 'getBalance', [$sol]);
    $u = cl_rpc($url, 'getTokenAccountsByOwner', [$sol, ['mint' => 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'], ['encoding' => 'jsonParsed']]);
    $usdc = null;
    if (is_array($u) && isset($u['value'])) { $usdc = 0.0; foreach ($u['value'] as $acc) $usdc += (float)($acc['account']['data']['parsed']['info']['tokenAmount']['uiAmount'] ?? 0); }
    $out['solana'] = ['native' => isset($b['value']) ? $b['value'] / 1e9 : null, 'nativeSymbol' => 'SOL', 'usd' => $usdc, 'usdSymbol' => 'USDC'];
  }
  if ($evm && preg_match('/^0x[0-9a-fA-F]{40}$/', $evm)) {
    $cfg = [
      'base' => ['usdc' => '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 'sym' => 'ETH', 'stable' => 'USDC', 'rpc' => 'https://mainnet.base.org'],
      'bnb' => ['usdc' => '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', 'sym' => 'BNB', 'stable' => 'USDC', 'rpc' => 'https://bsc-dataseed.bnbchain.org'],
    ];
    foreach ($cfg as $chain => $c) {
      $url = $k['alchemy'] ? 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $k['alchemy'] : $c['rpc'];
      $nb = cl_rpc($url, 'eth_getBalance', [$evm, 'latest']);
      if ($nb === null && $k['alchemy']) $nb = cl_rpc($c['rpc'], 'eth_getBalance', [$evm, 'latest']);
      $data = '0x70a08231' . str_pad(substr(strtolower($evm), 2), 64, '0', STR_PAD_LEFT);
      $ub = cl_rpc($url, 'eth_call', [['to' => $c['usdc'], 'data' => $data], 'latest']);
      $dec = $chain === 'bnb' ? 18 : 6;
      $out[$chain] = [
        'native' => $nb !== null ? cl_hex_to_float($nb) / 1e18 : null, 'nativeSymbol' => $c['sym'],
        'usd' => $ub !== null && $ub !== '0x' ? cl_hex_to_float($ub) / pow(10, $dec) : null, 'usdSymbol' => $c['stable'],
      ];
    }
  }
  return $out;
}


// Round trips: a streamer's buys of a token followed by sells of it. Entry/exit are average quote price per token.
function cl_round_trips(array $trades, int $since): array {
  usort($trades, fn($a, $b) => $a['time'] <=> $b['time']);
  $open = []; $done = [];
  foreach ($trades as $t) {
    $k = $t['chain'] . ':' . strtolower($t['mint']);
    $q = $t['quoteSymbol'] ?? null; $qa = isset($t['quoteAmount']) ? (float)$t['quoteAmount'] : null; $amt = (float)$t['amount'];
    if ($amt <= 0 || $qa === null || $qa <= 0 || $q === null) continue;
    if ($t['side'] === 'buy') {
      if (isset($open[$k]) && $open[$k]['soldQty'] > 0) { $done[] = $open[$k]; unset($open[$k]); }
      if (!isset($open[$k])) $open[$k] = ['chain' => $t['chain'], 'mint' => $t['mint'], 'symbol' => $t['symbol'], 'icon' => $t['icon'] ?? null, 'quote' => $q, 'buyQty' => 0, 'buyQuote' => 0, 'soldQty' => 0, 'soldQuote' => 0, 'entryTime' => $t['time'], 'exitTime' => null, 'buyTx' => $t['txUrl']];
      if ($open[$k]['quote'] !== $q) continue;
      $open[$k]['buyQty'] += $amt; $open[$k]['buyQuote'] += $qa;
    } elseif ($t['side'] === 'sell' && isset($open[$k]) && $open[$k]['quote'] === $q) {
      $open[$k]['soldQty'] += $amt; $open[$k]['soldQuote'] += $qa; $open[$k]['exitTime'] = $t['time']; $open[$k]['sellTx'] = $t['txUrl'];
    }
  }
  foreach ($open as $o) if ($o['soldQty'] > 0) $done[] = $o;
  $out = [];
  foreach ($done as $o) {
    if (!$o['exitTime'] || $o['exitTime'] < $since || $o['buyQty'] <= 0 || $o['soldQty'] <= 0) continue;
    $entry = $o['buyQuote'] / $o['buyQty']; $exit = $o['soldQuote'] / $o['soldQty'];
    if ($entry <= 0) continue;
    $out[] = ['chain' => $o['chain'], 'mint' => $o['mint'], 'symbol' => $o['symbol'], 'icon' => $o['icon'], 'quote' => $o['quote'],
      'entry' => $entry, 'exit' => $exit, 'pct' => round(($exit / $entry - 1) * 100, 1), 'entryTime' => $o['entryTime'], 'exitTime' => $o['exitTime'],
      'buyTx' => $o['buyTx'], 'sellTx' => $o['sellTx'] ?? null, 'soldShare' => round(min(1, $o['soldQty'] / $o['buyQty']), 2)];
  }
  return $out;
}

// ---------- highlights: recent clips / VODs ----------
function cl_twitch_token(): ?string {
  $k = cl_keys();
  if ($k['twitch_id'] === '' || $k['twitch_secret'] === '') return null;
  $c = cl_cache_get('twitch_token', 86400 * 20); if ($c !== null) return $c['token'] ?? null;
  $ch = curl_init('https://id.twitch.tv/oauth2/token');
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_POST => true, CURLOPT_POSTFIELDS => http_build_query(['client_id' => $k['twitch_id'], 'client_secret' => $k['twitch_secret'], 'grant_type' => 'client_credentials'])]);
  $r = curl_exec($ch); curl_close($ch);
  $j = $r ? json_decode($r, true) : null;
  if (empty($j['access_token'])) return null;
  cl_cache_set('twitch_token', ['token' => $j['access_token']]);
  return $j['access_token'];
}
function cl_twitch_helix_clips(string $login): ?array {
  $k = cl_keys(); $tok = cl_twitch_token(); if (!$tok) return null;
  $h = ['Authorization: Bearer ' . $tok, 'Client-Id: ' . $k['twitch_id']];
  $u = cl_http('https://api.twitch.tv/helix/users?login=' . rawurlencode($login), null, $h, 10);
  $uj = $u ? json_decode($u, true) : null; $bid = $uj['data'][0]['id'] ?? null; if (!$bid) return null;
  $start = gmdate('Y-m-d\TH:i:s\Z', time() - 7 * 86400);
  $c = cl_http('https://api.twitch.tv/helix/clips?broadcaster_id=' . $bid . '&first=10&started_at=' . $start, null, $h, 10);
  $cj = $c ? json_decode($c, true) : null; if (!isset($cj['data'])) return null;
  $out = [];
  foreach ($cj['data'] as $cl) $out[] = ['type' => 'twitch-clip', 'id' => $cl['id'], 'title' => $cl['title'], 'views' => $cl['view_count'] ?? null, 'time' => strtotime($cl['created_at']), 'thumb' => $cl['thumbnail_url'] ?? null, 'duration' => $cl['duration'] ?? null, 'url' => $cl['url'], 'embed' => 'https://clips.twitch.tv/embed?clip=' . rawurlencode($cl['id'])];
  usort($out, fn($a, $b) => ($b['views'] ?? 0) <=> ($a['views'] ?? 0));
  return $out;
}
function cl_gql(string $q) {
  $r = cl_http('https://gql.twitch.tv/gql', ['query' => $q], ['Client-Id: kimne78kx3ncx6brgo4mv6wki5h1ko'], 12);
  return $r ? json_decode($r, true) : null;
}
function cl_twitch_public_media(string $login): array {
  $clips = []; $vods = [];
  $j = cl_gql('query{user(login:' . json_encode($login) . '){clips(first:10, criteria:{period:LAST_WEEK, sort:VIEWS_DESC}){edges{node{slug title viewCount createdAt durationSeconds thumbnailURL}}} videos(first:3, sort:TIME, type:ARCHIVE){edges{node{id title publishedAt lengthSeconds viewCount previewThumbnailURL}}}}}');
  $u = $j['data']['user'] ?? null;
  foreach (($u['clips']['edges'] ?? []) as $e) { $n = $e['node']; $clips[] = ['type' => 'twitch-clip', 'id' => $n['slug'], 'title' => $n['title'], 'views' => $n['viewCount'] ?? null, 'time' => strtotime($n['createdAt']), 'thumb' => $n['thumbnailURL'] ?? null, 'duration' => $n['durationSeconds'] ?? null, 'url' => 'https://clips.twitch.tv/' . $n['slug'], 'embed' => 'https://clips.twitch.tv/embed?clip=' . rawurlencode($n['slug'])]; }
  foreach (($u['videos']['edges'] ?? []) as $e) { $n = $e['node']; $vods[] = ['type' => 'twitch-vod', 'id' => $n['id'], 'title' => $n['title'], 'views' => $n['viewCount'] ?? null, 'time' => strtotime($n['publishedAt']), 'thumb' => isset($n['previewThumbnailURL']) ? str_replace(['{width}', '{height}'], ['640', '360'], $n['previewThumbnailURL']) : null, 'duration' => $n['lengthSeconds'] ?? null, 'url' => 'https://www.twitch.tv/videos/' . $n['id'], 'embed' => 'https://player.twitch.tv/?video=' . rawurlencode($n['id'])]; }
  return ['clips' => $clips, 'vods' => $vods, 'source' => 'twitch-public'];
}
function cl_kick_media(string $slug): array {
  $clips = []; $vods = [];
  $body = cl_http('https://kick.com/api/v2/channels/' . rawurlencode($slug) . '/clips', null, [], 12);
  $j = $body ? json_decode($body, true) : null;
  foreach (($j['clips'] ?? []) as $c) {
    if (($c['privacy'] ?? 'public') !== 'public') continue;
    $clips[] = ['type' => 'kick-clip', 'id' => $c['id'], 'title' => $c['title'], 'views' => $c['views'] ?? $c['view_count'] ?? null, 'time' => strtotime($c['created_at']), 'thumb' => $c['thumbnail_url'] ?? null, 'duration' => $c['duration'] ?? null, 'url' => 'https://kick.com/' . $slug . '?clip=' . $c['id'], 'hls' => $c['clip_url'] ?? $c['video_url'] ?? null];
  }
  usort($clips, fn($a, $b) => ($b['views'] ?? 0) <=> ($a['views'] ?? 0));
  $body = cl_http('https://kick.com/api/v2/channels/' . rawurlencode($slug) . '/videos', null, [], 12);
  $arr = $body ? json_decode($body, true) : null;
  if (is_array($arr)) foreach (array_slice($arr, 0, 3) as $v) {
    $uuid = $v['video']['uuid'] ?? null; if (!$uuid) continue;
    $thumb = $v['thumbnail']['src'] ?? null;
    $vods[] = ['type' => 'kick-vod', 'id' => $uuid, 'title' => $v['session_title'] ?? 'Kick stream', 'views' => $v['views'] ?? null, 'time' => strtotime(($v['start_time'] ?? $v['created_at']) . ' UTC'), 'thumb' => $thumb, 'duration' => isset($v['duration']) ? (int)round($v['duration'] / 1000) : null, 'url' => 'https://kick.com/' . $slug . '/videos/' . $uuid, 'embed' => 'https://kick.com/' . $slug . '/videos/' . $uuid];
  }
  return ['clips' => $clips, 'vods' => $vods, 'source' => 'kick'];
}
// YouTube: resolve channel id from the CSV URL (cached), then read the public RSS feed.
function cl_youtube_channel_id(string $url): ?string {
  if (preg_match('~youtube\.com/channel/(UC[A-Za-z0-9_-]{22})~i', $url, $m)) return $m[1];
  $ck = 'ytid:' . strtolower($url);
  $c = cl_cache_get($ck, 86400 * 30); if ($c !== null) return $c['id'] ?? null;
  $html = cl_http($url, null, ['Accept-Language: en'], 12);
  $id = null;
  if ($html) {
    if (preg_match('~feeds/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{22})~', $html, $m)) $id = $m[1];
    elseif (preg_match('~"externalId":"(UC[A-Za-z0-9_-]{22})"~', $html, $m)) $id = $m[1];
  }
  if ($id) cl_cache_set($ck, ['id' => $id]);
  return $id;
}
function cl_youtube_media(string $url): array {
  $vods = [];
  $cid = cl_youtube_channel_id($url);
  if (!$cid) return ['clips' => [], 'vods' => [], 'source' => 'youtube'];
  $xml = cl_http('https://www.youtube.com/feeds/videos.xml?channel_id=' . $cid, null, [], 12);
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
function cl_highlights(?string $only = null): array {
  $ck = 'highlights2:' . ($only ?? 'all');
  $c = cl_cache_get($ck, 900); if ($c !== null) return $c;
  $items = []; $sources = [];
  // Helix stays dormant unless the owner adds Twitch app keys; nothing here depends on it.
  $helix = cl_twitch_token() !== null;
  $streamers = cl_streamers();
  if ($only) $streamers = array_values(array_filter($streamers, fn($s) => $s['id'] === $only));
  foreach ($streamers as $s) {
    $chans = $s['channels'];
    // Prefer the streamer's own YouTube uploads, then Kick clips. Twitch clips only via Helix when keys exist.
    usort($chans, fn($a, $b) => (['youtube' => 0, 'kick' => 1, 'twitch' => 2][$a['platform']] ?? 3) <=> (['youtube' => 0, 'kick' => 1, 'twitch' => 2][$b['platform']] ?? 3));
    $picked = [];
    foreach ($chans as $ch) {
      $mk = 'media2:' . $ch['platform'] . ':' . strtolower($ch['channel']);
      $media = cl_cache_get($mk, 1800);
      if ($media === null) {
        if ($ch['platform'] === 'youtube') $media = cl_youtube_media($ch['url']);
        elseif ($ch['platform'] === 'kick') $media = cl_kick_media($ch['channel']);
        elseif ($ch['platform'] === 'twitch' && $helix) { $hc = cl_twitch_helix_clips($ch['channel']); $media = ['clips' => $hc ?? [], 'vods' => [], 'source' => 'twitch-helix']; }
        else continue;
        cl_cache_set($mk, $media);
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
  cl_cache_set($ck, $out);
  return $out;
}

// ---------- routes ----------

function cl_swap_rpc(string $chain, array $calls): array {
  $urls = [];
  if ($chain === 'solana') {
    $k = cl_keys()['helius'];
    if ($k) $urls[] = 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($k);
    $urls[] = 'https://api.mainnet-beta.solana.com';
  } else {
    foreach (array_slice(cl_keys()['alchemy_keys'], 0, 2) as $k) $urls[] = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $k;
    $urls[] = $chain === 'base' ? 'https://mainnet.base.org' : 'https://bsc-dataseed.bnbchain.org';
  }
  $batch = [];
  foreach (array_values($calls) as $i => $c) $batch[] = ['jsonrpc' => '2.0', 'id' => $i, 'method' => $c['method'], 'params' => $c['params'] ?? []];
  foreach ($urls as $url) {
    $r = cl_http($url, $batch, [], 15);
    $j = $r ? json_decode($r, true) : null;
    if (!is_array($j) || isset($j['error'])) continue;
    $out = array_fill(0, count($batch), ['error' => 'No response']);
    foreach ($j as $x) if (isset($x['id']) && is_int($x['id']) && $x['id'] >= 0 && $x['id'] < count($batch)) {
      $out[$x['id']] = isset($x['error']) ? ['error' => 'RPC call failed'] : ['result' => $x['result'] ?? null];
    }
    return $out;
  }
  throw new RuntimeException('Blockchain RPC unavailable');
}
function cl_swap_api(): array {
  if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') throw new RuntimeException('POST required');
  $in = json_decode((string)file_get_contents('php://input'), true);
  if (!is_array($in)) throw new RuntimeException('Invalid request');
  $op = $in['op'] ?? '';
  $chain = $in['chain'] ?? '';
  if (!in_array($chain, ['solana','base','bnb'], true)) throw new RuntimeException('Invalid chain');
  $valid = function ($a) use ($chain) {
    return is_string($a) && ($chain === 'solana' ? preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $a) : preg_match('/^0x[a-fA-F0-9]{40}$/', $a));
  };
  if ($op === 'rpc') {
    $calls = $in['calls'] ?? [];
    if (!is_array($calls) || !$calls || count($calls) > 40) throw new RuntimeException('Invalid RPC request');
    $allowed = $chain === 'solana'
      ? ['getBalance','getTokenAccountsByOwner','getAccountInfo','sendTransaction','getSignatureStatuses']
      : ['eth_call','eth_getBalance','eth_getTransactionReceipt','eth_estimateGas'];
    foreach ($calls as $c) if (!is_array($c) || !in_array($c['method'] ?? '', $allowed, true) || !isset($c['params']) || !is_array($c['params'])) throw new RuntimeException('RPC method not allowed');
    return ['results' => cl_swap_rpc($chain, $calls)];
  }
  if ($op === 'market') {
    $token = $in['token'] ?? '';
    if (!$valid($token)) throw new RuntimeException('Invalid token');
    $ck = 'swap-market:' . $chain . ':' . $token;
    $c = cl_cache_get($ck, 30); if ($c !== null) return $c;
    $dex = $chain === 'bnb' ? 'bsc' : $chain;
    $r = cl_http('https://api.dexscreener.com/tokens/v1/' . $dex . '/' . rawurlencode($token), null, [], 8);
    $pairs = $r ? json_decode($r, true) : [];
    $best = null;
    $same = fn($a) => $chain === 'solana' ? $a === $token : strtolower((string)$a) === strtolower($token);
    if (is_array($pairs)) foreach ($pairs as $p) {
      if (($p['chainId'] ?? '') !== $dex || !$same($p['baseToken']['address'] ?? '')) continue;
      if (!$best || (float)($p['liquidity']['usd'] ?? 0) > (float)($best['liquidity']['usd'] ?? 0)) $best = $p;
    }
    $out = [
      'price' => isset($best['priceUsd']) ? (float)$best['priceUsd'] : null,
      'marketCap' => isset($best['marketCap']) ? (float)$best['marketCap'] : (isset($best['fdv']) ? (float)$best['fdv'] : null),
      'isFdv' => $best && !isset($best['marketCap']) && isset($best['fdv']),
      'image' => $best['info']['imageUrl'] ?? null,
      'symbol' => $best['baseToken']['symbol'] ?? null,
      'pools' => []
    ];
    if (is_array($pairs)) foreach ($pairs as $p) {
      if (($p['chainId'] ?? '') === $dex) $out['pools'][] = [
        'dex' => $p['dexId'] ?? '', 'labels' => $p['labels'] ?? [], 'id' => $p['pairAddress'] ?? '',
        'base' => $p['baseToken']['address'] ?? '', 'quote' => $p['quoteToken']['address'] ?? '',
        'priceUsd' => $p['priceUsd'] ?? null, 'priceNative' => $p['priceNative'] ?? null
      ];
    }
    if ($chain === 'solana') {
      $meta = cl_cache_get('swap-dec:' . $token, 86400);
      if ($meta === null) {
        $a = cl_swap_rpc('solana', [['method' => 'getAccountInfo', 'params' => [$token, ['encoding' => 'jsonParsed']]]])[0];
        $d = $a['result']['value']['data']['parsed']['info']['decimals'] ?? null;
        if ($d !== null) { $meta = ['decimals' => (int)$d]; cl_cache_set('swap-dec:' . $token, $meta); }
      }
      $out['decimals'] = $meta['decimals'] ?? null;
    }
    $out['prices'] = cl_prices();
    cl_cache_set($ck, $out);
    return $out;
  }
  if ($chain === 'solana' && $op === 'quote') {
    foreach (['inputMint','outputMint'] as $k) if (!$valid($in[$k] ?? null)) throw new RuntimeException('Invalid token');
    $amount = (string)($in['amount'] ?? '');
    if (!preg_match('/^[1-9][0-9]{0,30}$/', $amount)) throw new RuntimeException('Invalid amount');
    $slip = (int)($in['slippageBps'] ?? 100);
    if ($slip < 1 || $slip > 5000) throw new RuntimeException('Invalid slippage');
    $q = http_build_query(['inputMint' => $in['inputMint'], 'outputMint' => $in['outputMint'], 'amount' => $amount, 'slippageBps' => $slip, 'restrictIntermediateTokens' => 'true']);
    $r = cl_http('https://lite-api.jup.ag/swap/v1/quote?' . $q, null, [], 12, true);
    $j = $r ? json_decode($r, true) : null;
    if (!is_array($j) || empty($j['outAmount'])) throw new RuntimeException(is_array($j) && !empty($j['error']) && is_string($j['error']) ? $j['error'] : 'No Jupiter route available');
    return ['quote' => $j];
  }
  if ($chain === 'solana' && $op === 'build') {
    $q = $in['quote'] ?? null; $user = $in['user'] ?? '';
    if (!is_array($q) || !$valid($user) || empty($q['outAmount'])) throw new RuntimeException('Invalid swap request');
    $body = ['quoteResponse' => $q, 'userPublicKey' => $user, 'wrapAndUnwrapSol' => true, 'dynamicComputeUnitLimit' => true,
      'prioritizationFeeLamports' => ['priorityLevelWithMaxLamports' => ['maxLamports' => 1000000, 'priorityLevel' => 'high']]];
    $r = cl_http('https://lite-api.jup.ag/swap/v1/swap', $body, [], 15, true);
    $j = $r ? json_decode($r, true) : null;
    if (!is_array($j) || empty($j['swapTransaction'])) throw new RuntimeException(is_array($j) && !empty($j['error']) && is_string($j['error']) ? $j['error'] : 'Could not build Jupiter swap');
    return ['transaction' => $j['swapTransaction']];
  }
  throw new RuntimeException('Unknown swap operation');
}

function cl_overview_progress(array $streamers, array $data, array $hist): array {
  $total = 0; $done = 0; $initial = 0;
  foreach ($streamers as $s) {
    if (!$s['wallets']['solana'] && !$s['wallets']['evm']) continue;
    $n = 1;
    $total += $n;
    if (isset($data[$s['id']])) $done += $n; else $initial++;
  }
  if (!$initial) {
    $hp = cl_history_pending($hist);
    if ($hp > 0) return ['phase' => 'history', 'done' => max(0, count($hist) - $hp), 'total' => count($hist), 'pending' => $hp];
  }
  return ['phase' => 'wallets', 'done' => $done, 'total' => $total, 'pending' => $initial];
}

function cl_feed_key(string $id, string $chain): string {
  return 'swr1:trades:' . json_encode([$id, $chain, 1, '', '']);
}
function cl_latest_gmgn_chain(array $s): ?string {
  if (!cl_is_gmgn($s)) return null;
  $data = cl_cache_get('overview2-data', 7 * 86400) ?? [];
  $latest = null;
  foreach ($data[$s['id']]['trades'] ?? [] as $t) if ($latest === null || $t['time'] > $latest['time']) $latest = $t;
  foreach ($s['wallets']['evm'] as $w) {
    $c = cl_cache_get('bnb-archive1:' . strtolower($w), 30 * 86400);
    foreach (array_slice($c['trades'] ?? [], 0, 1) as $t) if ($latest === null || $t['time'] > $latest['time']) $latest = $t;
  }
  return $latest['chain'] ?? null;
}

function cl_default_chain(array $s, string $preferred = ''): string {
  if ($preferred === '' && cl_is_gmgn($s)) {
    $latest = cl_latest_gmgn_chain($s);
    if ($latest !== null) return $latest;
  }
  if (in_array($preferred, ['solana','base','bnb'], true)) {
    if ($preferred === 'solana' && ($s['wallets']['solana'] || in_array('solana', $s['chains'], true))) return 'solana';
    if ($preferred !== 'solana' && $s['wallets']['evm']) return $preferred;
  }
  if ($s['wallets']['solana'] || in_array('solana', $s['chains'], true)) return 'solana';
  if ($s['wallets']['evm']) {
    if (($s['platform'] ?? '') === 'spark' && in_array('bnb', $s['chains'], true) && !in_array('base', $s['chains'], true)) return 'bnb';
    return 'base';
  }
  return 'solana';
}
function cl_finish_response(string $body): void {
  while (ob_get_level() > 0) @ob_end_clean();
  ignore_user_abort(true);
  echo $body;
  if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
  elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
  else { if (ob_get_level()) @ob_flush(); flush(); }
}
function cl_cached_feed(array $s, string $chain): ?array {
  $key = cl_feed_key($s['id'], $chain);
  $prev = cl_cache_get($key, 7 * 86400);
  if (is_array($prev) && isset($prev['body'])) {
    $j = json_decode($prev['body'], true);
    if (is_array($j) && empty($j['error'])) return ['at' => (int)$prev['at'], 'body' => $prev['body'], 'data' => $j];
  }
  if (!$s['wallets']['solana'] && !$s['wallets']['evm']) {
    $j = ['trades' => [], 'wallets' => [], 'reason' => 'no_wallet', 'chain' => $chain];
    return ['at' => time(), 'body' => json_encode($j), 'data' => $j];
  }
  $data = cl_cache_get('overview2-data', 7 * 86400) ?? [];
  $hist = cl_cache_get('history3', 7 * 86400) ?? [];
  $selected = []; $other = []; $known = false;
  $saved = $data[$s['id']]['trades'] ?? [];
  if (isset($data[$s['id']]) && empty($data[$s['id']]['error'])) $known = true;
  $sources = [];
  foreach ($s['wallets']['solana'] as $w) $sources[] = ['solana', $w];
  foreach ($s['wallets']['evm'] as $w) foreach (['base','bnb'] as $c) $sources[] = [$c, $w];
  foreach ($sources as [$c,$w]) {
    $all = array_values(array_filter($saved, fn($t) => ($t['chain'] ?? '') === $c && strtolower($t['wallet'] ?? '') === strtolower($w)));
    $ck = $c === 'solana' ? 'sol3:' . $w : 'evm:' . $c . ':' . strtolower($w);
    $cached = cl_cache_get($ck, 7 * 86400);
    if (is_array($cached) && empty($cached['error'])) { $all = cl_merge_trades($cached['trades'] ?? [], $all); $known = true; }
    if ($c === 'solana' && isset($hist['sol:' . $w])) $all = cl_merge_trades($all, $hist['sol:' . $w]['trades'] ?? []);
    if ($c === $chain) $selected = cl_merge_trades($selected, $all); else $other = cl_merge_trades($other, $all);
  }
  usort($selected, fn($a,$b) => $b['time'] <=> $a['time']);
  usort($other, fn($a,$b) => $b['time'] <=> $a['time']);
  $out = array_slice($selected, 0, 30);
  $have = count(array_filter($out, fn($t) => $t['side'] === 'buy'));
  foreach ($other as $t) if ($t['side'] === 'buy' && $have < 3) { $out[] = $t; $have++; }
  if (!$out) $out = array_slice($other, 0, 3);
  if (!$out && !$known) return null;
  if (!$out) return null; // Let a cold lookup try to find earlier activity.
  usort($out, fn($a,$b) => $b['time'] <=> $a['time']);
  $all = cl_merge_trades($selected, $other);
  usort($all, fn($a,$b) => $b['time'] <=> $a['time']);
  $lastBuy = null;
  foreach ($all as $t) if ($t['side'] === 'buy' && $t['chain'] === $chain) { $lastBuy = $t; break; }
  if (!$lastBuy) foreach ($all as $t) if ($t['side'] === 'buy') { $lastBuy = $t; break; }
  $j = ['trades' => $out, 'lastBuy' => $lastBuy, 'wallets' => $chain === 'solana' ? $s['wallets']['solana'] : $s['wallets']['evm'], 'chain' => $chain, 'error' => null,
    'fallback' => (bool)array_filter($out, fn($t) => $t['chain'] !== $chain), 'stale' => true];
  return ['at' => 0, 'body' => json_encode($j), 'data' => $j];
}
function cl_refresh_feed(array $s, string $chain): string {
  $key = cl_feed_key($s['id'], $chain);
  $lock = @fopen(cl_cache_dir() . '/feed-' . sha1($key) . '.lock', 'c');
  if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {
    $cached = cl_cached_feed($s, $chain);
    fclose($lock);
    if ($cached) return $cached['body'];
    // Another request is performing the first load; avoid losing the response.
    $wait = @fopen(cl_cache_dir() . '/feed-' . sha1($key) . '.lock', 'c');
    if ($wait) { flock($wait, LOCK_EX); flock($wait, LOCK_UN); fclose($wait); }
    $cached = cl_cached_feed($s, $chain);
    if ($cached) return $cached['body'];
    $lock = null;
  }
  try {
    $fresh = cl_cache_get($key, 7 * 86400);
    if ($fresh && time() - (int)$fresh['at'] < 12) return $fresh['body'];
    $j = cl_feed_activity($s, $chain);
    $body = cl_json_tokens($j);
    if (empty($j['error'])) {
      cl_cache_set($key, ['at' => time(), 'body' => $body]);
      return $body;
    }
    $prev = cl_cache_get($key, 7 * 86400);
    return $prev ? $prev['body'] : $body;
  } finally {
    if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
  }
}
function cl_warm_live(): void {
  $lock = @fopen(cl_cache_dir() . '/warm-live.lock', 'c');
  if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) { if ($lock) fclose($lock); return; }
  try {
    if (cl_cache_get('warm-live', 20) !== null) return;
    cl_cache_set('warm-live', ['at' => time()]);
    @set_time_limit(90);
    $live = cl_cache_get('live2', 7 * 86400) ?? [];
  $sparkCached = cl_cache_get('spark-live1', 7 * 86400);
  if (is_array($sparkCached)) $live = array_merge($live, $sparkCached['status'] ?? []);
    $targets = [];
    foreach (cl_streamers() as $s) {
      if (!$s['wallets']['solana'] && !$s['wallets']['evm']) continue;
      $isLive = false;
      foreach ($s['channels'] as $c) if (!empty($live[$c['platform'] . ':' . strtolower($c['channel'])]['live'])) $isLive = true;
      if (!$isLive) continue;
      $chain = cl_default_chain($s);
      $prev = cl_cache_get(cl_feed_key($s['id'], $chain), 7 * 86400);
      if (!$prev || time() - (int)$prev['at'] >= 20) $targets[] = [$s,$chain];
    }
    if (!$targets) return;
    $reqs = []; $key = cl_keys()['helius'];
    if ($key !== '') foreach ($targets as [$s,$chain]) if ($chain === 'solana') {
      foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
        if (cl_cache_get('sol3:' . $w, 20) === null) $reqs[$w] = ['url' => 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP', 'keep404' => true];
      }
    }
    if ($reqs) foreach (cl_http_multi($reqs, 20) as $w => $body) {
      if ($body !== null) { $GLOBALS['cl_pre'][(string)$w] = (string)$body; cl_sol_trades((string)$w); }
    }
    $t0 = microtime(true);
    foreach ($targets as [$s,$chain]) {
      if (microtime(true) - $t0 > 40) break;
      cl_refresh_feed($s, $chain);
    }
  } catch (Throwable $e) {
    error_log('CopyLive warm-up: ' . $e->getMessage());
  } finally {
    flock($lock, LOCK_UN); fclose($lock);
  }
}

function cl_safe_url($u): ?string {
  if (!is_string($u)) return null;
  $u = trim($u);
  if (!preg_match('~^https?://~i', $u) || !filter_var($u, FILTER_VALIDATE_URL)) return null;
  return $u;
}
function cl_token_info(): array {
  $chain = strtolower((string)($_GET['chain'] ?? ''));
  $mint = (string)($_GET['token'] ?? '');
  if (!in_array($chain, ['solana','base','bnb'], true)) throw new RuntimeException('Invalid chain');
  $valid = $chain === 'solana' ? preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $mint) : preg_match('/^0x[a-fA-F0-9]{40}$/', $mint);
  if (!$valid) throw new RuntimeException('Invalid token');
  $ck = 'token-info1:' . $chain . ':' . ($chain === 'solana' ? $mint : strtolower($mint));
  $c = cl_cache_get($ck, 60);
  if ($c !== null) return $c;
  $dex = $chain === 'bnb' ? 'bsc' : $chain;
  $reqs = ['dex' => ['url' => 'https://api.dexscreener.com/tokens/v1/' . $dex . '/' . rawurlencode($mint)]];
  if ($chain === 'solana') {
    $reqs['pump'] = ['url' => 'https://frontend-api-v3.pump.fun/coins/' . rawurlencode($mint)];
    $reqs['jup'] = ['url' => 'https://lite-api.jup.ag/tokens/v2/search?query=' . rawurlencode($mint)];
  } else {
    // Public GoPlus data provides holder counts for EVM tokens.
    $id = $chain === 'base' ? '8453' : '56';
    $reqs['holders'] = ['url' => 'https://api.gopluslabs.io/api/v1/token_security/' . $id . '?contract_addresses=' . rawurlencode($mint)];
  }
  $res = cl_http_multi($reqs, 6);
  $dec = function ($k) use ($res) { return isset($res[$k]) && is_string($res[$k]) ? json_decode($res[$k], true) : null; };
  $pairs = $dec('dex');
  $same = fn($a) => $chain === 'solana' ? $a === $mint : strtolower((string)$a) === strtolower($mint);
  $best = null; $created = null; $volume = null;
  if (is_array($pairs)) foreach ($pairs as $p) {
    if (!is_array($p) || ($p['chainId'] ?? '') !== $dex || !$same($p['baseToken']['address'] ?? '')) continue;
    if ($best === null || (float)($p['liquidity']['usd'] ?? 0) > (float)($best['liquidity']['usd'] ?? 0)) $best = $p;
    if (!empty($p['pairCreatedAt'])) { $v = (int)floor(((float)$p['pairCreatedAt']) / 1000); $created = $created === null ? $v : min($created,$v); }
    if (isset($p['volume']['h24'])) $volume = (float)$volume + (float)$p['volume']['h24'];
  }
  $links = [];
  $add = function ($k,$u) use (&$links) { $safe = cl_safe_url($u); if ($safe && empty($links[$k])) $links[$k] = $safe; };
  if (is_array($pairs)) {
    $ordered = $best ? array_merge([$best], array_filter($pairs, fn($p) => is_array($p) && $p !== $best && ($p['chainId'] ?? '') === $dex && $same($p['baseToken']['address'] ?? ''))) : [];
    foreach ($ordered as $p) {
      foreach ($p['info']['websites'] ?? [] as $w) $add('website', $w['url'] ?? null);
      foreach ($p['info']['socials'] ?? [] as $soc) {
        $type = strtolower((string)($soc['type'] ?? ''));
        $k = in_array($type, ['twitter','x'], true) ? 'x' : $type;
        if (in_array($k, ['x','telegram','discord'], true)) $add($k, $soc['url'] ?? null);
      }
    }
  }
  $pump = $dec('pump'); $pump = is_array($pump) ? $pump : [];
  if ($pump && isset($pump['mint']) && !$same($pump['mint'])) $pump = [];
  foreach (['x' => 'twitter','website' => 'website','telegram' => 'telegram','discord' => 'discord'] as $k=>$field) $add($k,$pump[$field] ?? null);

  $jup = [];
  $jl = $dec('jup');
  if (is_array($jl)) foreach ($jl as $x) if (is_array($x) && $same($x['id'] ?? '')) { $jup = $x; break; }

  // Some older Pump tokens expose their social metadata only through Helius.
  if ($chain === 'solana' && !$pump && (empty($links['x']) || empty($links['telegram'])) && str_ends_with(strtolower($mint), 'pump')) {
    $key = cl_keys()['helius'];
    if ($key !== '') {
      $a = cl_http('https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($key), ['jsonrpc' => '2.0','id' => 'token','method' => 'getAsset','params' => ['id' => $mint]], [], 5);
      $a = $a ? json_decode($a, true) : null;
      $meta = $a['result']['content'] ?? [];
      $ext = $meta['links'] ?? [];
      $add('website',$ext['external_url'] ?? null);
      $uri = cl_safe_url($meta['json_uri'] ?? null);
      if ($uri) {
        $host = strtolower((string)parse_url($uri, PHP_URL_HOST));
        if (preg_match('/(^|\.)(ipfs\.io|pinata\.cloud|pump\.fun|cloudflare-ipfs\.com|arweave\.net|dweb\.link)$/', $host)) {
          $m = cl_http($uri, null, [], 4); $m = $m ? json_decode($m,true) : null;
          if (is_array($m)) foreach (['x'=>'twitter','website'=>'website','telegram'=>'telegram','discord'=>'discord'] as $k=>$field) $add($k,$m[$field] ?? ($m['extensions'][$field] ?? null));
        }
      }
    }
  }
  if ($jup) {
    foreach (['x'=>'twitter','website'=>'website','telegram'=>'telegram','discord'=>'discord'] as $k=>$field) $add($k,$jup[$field] ?? null);
    if (!empty($jup['createdAt']) && ($ts = strtotime($jup['createdAt']))) $created = $created === null ? $ts : min($created,$ts);
  }
  if (!empty($pump['created_timestamp'])) {
    $ts = (int)floor(((float)$pump['created_timestamp']) / 1000);
    $created = $created === null ? $ts : min($created,$ts);
  }
  $stats = $jup['stats24h'] ?? [];
  $holders = isset($jup['holderCount']) ? (int)$jup['holderCount'] : null;
  $gp = $dec('holders');
  if (is_array($gp)) {
    $g = $gp['result'][strtolower($mint)] ?? [];
    if (isset($g['holder_count']) && is_numeric($g['holder_count'])) $holders = (int)$g['holder_count'];
  }
  if ($volume === null && (isset($stats['buyVolume']) || isset($stats['sellVolume']))) $volume = (float)($stats['buyVolume'] ?? 0) + (float)($stats['sellVolume'] ?? 0);
  $num = fn($v) => $v !== null && is_numeric($v) ? (float)$v : null;
  $out = [
    'chain' => $chain, 'mint' => $mint,
    'name' => $best['baseToken']['name'] ?? ($pump['name'] ?? ($jup['name'] ?? null)),
    'symbol' => $best['baseToken']['symbol'] ?? ($pump['symbol'] ?? ($jup['symbol'] ?? null)),
    'image' => $best['info']['imageUrl'] ?? ($pump['image_uri'] ?? ($jup['icon'] ?? null)),
    'price' => $num($best['priceUsd'] ?? ($jup['usdPrice'] ?? null)),
    'change24h' => $num($best['priceChange']['h24'] ?? ($stats['priceChange'] ?? null)),
    'marketCap' => $num($best['marketCap'] ?? ($best['fdv'] ?? ($jup['mcap'] ?? null))),
    'isFdv' => !isset($best['marketCap']) && isset($best['fdv']),
    'liquidity' => $num($best['liquidity']['usd'] ?? ($jup['liquidity'] ?? null)),
    'volume24h' => $num($volume), 'holders' => $holders, 'createdAt' => $created,
    'links' => (object)$links,
    'dexUrl' => cl_safe_url($best['url'] ?? null)
  ];
  if ($best || $pump || $jup) cl_cache_set($ck,$out);
  elseif (($old = cl_cache_get($ck, 86400)) !== null) return $old;
  return $out;
}

$action = $_GET['action'] ?? 'streamers';

// Update cached responses created before DegenLotus's public wallet was added.
if (cl_cache_get('migration-degenlotus-wallet1', 365 * 86400) === null) {
  $mw = 'DTdHa4auX68jFtXv9wkzMYCahg295AnRuwvm6moW6meZ';
  $hasDegen = function($j) {
    if (!is_array($j)) return false;
    if (isset($j['body']) && is_string($j['body'])) $j = json_decode($j['body'], true);
    if (!is_array($j)) return false;
    if (isset($j['pnl']) && is_array($j['pnl'])) {
      foreach ($j['pnl'] as $row) if (($row['id'] ?? '') === 'degenlotus') return !empty($row['lastTrade']) || (($row['status'] ?? '') === 'ok');
      return false;
    }
    return strpos(json_encode($j), 'DTdHa4auX68jFtXv9wkzMYCahg295AnRuwvm6moW6meZ') !== false;
  };
  $keys = [cl_feed_key('degenlotus','solana'), 'swr1:overview:' . json_encode(['degenlotus','',0,'','']), 'overview2'];
  foreach (['solana','base','bnb'] as $mc) $keys[] = 'swr1:trades:' . json_encode(['degenlotus',$mc,0,'','']);
  foreach ($keys as $mk) {
    $f = cl_cache_dir() . '/' . sha1($mk) . '.json';
    if (is_file($f) && !$hasDegen(json_decode((string)file_get_contents($f), true))) @unlink($f);
  }
  $mk = 'swr1:streamers:' . json_encode(['','',0,'','']);
  $ms = cl_cache_get($mk, 7 * 86400);
  if ($ms && isset($ms['body'])) {
    $mj = json_decode($ms['body'], true);
    if (is_array($mj) && isset($mj['streamers'])) {
      foreach (cl_streamers() as $cur) if ($cur['id'] === 'degenlotus') {
        foreach ($mj['streamers'] as $i => $entry) if (($entry['id'] ?? '') === 'degenlotus') {
          foreach (['chains','wallets','confidence','walletSource','walletEvidence'] as $field) $mj['streamers'][$i][$field] = $cur[$field];
        }
      }
      $ms['body'] = json_encode($mj);
      cl_cache_set($mk,$ms);
    }
  }
  $md = cl_cache_get('overview2-data', 7 * 86400);
  if (is_array($md) && isset($md['degenlotus']) && strpos(json_encode($md['degenlotus']), $mw) === false) {
    unset($md['degenlotus']); cl_cache_set('overview2-data',$md);
  }
  $mk = 'swr1:overview:' . json_encode(['','',0,'','']);
  $mo = cl_cache_get($mk, 7 * 86400);
  if ($mo && isset($mo['body']) && !$hasDegen($mo)) {
    // Prefer the locally rebuilt overview when it is included in the deployment.
    $fresh = cl_cache_get('overview2', 86400);
    if (is_array($fresh) && $hasDegen($fresh)) $mo['body'] = json_encode($fresh);
    else $mo['at'] = 0;
    cl_cache_set($mk,$mo);
  }
  cl_cache_set('migration-degenlotus-wallet1',['at' => time()]);
}

if (cl_cache_get('migration-stage-header18', 365 * 86400) === null) {
  $hk = 'swr1:streamers:' . json_encode(['','',0,'','']);
  $hc = cl_cache_get($hk, 7 * 86400);
  if ($hc) { $hc['at'] = 0; cl_cache_set($hk,$hc); }
  cl_cache_set('migration-stage-header18',['at' => time()]);
}

if (cl_cache_get('migration-spark-streamers1', 365 * 86400) === null) {
  foreach (['streamers', 'overview'] as $sparkAction) {
    $sparkCacheFile = cl_cache_dir() . '/' . sha1('swr1:' . $sparkAction . ':' . json_encode(['','',0,'',''])) . '.json';
    if (is_file($sparkCacheFile)) @unlink($sparkCacheFile);
  }
  cl_cache_set('migration-spark-streamers1', ['at' => time()]);
}

if (cl_cache_get('migration-gmgn-spark-wallets1', 365 * 86400) === null) {
  $gmgnData = cl_cache_get('overview2-data', 365 * 86400);
  $gmgnDelete = function(string $key): void {
    $file = cl_cache_dir() . '/' . sha1($key) . '.json';
    if (is_file($file)) @unlink($file);
  };
  foreach (cl_streamers() as $gs) {
    if ($gs['platform'] !== 'spark' || strpos($gs['walletEvidence'], 'gmgn.ai/profile/') === false) continue;
    if (is_array($gmgnData)) unset($gmgnData[$gs['id']]);
    foreach (['solana','base','bnb'] as $gc) foreach ([0,1] as $gf) $gmgnDelete('swr1:trades:' . json_encode([$gs['id'],$gc,$gf,'','']));
    $gmgnDelete('swr1:overview:' . json_encode([$gs['id'],'',0,'','']));
  }
  if (is_array($gmgnData)) cl_cache_set('overview2-data',$gmgnData);
  foreach (['streamers','overview'] as $ga) $gmgnDelete('swr1:' . $ga . ':' . json_encode(['','',0,'','']));
  $gmgnDelete('overview2');
  cl_cache_set('migration-gmgn-spark-wallets1',['at'=>time()]);
}

if (cl_cache_get('migration-spark-embed1', 365 * 86400) === null) {
  $sparkFile = cl_cache_dir() . '/' . sha1('swr1:streamers:' . json_encode(['','',0,'',''])) . '.json';
  if (is_file($sparkFile)) @unlink($sparkFile);
  cl_cache_set('migration-spark-embed1', ['at' => time()]);
}

if (cl_cache_get('migration-gmgn-spark-wallets2', 365 * 86400) === null) {
  $keys = ['overview2', 'swr1:overview:' . json_encode(['','',0,'','']), 'swr1:streamers:' . json_encode(['','',0,'',''])];
  foreach (cl_streamers() as $gs) if (cl_is_gmgn($gs)) {
    $keys[] = 'swr1:overview:' . json_encode([$gs['id'],'',0,'','']);
    foreach (['solana','base','bnb'] as $gc) $keys[] = 'swr1:trades:' . json_encode([$gs['id'],$gc,0,'','']);
  }
  foreach ($keys as $k) {
    $f = cl_cache_dir() . '/' . sha1($k) . '.json';
    if (is_file($f)) @unlink($f);
  }
  cl_cache_set('migration-gmgn-spark-wallets2',['at'=>time()]);
}

if ($action === 'progress') {
  echo json_encode(['progress' => cl_cache_get('overview-progress', 86400)]);
  exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && $action === 'preload') {
  $want = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
  $list = cl_streamers(); $pick = null;
  foreach ($list as $x) if ($x['id'] === $want) $pick = $x;
  if (!$pick) {
    $snapshot = cl_cache_get('swr1:streamers:' . json_encode(['','',0,'','']), 7 * 86400);
    $j = $snapshot ? json_decode($snapshot['body'], true) : null;
    $candidates = is_array($j) ? ($j['streamers'] ?? []) : $list;
    usort($candidates, fn($a,$b) => [(int)!empty($b['live']), (int)($b['viewers'] ?? 0)] <=> [(int)!empty($a['live']), (int)($a['viewers'] ?? 0)]);
    $first = $candidates[0]['id'] ?? '';
    foreach ($list as $x) if ($x['id'] === $first) $pick = $x;
  }
  if (!$pick) { echo json_encode(['id' => null,'token' => null]); exit; }
  $chain = cl_default_chain($pick, strtolower((string)($_GET['chain'] ?? '')));
  $cached = cl_cached_feed($pick, $chain);
  $data = $cached['data'] ?? [];
  $token = $data['lastBuy'] ?? null;
  if (!$token) foreach ($data['trades'] ?? [] as $t) if (($t['side'] ?? '') === 'buy') { $token = $t; break; }
  if (!$token && !empty($data['trades'])) $token = $data['trades'][0];
  echo json_encode(['id' => $pick['id'], 'chain' => $chain, 'token' => $token]); exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && $action === 'trades' && !empty($_GET['feed'])) {
  $fid = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
  $fchain = strtolower((string)($_GET['chain'] ?? 'solana'));
  if (in_array($fchain, ['solana','base','bnb'], true)) {
    $fs = null; foreach (cl_streamers() as $x) if ($x['id'] === $fid) $fs = $x;
    if ($fs) {
      $cached = cl_cached_feed($fs, $fchain);
      if ($cached !== null) {
        if (time() - $cached['at'] < 12) { echo $cached['body']; exit; }
        cl_finish_response($cached['body']);
        cl_refresh_feed($fs, $fchain);
        exit;
      }
      echo cl_refresh_feed($fs, $fchain); exit;
    }
  }
}

if ($action === 'tokeninfo') {
  try { echo json_encode(cl_token_info()); }
  catch (Throwable $e) { http_response_code(400); echo json_encode(['error' => $e->getMessage()]); }
  exit;
}

// Return a previous response immediately and rebuild it after the connection closes.
$swrTtl = ['streamers' => 45, 'trades' => 12, 'highlights' => 900, 'overview' => 180, 'balances' => 20];
$swrEarly = false;
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && isset($swrTtl[$action])) {
  $sid = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
  $schain = strtolower((string)($_GET['chain'] ?? 'solana'));
  $allowedSwr = true;
  if ($action === 'trades' || ($action !== 'balances' && $sid !== '')) {
    $known = false;
    foreach (cl_streamers() as $ks) if ($ks['id'] === $sid) { $known = true; break; }
    if (!$known) $allowedSwr = false;
  }
  if ($action === 'trades' && !in_array($schain, ['solana','base','bnb'], true)) $allowedSwr = false;
  if ($action === 'balances') {
    $bs = (string)($_GET['sol'] ?? ''); $be = (string)($_GET['evm'] ?? '');
    if (($bs === '' && $be === '') || ($bs !== '' && !preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $bs)) || ($be !== '' && !preg_match('/^0x[a-fA-F0-9]{40}$/', $be))) $allowedSwr = false;
  }
  if ($allowedSwr) {
    $swrKey = 'swr1:' . $action . ':' . json_encode([
      $sid,
      $action === 'trades' ? $schain : '',
      $action === 'trades' ? (!empty($_GET['feed']) ? 1 : 0) : 0,
      $action === 'balances' ? (string)($_GET['sol'] ?? '') : '',
      $action === 'balances' ? strtolower((string)($_GET['evm'] ?? '')) : ''
    ]);
    $prevSwr = cl_cache_get($swrKey, 7 * 86400);
    $freshSwr = $prevSwr !== null && time() - (int)$prevSwr['at'] < $swrTtl[$action];
    if ($freshSwr && in_array($action, ['streamers','highlights'], true)) {
      echo $prevSwr['body']; exit;
    }
    if ($prevSwr !== null && !$freshSwr) {
      $canFinish = function_exists('fastcgi_finish_request') || function_exists('litespeed_finish_request');
      if ($canFinish) {
        $swrEarly = true;
        ignore_user_abort(true);
        echo $prevSwr['body'];
        if (function_exists('fastcgi_finish_request')) fastcgi_finish_request(); else litespeed_finish_request();
      }
    }
    ob_start();
    register_shutdown_function(function () use ($swrKey, $swrEarly, $action) {
      $body = '';
      if (ob_get_level() > 0) $body = (string)ob_get_clean();
      $j = json_decode($body, true);
      $code = http_response_code();
      if ($code >= 200 && $code < 300 && is_array($j) && empty($j['error'])) {
        $pending = $action === 'overview' && !empty($j['pending']);
        if (!$pending) cl_cache_set($swrKey, ['at' => time(), 'body' => $body]);
      }
      if ($action === 'overview') {
        if (!$swrEarly) {
          ignore_user_abort(true);
          echo $body;
        }
        if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
        elseif (function_exists('litespeed_finish_request')) litespeed_finish_request();
        cl_warm_live();
      } elseif (!$swrEarly) echo $body;
    });
  }
}

if ($action === 'streamers') {
  $list = cl_streamers();
  $live = array_merge(cl_live($list), cl_spark_live($list));
  foreach ($list as &$s) {
    $s['live'] = false; $s['viewers'] = null; $s['title'] = null; $s['avatar'] = $s['platform'] === 'spark' ? ($s['avatar'] ?? null) : null; $s['liveChannel'] = null;
    foreach ($s['channels'] as $c) {
      $st = $live[$c['platform'] . ':' . strtolower($c['channel'])] ?? null;
      if (!$st) continue;
      if (!$s['avatar'] && !empty($st['avatar'])) $s['avatar'] = $st['avatar'];
      if ($st['live'] && !$s['live']) { $s['live'] = true; $s['viewers'] = $st['viewers']; $s['title'] = $st['title']; $s['liveChannel'] = $c; $s['startedAt'] = $c['platform'] === 'twitch' ? ($st['lastLive'] ?? null) : ($st['startedAt'] ?? null); }
      if (!empty($st['lastLive'])) $s['lastLive'] = max($s['lastLive'] ?? 0, (int)$st['lastLive']);
    }
  }
  unset($s);
  $sparkBlocked = cl_spark_embed_blocked($list);
  foreach ($list as &$sparkEntry) if ($sparkEntry['platform'] === 'spark') $sparkEntry['sparkEmbedBlocked'] = $sparkBlocked;
  unset($sparkEntry);
  foreach ($list as &$gs) if (cl_is_gmgn($gs)) $gs['defaultChain'] = cl_latest_gmgn_chain($gs) ?? 'bnb';
  unset($gs);
  echo json_encode(['streamers' => $list, 'updated' => time()]);
  exit;
}
if ($action === 'trades') {
  $id = preg_replace('/[^a-z0-9-]/', '', strtolower($_GET['id'] ?? ''));
  $chain = strtolower($_GET['chain'] ?? 'solana');
  $list = cl_streamers(); $s = null;
  foreach ($list as $x) if ($x['id'] === $id) $s = $x;
  if (!$s) { http_response_code(404); echo json_encode(['error' => 'unknown_streamer']); exit; }
  if (!empty($_GET['feed']) && in_array($chain, ['solana','base','bnb'], true)) {
    echo cl_json_tokens(cl_feed_activity($s, $chain)); exit;
  }
  if ($chain === 'solana') {
    $ws = $s['wallets']['solana'];
    if (!$ws) { echo cl_json_tokens(['trades' => [], 'wallets' => [], 'reason' => 'no_wallet']); exit; }
    $all = []; $err = null;
    foreach (array_slice($ws, 0, 3) as $w) { $r = cl_sol_trades($w); $all = array_merge($all, $r['trades']); if (!empty($r['error'])) $err = $r['error']; }
    usort($all, fn($a, $b) => $b['time'] <=> $a['time']);
    echo cl_json_tokens(['trades' => array_slice($all, 0, 30), 'wallets' => $ws, 'chain' => 'solana', 'error' => $err]);
    exit;
  }
  if ($chain === 'base' || $chain === 'bnb') {
    $ws = $s['wallets']['evm'];
    if (!$ws) { echo cl_json_tokens(['trades' => [], 'wallets' => [], 'reason' => 'no_wallet']); exit; }
    $all = []; $err = null; $prov = null;
    if ($chain === 'bnb') cl_bnb_prepare($s);
    $tracked = $chain === 'bnb' && cl_is_gmgn($s) ? $ws : array_slice($ws, 0, 2);
    foreach ($tracked as $w) { $r = cl_evm_trades($chain, $w); $all = array_merge($all, $r['trades']); if (!empty($r['error'])) $err = $r['error']; $prov = $r['provider'] ?? null; }
    usort($all, fn($a, $b) => $b['time'] <=> $a['time']);
    echo cl_json_tokens(['trades' => array_slice($all, 0, 30), 'wallets' => $ws, 'chain' => $chain, 'error' => $err, 'provider' => $prov]);
    exit;
  }
  http_response_code(400); echo json_encode(['error' => 'bad_chain']); exit;
}
if ($action === 'overview') {
  $o = cl_overview();
  if (!empty($_GET['id'])) {
    $id = preg_replace('/[^a-z0-9-]/', '', strtolower($_GET['id']));
    foreach ($o['pnl'] as $row) if ($row['id'] === $id) { echo cl_json_tokens(['stats' => $row, 'updated' => $o['updated']]); exit; }
    foreach (cl_streamers() as $ks) if ($ks['id'] === $id) {
      echo json_encode(['stats' => ['id' => $id, 'status' => 'loading', 'pnl' => null], 'updated' => time()]); exit;
    }
    http_response_code(404); echo json_encode(['error' => 'unknown_streamer']); exit;
  }
  $o = cl_market_data($o);
  echo cl_json_tokens($o); exit;
}
if ($action === 'swap') {
  try { echo json_encode(cl_swap_api()); }
  catch (Throwable $e) { http_response_code(400); echo json_encode(['error' => $e instanceof RuntimeException ? $e->getMessage() : 'Swap request failed']); }
  exit;
}
if ($action === 'balances') {
  $sol = trim($_GET['sol'] ?? '') ?: null; $evm = trim($_GET['evm'] ?? '') ?: null;
  $ck = 'bal:' . $sol . ':' . strtolower((string)$evm);
  $c = cl_cache_get($ck, 20);
  if ($c === null) { $c = ['balances' => cl_balances($sol, $evm), 'updated' => time()]; cl_cache_set($ck, $c); }
  echo json_encode($c); exit;
}
if ($action === 'highlights') {
  $id = isset($_GET['id']) ? preg_replace('/[^a-z0-9-]/', '', strtolower($_GET['id'])) : null;
  echo json_encode(cl_highlights($id ?: null)); exit;
}
http_response_code(400); echo json_encode(['error' => 'bad_action']);
