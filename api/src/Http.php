<?php

declare(strict_types=1);

namespace CopyLive\Api;

final class Http
{
    public static function request(string $url, ?array $post = null, array $headers = [], int $timeout = 12, bool $keepErrors = false): ?string {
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
    public static function multi(array $reqs, int $timeout = 12): array {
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
    public static function rpc(string $url, string $method, array $params) {
      $r = self::request($url, ['jsonrpc' => '2.0', 'id' => 1, 'method' => $method, 'params' => $params]);
      if ($r === null) return null;
      $j = json_decode($r, true);
      return $j['result'] ?? null;
    }

    public static function safeUrl($u): ?string {
      if (!is_string($u)) return null;
      $u = trim($u);
      if (!preg_match('~^https?://~i', $u) || !filter_var($u, FILTER_VALIDATE_URL)) return null;
      return $u;
    }
}
