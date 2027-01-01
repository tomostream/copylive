<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;

final class Helius
{
    public static function unknownSymbol(?string $symbol, string $mint): bool {
      if ($symbol === null || trim($symbol) === '' || $symbol === '?') return true;
      return $symbol === substr($mint, 0, 4) . '..' || $symbol === self::shortMint($mint);
    }
    public static function shortMint(string $mint): string {
      return strlen($mint) > 9 ? substr($mint, 0, 4) . '…' . substr($mint, -4) : $mint;
    }
    public static function tokenClean($v): string {
      return is_string($v) || is_int($v) ? trim(str_replace("\0", '', (string)$v)) : '';
    }
    public static function solTokens(array $mints, bool $cacheOnly = false): array {
      $mints = array_values(array_unique(array_filter($mints))); $out = []; $need = [];
      foreach ($mints as $m) {
        $c = Cache::get('tok:' . $m, 86400);
        if ($c !== null && self::tokenClean($c['symbol'] ?? '') !== '') $out[$m] = $c;
        elseif (!$cacheOnly && Cache::get('tokmiss2:' . $m, 300) === null) $need[] = $m;
      }
      if (!$need) return $out;
      $save = function ($m, $symbol, $name, $icon) use (&$out, &$need) {
        $symbol = self::tokenClean($symbol);
        if ($symbol === '' || isset($out[$m])) return;
        // The requested address must match exactly (EVM addresses are case-insensitive).
        foreach ($need as $n) {
          if ($n === $m || (str_starts_with((string)$n, '0x') && strtolower((string)$n) === strtolower((string)$m))) {
            $v = ['symbol' => $symbol, 'name' => self::tokenClean($name), 'icon' => is_string($icon) && $icon !== '' ? $icon : null];
            $out[$n] = $v; Cache::set('tok:' . $n, $v); return;
          }
        }
      };
      $missing = function () use (&$need, &$out) { return array_values(array_filter($need, fn($m) => !isset($out[$m]))); };
      $reqs = [];
      $sol = array_values(array_filter($need, fn($m) => !str_starts_with((string)$m, '0x')));
      foreach (array_chunk($sol, 50) as $i => $chunk) $reqs[$i] = ['url' => 'https://lite-api.jup.ag/tokens/v2/search?query=' . rawurlencode(implode(',', $chunk))];
      if ($reqs) foreach (Http::multi($reqs, 6) as $body) {
        $arr = $body ? json_decode($body, true) : null;
        if (!is_array($arr)) continue;
        foreach ($arr as $t) if (is_array($t) && !empty($t['id'])) $save($t['id'], $t['symbol'] ?? null, $t['name'] ?? null, $t['icon'] ?? null);
      }
      $reqs = [];
      foreach (array_chunk($missing(), 30) as $i => $chunk) $reqs[$i] = ['url' => 'https://api.dexscreener.com/latest/dex/tokens/' . implode(',', array_map('rawurlencode', $chunk))];
      if ($reqs) foreach (Http::multi($reqs, 6) as $body) {
        $j = $body ? json_decode($body, true) : null;
        foreach (($j['pairs'] ?? []) ?: [] as $pair) {
          foreach (['baseToken', 'quoteToken'] as $side) {
            $t = $pair[$side] ?? null;
            if (!is_array($t) || empty($t['address'])) continue;
            $save($t['address'], $t['symbol'] ?? null, $t['name'] ?? null, $side === 'baseToken' ? ($pair['info']['imageUrl'] ?? null) : null);
          }
        }
      }
      $key = Config::keys()['helius'];
      $left = array_values(array_filter($missing(), fn($m) => !str_starts_with((string)$m, '0x')));
      $reqs = [];
      if ($key !== '') foreach (array_chunk($left, 100) as $i => $chunk) $reqs[$i] = [
        'url' => 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($key),
        'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'getAssetBatch', 'params' => ['ids' => $chunk]],
      ];
      if ($reqs) foreach (Http::multi($reqs, 6) as $body) {
        $j = $body ? json_decode($body, true) : null;
        foreach (($j['result'] ?? []) ?: [] as $t) {
          if (!is_array($t) || empty($t['id'])) continue;
          $md = $t['content']['metadata'] ?? [];
          $symbol = self::tokenClean($md['symbol'] ?? '') ?: self::tokenClean($t['token_info']['symbol'] ?? '');
          $save($t['id'], $symbol, $md['name'] ?? null, $t['content']['links']['image'] ?? null);
        }
      }
      foreach ($missing() as $m) Cache::set('tokmiss2:' . $m, ['missing' => true]);
      return $out;
    }

