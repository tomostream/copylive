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


    /** Find swaps via the wallet's token accounts (skips spam that only references the wallet address). */
    public static function solTokenAccountSwaps(string $wallet): array {
      $key = Config::keys()['helius'];
      if ($key === '') return [];
      $rpc = 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($key);
      $reqs = [];
      foreach (['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'] as $i => $prog) {
        $reqs[$i] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'getTokenAccountsByOwner', 'params' => [$wallet, ['programId' => $prog], ['encoding' => 'jsonParsed']]]];
      }
      $accounts = [];
      foreach (Http::multi($reqs, 10) as $body) {
        $j = $body ? json_decode($body, true) : null;
        foreach (($j['result']['value'] ?? []) as $a) {
          $amt = (float)($a['account']['data']['parsed']['info']['tokenAmount']['uiAmount'] ?? 0);
          $accounts[$a['pubkey']] = $amt;
        }
      }
      if (!$accounts) return [];
      // Accounts still holding tokens first, then the rest; cap to keep the lookup fast.
      arsort($accounts);
      $accounts = array_slice(array_keys($accounts), 0, 60);
      $sreqs = [];
      foreach ($accounts as $i => $acc) $sreqs[$i] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'getSignaturesForAddress', 'params' => [$acc, ['limit' => 10]]]];
      $sigs = [];
      foreach (Http::multi($sreqs, 12) as $body) {
        $j = $body ? json_decode((string)$body, true) : null;
        foreach (($j['result'] ?? []) as $sg) if (empty($sg['err']) && !empty($sg['signature'])) $sigs[$sg['signature']] = (int)($sg['blockTime'] ?? 0);
      }
      if (!$sigs) return [];
      arsort($sigs);
      $sigs = array_slice(array_keys($sigs), 0, 100);
      $body = Http::request('https://api.helius.xyz/v0/transactions?api-key=' . rawurlencode($key), ['transactions' => $sigs], [], 20);
      $txs = $body ? json_decode($body, true) : null;
      if (!is_array($txs)) return [];
      $trades = [];
      foreach ($txs as $t) {
        if (!is_array($t) || !empty($t['transactionError'])) continue;
        $delta = []; $native = 0;
        foreach ($t['accountData'] ?? [] as $a) {
          if (($a['account'] ?? '') === $wallet) $native += (int)($a['nativeBalanceChange'] ?? 0);
          foreach ($a['tokenBalanceChanges'] ?? [] as $tb) {
            if (($tb['userAccount'] ?? '') !== $wallet) continue;
            $ra = $tb['rawTokenAmount'] ?? [];
            $delta[$tb['mint']] = ($delta[$tb['mint']] ?? 0) + ((float)($ra['tokenAmount'] ?? 0)) / pow(10, (int)($ra['decimals'] ?? 0));
          }
        }
        $solDelta = $native / 1e9;
        if (abs($solDelta) > 0.0005) $delta[CL_SOL] = ($delta[CL_SOL] ?? 0) + $solDelta + ((($t['feePayer'] ?? '') === $wallet) ? ((int)($t['fee'] ?? 0)) / 1e9 : 0);
        $ins = []; $outs = [];
        foreach ($delta as $m => $v) { if ($v > 0) $ins[$m] = $v; elseif ($v < 0) $outs[$m] = -$v; }
        if (!$ins || !$outs) continue;
        $nqIn = array_filter($ins, fn($m) => !isset(CL_QUOTES_SOL[$m]), ARRAY_FILTER_USE_KEY);
        $nqOut = array_filter($outs, fn($m) => !isset(CL_QUOTES_SOL[$m]), ARRAY_FILTER_USE_KEY);
        if ($nqIn && !$nqOut) { $side = 'buy'; $mint = array_key_first($nqIn); $amt = $nqIn[$mint]; $qMint = array_key_first($outs); $qAmt = $outs[$qMint]; }
        elseif ($nqOut && !$nqIn) { $side = 'sell'; $mint = array_key_first($nqOut); $amt = $nqOut[$mint]; $qMint = array_key_first($ins); $qAmt = $ins[$qMint]; }
        elseif ($nqIn && $nqOut) { $side = 'swap'; $mint = array_key_first($nqIn); $amt = $nqIn[$mint]; $qMint = array_key_first($nqOut); $qAmt = $nqOut[$qMint]; }
        elseif (!$nqIn && !$nqOut) { $side = 'swap'; $mint = array_key_first($ins); $amt = $ins[$mint]; $qMint = array_key_first($outs); $qAmt = $outs[$qMint]; }
        else continue;
        // Plain transfers of a token plus unrelated SOL movement are not swaps: require a quote asset on the other side.
        if (($t['type'] ?? '') !== 'SWAP' && !isset(CL_QUOTES_SOL[$qMint]) && !isset(CL_QUOTES_SOL[$mint])) continue;
        $trades[] = [
          'chain' => 'solana', 'side' => $side, 'mint' => $mint, 'amount' => $amt,
          'quoteSymbol' => CL_QUOTES_SOL[$qMint][0] ?? null, 'quoteAmount' => $qAmt, 'quoteMint' => $qMint,
          'time' => (int)$t['timestamp'], 'tx' => $t['signature'], 'txUrl' => 'https://solscan.io/tx/' . $t['signature'],
          'source' => $t['source'] ?? null, 'wallet' => $wallet, 'signed' => (($t['feePayer'] ?? '') === $wallet), 'involved' => true,
        ];
      }
      $meta = self::solTokens(array_column($trades, 'mint'));
      foreach ($trades as &$tr) { $m = $meta[$tr['mint']] ?? null; $tr['symbol'] = $m['symbol'] ?? (substr($tr['mint'], 0, 4) . '..'); $tr['icon'] = $m['icon'] ?? null; $tr['tokenName'] = $m['name'] ?? null; }
      unset($tr);
      usort($trades, static fn(array $a, array $b): int => $b['time'] <=> $a['time']);
      return $trades;
    }

    /** Collect SWAP pages past Helius 404 search-window hints. Returns a merged list of txs (or the last error payload). */
    public static function solSwapPages(string $wallet, string $key, ?string $firstBody, mixed $first): mixed {
      $hint = static function (mixed $j): ?string {
        if (is_array($j) && isset($j['error']) && is_string($j['error']) && preg_match('/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/', $j['error'], $m)) return $m[1];
        return null;
      };
      $isList = static fn(mixed $j): bool => is_array($j) && !isset($j['error']);
      $cursorKey = 'solswapcur:' . $wallet;
      $before = null;
      $acc = [];
      if ($isList($first)) {
        if (count($first) > 0) return $first;
        return $first;
      }
      $before = $hint($first);
      if ($before === null) return $first;
      // Resume from the cached deep cursor when the newest window is still spam.
      $saved = Cache::get($cursorKey, 6 * 3600);
      $pages = 0;
      $maxPages = !empty($GLOBALS['cl_fast']) ? 6 : 15;
      $deadline = microtime(true) + (!empty($GLOBALS['cl_fast']) ? 6 : 14);
      $last = $first;
      while ($before !== null && $pages < $maxPages && microtime(true) < $deadline) {
        $pages++;
        $u = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($wallet) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP&before=' . rawurlencode($before);
        $body = Http::request($u, null, [], 8, true);
        $j = $body ? json_decode($body, true) : null;
        $last = $j;
        if ($isList($j)) {
          foreach ($j as $t) if (is_array($t)) $acc[] = $t;
          if (count($j) === 0) break;
          $before = $j[count($j) - 1]['signature'] ?? null;
          // Enough swaps found, or we already went back far enough.
          if (count($acc) >= 20) break;
          $oldest = (int)($j[count($j) - 1]['timestamp'] ?? 0);
          if ($oldest && $oldest < time() - 7 * 86400) break;
          continue;
        }
        $before = $hint($j);
      }
      if ($before !== null) Cache::set($cursorKey, ['before' => $before]);
      if ($acc) return $acc;
      return is_array($last) ? $last : $first;
    }

    public static function solTrades(string $wallet, ?array $historyPage = null): array {
      $key = Config::keys()['helius'];
      if ($key === '') return ['trades' => [], 'error' => 'feed_unavailable'];
      $ck = 'sol3:' . $wallet;
      $c = $historyPage === null ? Cache::get($ck, !empty($GLOBALS['cl_fast']) ? 300 : 20) : null; if ($c !== null && empty($c['error'])) return $c;
      $url = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($wallet) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP';
      // Helius labels some routed swaps (FLASHX, pump.fun, PumpSwap) as TRANSFER or UNKNOWN.
      // Fetch unfiltered transactions too and classify them by the wallet's balance changes.
      $rawUrl = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($wallet) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100';
      $raw = null;
      if ($historyPage !== null) $r = $historyPage['body'];
      else if (array_key_exists($wallet, $GLOBALS['cl_pre'] ?? [])) {
        $r = $GLOBALS['cl_pre'][$wallet]; unset($GLOBALS['cl_pre'][$wallet]);
        $raw = Http::request($rawUrl, null, [], 8, true);
      } else {
        $both = Http::multi([
          'swap' => ['url' => $url, 'keep404' => true],
          'raw' => ['url' => $rawUrl],
        ], 12);
        $r = $both['swap'] ?? null;
        $raw = $both['raw'] ?? null;
        if ($r === null && $raw === null) $r = Http::request($url, null, [], 12, true);
      }
      $txs = $r ? json_decode($r, true) : null;
      if ($historyPage === null) {
        // Spam-flooded wallets: Helius answers 404 "Failed to find events within the search period" with a
        // before-signature hint. Follow the hint (bounded pages, cached cursor) until swaps are found.
        $txs = self::solSwapPages($wallet, $key, $r, $txs);
      }
      $rawTxs = $raw ? json_decode($raw, true) : null;
      $historyCursor = null;
      if (is_array($rawTxs) && !isset($rawTxs['error']) && $rawTxs) {
        $primary = is_array($txs) && !isset($txs['error']) ? array_values($txs) : [];
        if ($primary) {
          $last = $primary[count($primary) - 1];
          $historyCursor = ['next' => $last['signature'] ?? null, 'oldest' => isset($last['timestamp']) ? (int)$last['timestamp'] : null];
        } elseif (is_array($txs) && isset($txs['error']) && is_string($txs['error']) && preg_match('/before-signature.*?([1-9A-HJ-NP-Za-km-z]{64,90})/', $txs['error'], $hm)) {
          $historyCursor = ['next' => $hm[1], 'oldest' => null];
        }
        $bySig = [];
        foreach (array_merge($primary, $rawTxs) as $t) {
          if (is_array($t) && !empty($t['signature']) && !isset($bySig[$t['signature']])) $bySig[$t['signature']] = $t;
        }
        $txs = array_values($bySig);
        usort($txs, static fn(array $a, array $b): int => ((int)($b['timestamp'] ?? 0)) <=> ((int)($a['timestamp'] ?? 0)));
        if ($historyCursor === null && $txs) {
          $last = $txs[count($txs) - 1];
          $historyCursor = ['next' => $last['signature'] ?? null, 'oldest' => (int)($last['timestamp'] ?? 0)];
        }
      }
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
        if (!is_array($t) || !empty($t['transactionError'])) continue;
        if (($t['type'] ?? '') !== 'SWAP' && ($t['feePayer'] ?? '') !== $wallet) continue;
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
        elseif ($ins && $outs && !$nonQuoteIn && !$nonQuoteOut) { $side = 'swap'; $mint = array_key_first($ins); $amt = $ins[$mint]; $qMint = array_key_first($outs); $qAmt = $outs[$qMint]; }
        else continue;
        // A mislabeled swap must exchange a token against SOL or a quote asset.
        if (($t['type'] ?? '') !== 'SWAP' && (!in_array($side, ['buy', 'sell'], true) || !isset(CL_QUOTES_SOL[$qMint]))) continue;
        $trades[] = [
          'chain' => 'solana', 'side' => $side, 'mint' => $mint, 'amount' => $amt,
          'quoteSymbol' => CL_QUOTES_SOL[$qMint][0] ?? null, 'quoteAmount' => $qAmt, 'quoteMint' => $qMint,
          'time' => (int)$t['timestamp'], 'tx' => $t['signature'], 'txUrl' => 'https://solscan.io/tx/' . $t['signature'],
          'source' => $t['source'] ?? null, 'wallet' => $wallet, 'signed' => (($t['feePayer'] ?? '') === $wallet),
          'involved' => !empty($delta),
        ];
      }
      // Only swaps signed (fee-paid) by the wallet itself count. Wallets that merely appear in other
      // people's swaps (tracker labels that are not the trader's own wallet) produce no trades.
      // Swaps whose fee is paid by a relayer/sponsor still count when the wallet's own balances changed
      // (gasless trading). Only swaps where the wallet neither signed nor had balance changes are dropped.
      $unsigned = 0;
      $trades = array_values(array_filter($trades, function ($tr) use (&$unsigned) { if (!empty($tr['signed']) || !empty($tr['involved'])) return true; $unsigned++; return false; }));
      $seen = []; $dedup = [];
      foreach ($trades as $tr) { $k = $tr['tx'] . '|' . $tr['side'] . '|' . $tr['mint']; if (isset($seen[$k])) continue; $seen[$k] = true; $dedup[] = $tr; }
      $trades = $dedup;
      $lastTx = end($txs);
      $next = $lastTx && !empty($lastTx['signature']) ? $lastTx['signature'] : null;
      $oldest = $lastTx && isset($lastTx['timestamp']) ? (int)$lastTx['timestamp'] : null;
      if ($historyCursor !== null) { $next = $historyCursor['next']; $oldest = $historyCursor['oldest']; }
      usort($trades, static fn(array $a, array $b): int => $b['time'] <=> $a['time']);
      $meta = self::solTokens(array_column($trades, 'mint'), !empty($GLOBALS['cl_fast']) || $historyPage !== null);
      foreach ($trades as &$tr) { $m = $meta[$tr['mint']] ?? null; $tr['symbol'] = $m['symbol'] ?? (substr($tr['mint'], 0, 4) . '..'); $tr['icon'] = $m['icon'] ?? null; $tr['tokenName'] = $m['name'] ?? null; }
      unset($tr);
      $res = ['trades' => array_slice($trades, 0, 100), 'checked' => $checked, 'unsigned' => $unsigned + $notPayer, 'next' => $next, 'oldest' => $oldest];
      if ($historyPage !== null) return $res;
      $newest = 0;
      foreach ($res['trades'] as $tr) $newest = max($newest, (int)$tr['time']);
      if ($newest < time() - 1800 && empty($GLOBALS['cl_fast'])) {
        // Some trading apps (limit orders, route programs) produce swaps Helius labels TRANSFER/UNKNOWN,
        // and address-poisoning spam can bury them. Recover them from the wallet's token accounts.
        $extra = Cache::get('solacct:' . $wallet, 1800);
        if (!is_array($extra)) {
          $extra = array_values(array_filter(self::solTokenAccountSwaps($wallet), static fn(array $x): bool => !empty($x['signed'])));
          Cache::set('solacct:' . $wallet, $extra);
        }
        if ($extra) {
          $res['trades'] = array_slice(Prices::mergeTrades($res['trades'], $extra), 0, 100);
          usort($res['trades'], static fn(array $a, array $b): int => $b['time'] <=> $a['time']);
        }
      }
      Cache::set($ck, $res);
      return $res;
    }

}
