<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Http;
use RuntimeException;

final class TokenInfo
{
    public static function fetch(): array {
      $chain = strtolower((string)($_GET['chain'] ?? ''));
      $mint = (string)($_GET['token'] ?? '');
      if (!in_array($chain, ['solana','base','bnb'], true)) throw new RuntimeException('Invalid chain');
      $valid = $chain === 'solana' ? preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $mint) : preg_match('/^0x[a-fA-F0-9]{40}$/', $mint);
      if (!$valid) throw new RuntimeException('Invalid token');
      $ck = 'token-info1:' . $chain . ':' . ($chain === 'solana' ? $mint : strtolower($mint));
      $c = Cache::get($ck, 60);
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
      $res = Http::multi($reqs, 6);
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
      $add = function ($k,$u) use (&$links) { $safe = Http::safeUrl($u); if ($safe && empty($links[$k])) $links[$k] = $safe; };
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
        $key = Config::keys()['helius'];
        if ($key !== '') {
          $a = Http::request('https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($key), ['jsonrpc' => '2.0','id' => 'token','method' => 'getAsset','params' => ['id' => $mint]], [], 5);
          $a = $a ? json_decode($a, true) : null;
          $meta = $a['result']['content'] ?? [];
          $ext = $meta['links'] ?? [];
          $add('website',$ext['external_url'] ?? null);
          $uri = Http::safeUrl($meta['json_uri'] ?? null);
          if ($uri) {
            $host = strtolower((string)parse_url($uri, PHP_URL_HOST));
            if (preg_match('/(^|\.)(ipfs\.io|pinata\.cloud|pump\.fun|cloudflare-ipfs\.com|arweave\.net|dweb\.link)$/', $host)) {
              $m = Http::request($uri, null, [], 4); $m = $m ? json_decode($m,true) : null;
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
        'dexUrl' => Http::safeUrl($best['url'] ?? null)
      ];
      if ($best || $pump || $jup) Cache::set($ck,$out);
      elseif (($old = Cache::get($ck, 86400)) !== null) return $old;
      return $out;
    }
}