    // Refresh token labels even when the trade or overview itself comes from cache.
    public static function enrichTokens(array $data): array {
      $need = [];
      $collect = function ($v) use (&$collect, &$need) {
        if (!is_array($v)) return;
        if (isset($v['mint']) && is_string($v['mint']) && array_key_exists('symbol', $v) && $v['mint'] !== 'native') {
          if (self::unknownSymbol(isset($v['symbol']) ? (string)$v['symbol'] : null, $v['mint'])) $need[] = $v['mint'];
        }
        foreach ($v as $x) if (is_array($x)) $collect($x);
      };
      $collect($data);
      if (!$need) return $data;
      $meta = self::solTokens(array_values(array_unique($need)));
      $apply = function ($v) use (&$apply, $meta) {
        if (isset($v['mint']) && is_string($v['mint']) && array_key_exists('symbol', $v) && $v['mint'] !== 'native') {
          if (self::unknownSymbol(isset($v['symbol']) ? (string)$v['symbol'] : null, $v['mint'])) {
            $m = $meta[$v['mint']] ?? null;
            if ($m) {
              $v['symbol'] = $m['symbol']; $v['icon'] = $m['icon'] ?? ($v['icon'] ?? null);
              if (array_key_exists('tokenName', $v)) $v['tokenName'] = $m['name'] ?? null;
              unset($v['unknownSymbol']);
            } else {
              $v['symbol'] = self::shortMint($v['mint']); $v['unknownSymbol'] = true;
            }
          }
        }
        foreach ($v as $k => $x) if (is_array($x)) $v[$k] = $apply($x);
        return $v;
      };
      return $apply($data);
    }

    public static function jsonTokens(array $data): string { return (string)json_encode(self::enrichTokens($data)); }


    public static function solTrades(string $wallet, ?array $historyPage = null): array {
      $key = Config::keys()['helius'];
      if ($key === '') return ['trades' => [], 'error' => 'feed_unavailable'];
      $ck = 'sol3:' . $wallet;
      $c = $historyPage === null ? Cache::get($ck, !empty($GLOBALS['cl_fast']) ? 300 : 20) : null; if ($c !== null && empty($c['error'])) return $c;
      $url = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($wallet) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP';
      if ($historyPage !== null) $r = $historyPage['body'];
      else if (array_key_exists($wallet, $GLOBALS['cl_pre'] ?? [])) { $r = $GLOBALS['cl_pre'][$wallet]; unset($GLOBALS['cl_pre'][$wallet]); }
      else $r = Http::request($url, null, [], 20, true);
      $txs = $r ? json_decode($r, true) : null;
      if (!is_array($txs) || isset($txs['error'])) {
        // Helius returns an error object when no SWAP is found inside its search window.
        $res = ['trades' => [], 'checked' => 0, 'next' => null, 'oldest' => null];
        if (is_array($txs) && isset($txs['error']) && is_string($txs['error']) && preg_match('/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/', $txs['error'], $m)) $res['next'] = $m[1];
        if ($r === null && $txs === null) $res['error'] = 'feed_unavailable';
        if ($historyPage === null) Cache::set($ck, $res);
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
      $meta = self::solTokens(array_column($trades, 'mint'), !empty($GLOBALS['cl_fast']) || $historyPage !== null);
      foreach ($trades as &$tr) { $m = $meta[$tr['mint']] ?? null; $tr['symbol'] = $m['symbol'] ?? (substr($tr['mint'], 0, 4) . '..'); $tr['icon'] = $m['icon'] ?? null; $tr['tokenName'] = $m['name'] ?? null; }
      unset($tr);
      $res = ['trades' => array_slice($trades, 0, 100), 'checked' => $checked, 'unsigned' => $unsigned + $notPayer, 'next' => $next, 'oldest' => $oldest];
      if ($historyPage !== null) return $res;
      Cache::set($ck, $res);
      return $res;
    }

}
