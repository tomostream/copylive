<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;
use CopyLive\Api\Streamers;

final class Prices
{
    public static function nativePrices(): array {
      $c = Cache::get('prices', 300); if ($c !== null) return $c;
      $out = ['SOL' => null, 'ETH' => null, 'BNB' => null];
      $r = Http::request('https://api.coingecko.com/api/v3/simple/price?ids=solana,ethereum,binancecoin&vs_currencies=usd', null, [], 10);
      $j = $r ? json_decode($r, true) : null;
      if (is_array($j)) { $out['SOL'] = $j['solana']['usd'] ?? null; $out['ETH'] = $j['ethereum']['usd'] ?? null; $out['BNB'] = $j['binancecoin']['usd'] ?? null; }
      if ($out['SOL'] === null) {
        $r = Http::request('https://lite-api.jup.ag/price/v3?ids=' . CL_SOL . ',0x4200000000000000000000000000000000000006', null, [], 10);
        $j = $r ? json_decode($r, true) : null;
        if (is_array($j)) { $out['SOL'] = $j[CL_SOL]['usdPrice'] ?? null; $out['ETH'] = $j['0x4200000000000000000000000000000000000006']['usdPrice'] ?? null; }
      }
      if ($out['SOL'] !== null) Cache::set('prices', $out);
      return $out;
    }
    public static function quoteUsd(?string $sym, array $px): ?float {
      if ($sym === null) return null;
      $s = strtoupper($sym);
      if (in_array($s, ['USDC', 'USDT', 'USDBC', 'BUSD', 'USD1'])) return 1.0;
      if ($s === 'SOL' || $s === 'WSOL') return $px['SOL'] !== null ? (float)$px['SOL'] : null;
      if ($s === 'ETH' || $s === 'WETH') return $px['ETH'] !== null ? (float)$px['ETH'] : null;
      if ($s === 'BNB' || $s === 'WBNB') return $px['BNB'] !== null ? (float)$px['BNB'] : null;
      return null;
    }
    // Realized PnL (average cost) over swaps in the window. Returns null when it cannot be computed reliably.
    public static function realized(array $trades, int $since, array $px): array {
      usort($trades, fn($a, $b) => $a['time'] <=> $b['time']);
      $pos = []; $pnl = 0.0; $unknown = false; $n24 = 0; $last = null; $counts = [];
      foreach ($trades as $t) {
        $k = $t['chain'] . ':' . strtolower($t['mint']);
        $inWin = $t['time'] >= $since;
        if ($inWin) { $n24++; $last = max($last ?? 0, $t['time']); $counts[$k] = ($counts[$k] ?? 0) + 1; }
        $q = self::quoteUsd($t['quoteSymbol'] ?? null, $px);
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

    public static function streamerTradesAll(array $s): array {
      Evm::bnbPrepare($s);
      $all = []; $has = false; $unsigned = 0; $ok = 0; $bad = 0;
      $add = function ($r) use (&$all, &$ok, &$bad) { $all = array_merge($all, $r['trades']); if (!empty($r['error'])) $bad++; else $ok++; };
      foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) { $has = true; $r = Helius::solTrades($w); $add($r); $unsigned += (int)($r['unsigned'] ?? 0); }
      foreach ($s['wallets']['evm'] as $wi => $w) foreach (['base', 'bnb'] as $c) {
        if ($wi >= 4) continue;
        $has = true;
        $r = Evm::trades($c, $w);
        if ($c === 'bnb' && ($r['provider'] ?? '') === 'skipped') continue;
        $add($r);
      }
      $seen = []; $ded = [];
      foreach ($all as $t) { $k = $t['chain'] . $t['tx'] . $t['mint'] . $t['side']; if (isset($seen[$k])) continue; $seen[$k] = true; $ded[] = $t; }
      return ['trades' => $ded, 'error' => $bad > 0 && $ok === 0, 'hasWallet' => $has, 'unsignedOnly' => !$ded && $unsigned > 0];
    }
    public static function mergeTrades(array $a, array $b): array {
      $seen = []; $out = [];
      foreach (array_merge($a, $b) as $t) {
        $k = $t['chain'] . '|' . $t['tx'] . '|' . $t['mint'] . '|' . $t['side'];
        if (isset($seen[$k])) continue;
        $seen[$k] = true; $out[] = $t;
      }
      return $out;
    }
    public static function historyInit(array &$hist, array $s): void {
      $since = time() - 30 * 86400;
      foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
        $c = Cache::get('sol3:' . $w, 86400);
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
    public static function historyPending(array $hist): int {
      $n = 0; foreach ($hist as $h) if (empty($h['done'])) $n++;
      return $n;
    }
    public static function historyStep(array &$hist, float $t0): void {
      $key = Config::keys()['helius'];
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
        $bodies = Http::multi($reqs, 18);
        foreach ($bodies as $w => $body) {
          $id = 'sol:' . $w; $h = $hist[$id];
          if ($body === null) {
            $h['fails']++;
            if ($h['fails'] >= 2) $h['done'] = true;
          } else {
            $r = Helius::solTrades((string)$w, ['body' => $body]);
            $h['trades'] = self::mergeTrades($h['trades'], $r['trades']);
            $h['pages']++;
            $next = $r['next'] ?? null;
            if (!$next || $next === $h['next'] || $h['pages'] >= 4 || (!empty($r['oldest']) && $r['oldest'] < $since)) $h['done'] = true;
            $h['next'] = $next;
          }
          $hist[$id] = $h;
        }
        Cache::set('history3', $hist);
      } while (microtime(true) - $t0 < 10);
    }
    public static function tok(array $t): array {
      return ['chain' => $t['chain'], 'mint' => $t['mint'], 'symbol' => $t['symbol'] ?? null, 'icon' => $t['icon'] ?? null];
    }
    public static function tradeUsd(array $t, array $px): ?float {
      $q = self::quoteUsd($t['quoteSymbol'] ?? null, $px);
      return $q !== null && isset($t['quoteAmount']) ? abs((float)$t['quoteAmount']) * $q : null;
    }
    public static function windowStats(array $trades, int $since, array $px): array {
      usort($trades, fn($a, $b) => $a['time'] <=> $b['time']);
      $pos = []; $pnl = 0.0; $volume = 0.0; $n = 0; $wins = 0; $closed = 0; $unpriced = 0; $unknown = 0; $best = null; $top = [];
      foreach ($trades as $t) {
        $k = $t['chain'] . ':' . strtolower($t['mint']);
        $in = $t['time'] >= $since;
        $usd = self::tradeUsd($t, $px);
        $amt = (float)$t['amount'];
        if ($in) {
          $n++;
          if ($usd !== null) $volume += $usd; else $unpriced++;
          if (!isset($top[$k])) { $top[$k] = self::tok($t); $top[$k]['trades'] = 0; $top[$k]['volume'] = 0.0; }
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
                $best = self::tok($t); $best['pnl'] = round($gain, 2);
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
    public static function marketData(array $o): array {
      $sets = ['trending'];
      $all = [];
      $collect = function ($list) use (&$all) {
        foreach ($list as $t) if (in_array($t['chain'], ['solana','base','bnb'], true)) $all[$t['chain'] . '|' . $t['mint']] = [$t['chain'], $t['mint']];
      };
      $collect($o['trending'] ?? []);
      foreach ($o['trendingWindows'] ?? [] as $l) $collect($l);
      $market = []; $need = [];
      foreach ($all as $k => [$c, $m]) {
        $v = Cache::get('market:' . $k, 60);
        if ($v !== null) $market[$k] = $v;
        else $need[$c][] = $m;
      }
      $reqs = []; $groups = [];
      foreach ($need as $c => $mints) foreach (array_chunk($mints, 30) as $chunk) {
        $i = count($reqs); $groups[$i] = [$c, $chunk];
        $dex = $c === 'bnb' ? 'bsc' : $c;
        $reqs[$i] = ['url' => 'https://api.dexscreener.com/tokens/v1/' . $dex . '/' . implode(',', array_map('rawurlencode', $chunk))];
      }
      if ($reqs) foreach (Http::multi($reqs, 6) as $i => $body) {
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
            $market[$k] = $v; Cache::set('market:' . $k, $v);
          } elseif (($old = Cache::get('market:' . $k, 3600)) !== null) {
            $market[$k] = $old;
          } else {
            $v = ['price' => null, 'change24h' => null, 'marketCap' => null, 'liquidity' => null];
            $market[$k] = $v; Cache::set('market:' . $k, $v);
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

    public static function feedActivity(array $s, string $chain): array {
      if (Streamers::isGmgn($s)) foreach ($s['wallets']['evm'] as $w) $GLOBALS['cl_bnb_wallets'][strtolower($w)] = true;
      @set_time_limit(90);
      if ($chain === 'bnb') Evm::bnbPrepare($s);
      $t0 = microtime(true);
      $wallets = $chain === 'solana' ? $s['wallets']['solana'] : $s['wallets']['evm'];
      $sources = [];
      if ($s['wallets']['solana']) foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) $sources[] = ['solana', $w];
      foreach ($s['wallets']['evm'] as $wi => $w) foreach (['base','bnb'] as $c) {
        if ($wi < 4) $sources[] = [$c, $w];
      }
      if (!$sources) return ['trades' => [], 'wallets' => [], 'reason' => 'no_wallet', 'chain' => $chain];
      $order = array_merge(
        array_values(array_filter($sources, fn($x) => $x[0] === $chain)),
        array_values(array_filter($sources, fn($x) => $x[0] !== $chain))
      );
      $hist = Cache::get('history3', 7 * 86400) ?? [];
      $data = Cache::get('overview2-data', 86400) ?? [];
      $saved = $data[$s['id']]['trades'] ?? [];
      $buys = fn($arr) => array_values(array_filter($arr, fn($t) => $t['side'] === 'buy'));
      $selected = []; $other = []; $fallbacks = []; $errors = 0; $calls = 0; $loaded = [];
      $gather = function ($src) use (&$loaded, &$errors, &$calls, $hist, $saved) {
        [$c,$w] = $src; $k = $c . ':' . $w;
        if (isset($loaded[$k])) return $loaded[$k];
        $calls++;
        $r = $c === 'solana' ? Helius::solTrades($w) : Evm::trades($c, $w);
        if (!empty($r['error'])) $errors++;
        $all = $r['trades'];
        if ($c === 'solana' && isset($hist['sol:' . $w])) $all = self::mergeTrades($all, $hist['sol:' . $w]['trades']);
        $mine = array_values(array_filter($saved, fn($t) => $t['chain'] === $c && strtolower($t['wallet'] ?? '') === strtolower($w)));
        $all = self::mergeTrades($all, $mine);
        return $loaded[$k] = $all;
      };
      foreach ($order as $src) if ($src[0] === $chain) $selected = self::mergeTrades($selected, $gather($src));
      $selectedBuys = $buys($selected);
      if (count($selectedBuys) < 3) {
        // Use cached history and then other chains before fetching older pages.
        foreach ($order as $src) {
          if ($src[0] === $chain) continue;
          if (count($buys($other)) >= 3 && count($selectedBuys) === 0) break;
          $other = self::mergeTrades($other, $gather($src));
        }
      }
      $combined = self::mergeTrades($selected, $other);
      if (count($buys($combined)) < 3) {
        $ck = 'feed-deep:' . sha1(json_encode([$s['id'], $s['wallets']]));
        $deep = Cache::get($ck, 600);
        if ($deep === null) {
          $deep = ['trades' => [], 'error' => false];
          foreach ($order as [$c,$w]) {
            if (count($buys(self::mergeTrades($combined, $deep['trades']))) >= 3 || microtime(true) - $t0 > 45) break;
            if ($c === 'solana') {
              $key = Config::keys()['helius']; if ($key === '') continue;
              $first = Cache::get('sol3:' . $w, 86400) ?? [];
              $next = $hist['sol:' . $w]['next'] ?? ($first['next'] ?? null);
              if (!$next) continue;
              $cursor = $next;
              // Continue from the oldest cached history page when available, otherwise start after the latest page.
              for ($page = 0; $page < 6 && $cursor && microtime(true) - $t0 < 45; $page++) {
                $pk = 'feed-page:sol:' . $w . ':' . $cursor;
                $pr = Cache::get($pk, 86400);
                if ($pr === null) {
                  $url = 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP&before-signature=' . rawurlencode($cursor);
                  $body = Http::request($url, null, [], 15, true);
                  if ($body === null) { $deep['error'] = true; break; }
                  $pr = Helius::solTrades($w, ['body' => $body]);
                  Cache::set($pk, $pr);
                }
                $deep['trades'] = self::mergeTrades($deep['trades'], $pr['trades']);
                if (count($buys(self::mergeTrades($combined, $deep['trades']))) >= 3) break;
                $n = $pr['next'] ?? null;
                if (!$n || $n === $cursor) break;
                $cursor = $n;
              }
            } else {
              $keys = Config::keys()['alchemy_keys']; if (!$keys) continue;
              if ($c === 'bnb' && Cache::get('alchoff:bnb', 3600) !== null) continue;
              $url = 'https://' . CL_EVM[$c]['alchemy'] . '.g.alchemy.com/v2/' . $keys[0];
              $pages = []; $transfers = [];
              foreach (['fromAddress','toAddress'] as $dir) $pages[$dir] = null;
              $active = ['fromAddress' => true, 'toAddress' => true];
              for ($page = 0; $page < 4 && ($active['fromAddress'] || $active['toAddress']) && microtime(true) - $t0 < 45; $page++) {
                foreach (['fromAddress','toAddress'] as $dir) {
                  if (!$active[$dir]) continue;
                  $params = [$dir => $w, 'category' => ['external','internal','erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true];
                  if ($pages[$dir]) $params['pageKey'] = $pages[$dir];
                  $res = Http::rpc($url, 'alchemy_getAssetTransfers', [$params]);
                  if ($res === null) { $deep['error'] = true; $active[$dir] = false; continue; }
                  $transfers = array_merge($transfers, $res['transfers'] ?? []);
                  $pages[$dir] = $res['pageKey'] ?? null;
                  $active[$dir] = !empty($pages[$dir]);
                }
                $deep['trades'] = self::mergeTrades($deep['trades'], Evm::tradesFromTransfers($c, $w, $transfers));
                $transfers = [];
                if (count($buys(self::mergeTrades($combined, $deep['trades']))) >= 3) break;
              }
            }
          }
          Cache::set($ck, $deep);
        }
        foreach ($deep['trades'] as $t) {
          if ($t['chain'] === $chain) $selected = self::mergeTrades($selected, [$t]);
          else $other = self::mergeTrades($other, [$t]);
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
      $all = self::mergeTrades($selected, $other);
      usort($all, fn($a,$b) => $b['time'] <=> $a['time']);
      $lastBuy = null; foreach ($buys($all) as $t) if ($t['chain'] === $chain) { $lastBuy = $t; break; }
      if (!$lastBuy && $buys($all)) $lastBuy = $buys($all)[0];
      $err = null;
      if (!$out && ($errors > 0 || !empty($deep['error']))) $err = 'feed_unavailable';
      return ['trades' => $out, 'lastBuy' => $lastBuy, 'wallets' => $wallets, 'chain' => $chain, 'error' => $err, 'fallback' => (bool)array_filter($out, fn($t) => $t['chain'] !== $chain)];
    }

    // Overview computed from the trades stored in D1 by the collector.
    public static function overviewFromD1(): ?array {
      $cached = Cache::get('overview-d1', 60);
      if (is_array($cached) && ($cached['version'] ?? 0) === 5) return $cached;
      $body = Http::request('https://copylive-collector.gooddevweb3.workers.dev/api/overview-data', null, ['Origin: https://copylive.fun'], 15);
      $d1 = $body ? json_decode($body, true) : null;
      if (!is_array($d1) || !isset($d1['trades']) || !is_array($d1['trades']) || !empty($d1['error'])) {
      // While D1 writes are blocked (daily write limit), the stored trades stop updating.
      // Merge the live feeds already cached by the site (no extra upstream calls) so PnL stays current.
      if (is_array($d1) && !empty($d1['writesDown']) && is_array($d1['trades'] ?? null)) {
        $seenTx = [];
        foreach ($d1['trades'] as $t) if (is_array($t) && isset($t[9])) $seenTx[(string)$t[1] . '|' . strtolower((string)$t[9])] = true;
        foreach (Streamers::all() as $ls) {
          foreach (['solana', 'bnb', 'base'] as $lc) {
            $cf = Cache::get(Streamers::feedKey($ls['id'], $lc), 6 * 3600);
            if (!is_array($cf) || empty($cf['body']) || time() - (int)($cf['at'] ?? 0) > 6 * 3600) continue;
            $fj = json_decode((string)$cf['body'], true);
            foreach ((is_array($fj) ? ($fj['trades'] ?? []) : []) as $ft) {
              if (!is_array($ft) || empty($ft['tx'])) continue;
              $fk = (string)($ft['chain'] ?? '') . '|' . strtolower((string)$ft['tx']);
              if (isset($seenTx[$fk])) continue;
              $seenTx[$fk] = true;
              $d1['trades'][] = [$ls['id'], (string)($ft['chain'] ?? ''), (string)($ft['side'] ?? ''), (string)($ft['mint'] ?? ''), $ft['symbol'] ?? null, (float)($ft['amount'] ?? 0), $ft['quoteSymbol'] ?? null, (float)($ft['quoteAmount'] ?? 0), (int)($ft['time'] ?? 0), (string)$ft['tx']];
            }
          }
        }
      }
        $stale = Cache::get('overview-d1', 86400);
        return is_array($stale) && ($stale['version'] ?? 0) === 5 ? $stale : null;
      }
      $byId = [];
      foreach ($d1['trades'] as $t) {
        if (!is_array($t) || count($t) < 10) continue;
        $chain = (string)$t[1];
        $tx = (string)$t[9];
        $byId[(string)$t[0]][] = [
          'chain' => $chain, 'side' => (string)$t[2], 'mint' => (string)$t[3], 'symbol' => $t[4] !== null ? (string)$t[4] : null, 'icon' => null,
          'amount' => (float)$t[5], 'quoteSymbol' => $t[6] !== null ? (string)$t[6] : null, 'quoteAmount' => (float)$t[7], 'time' => (int)$t[8],
          'tx' => $tx,
          'txUrl' => ($chain === 'solana' ? 'https://solscan.io/tx/' : ($chain === 'base' ? 'https://basescan.org/tx/' : 'https://bscscan.com/tx/')) . $tx,
          'signed' => true,
        ];
      }
      $walletCount = is_array($d1['wallets'] ?? null) ? $d1['wallets'] : [];
      $now = time();
      $since = $now - 86400;
      $since7 = $now - 7 * 86400;
      $windows = ['24h' => 86400, '7d' => 7 * 86400, '30d' => 30 * 86400, 'all' => 100 * 365 * 86400];
      $trends = ['24h' => [], '7d' => [], '30d' => []];
      $recap = []; $trend = []; $pnl = [];
      $px = self::nativePrices();
      foreach (Streamers::all() as $s) {
        $trades = $byId[$s['id']] ?? [];
        usort($trades, fn($a, $b) => $b['time'] <=> $a['time']);
        $hasWallet = (bool)($s['wallets']['solana'] || $s['wallets']['evm'] || !empty($walletCount[$s['id']]));
        $row = ['id' => $s['id'], 'pnl' => null, 'trades24h' => null, 'lastTrade' => null, 'top' => [], 'status' => 'ok', 'windows' => []];
        if (!$hasWallet) {
          $row['status'] = 'no_wallet';
          $pnl[] = $row;
          continue;
        }
        if (!$trades) {
          $row['status'] = 'no_recent';
          foreach ($windows as $wn => $secs) $row['windows'][$wn] = self::windowStats([], $now - $secs, $px);
          $row['trades24h'] = 0;
          $pnl[] = $row;
          continue;
        }
        foreach ($windows as $wn => $secs) {
          $row['windows'][$wn] = self::windowStats($trades, $now - $secs, $px);
          if ($wn === 'all') continue;
          foreach ($trades as $t) {
            if ($t['time'] < $now - $secs || $t['side'] !== 'buy') continue;
            $k = $t['chain'] . ':' . strtolower($t['mint']);
            if (!isset($trends[$wn][$k])) $trends[$wn][$k] = self::tok($t) + ['buyers' => [], 'buys' => 0, 'lastBuy' => 0, 'buyVolume' => 0.0, 'pricedBuys' => 0, 'firstId' => $s['id'], 'firstName' => $s['name'], 'firstBuy' => $t['time']];
            $tr = &$trends[$wn][$k];
            $tr['buyers'][$s['id']] = $s['name']; $tr['buys']++; $tr['lastBuy'] = max($tr['lastBuy'], $t['time']);
            $usd = self::tradeUsd($t, $px);
            if ($usd !== null) { $tr['buyVolume'] += $usd; $tr['pricedBuys']++; }
            if ($t['time'] < $tr['firstBuy']) { $tr['firstBuy'] = $t['time']; $tr['firstId'] = $s['id']; $tr['firstName'] = $s['name']; }
            unset($tr);
          }
        }
        $row['lastToken'] = null;
        $row['lastBuy'] = null;
        foreach ($trades as $lt) if ($lt['side'] === 'buy') { $row['lastBuy'] = self::tok($lt) + ['time' => $lt['time'], 'side' => 'buy']; break; }
        $lt = $trades[0];
        $row['lastToken'] = self::tok($lt) + ['time' => $lt['time'], 'side' => $lt['side']];
        $c = self::realized($trades, $since, $px);
        $row['pnl'] = $c['pnl']; $row['trades24h'] = $c['trades24h'];
        $row['lastTrade'] = (int)$lt['time'];
        if ($lt['time'] < $now - 30 * 86400) $row['status'] = 'no_recent';
        $byMint = [];
        foreach ($trades as $t) {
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
        foreach (self::roundTrips($trades, $since7) as $rt) { $rt['streamer'] = $s['id']; $rt['streamerName'] = $s['name']; $recap[] = $rt; }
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
      $withWallet = 0;
      foreach (Streamers::all() as $s) if ($s['wallets']['solana'] || $s['wallets']['evm']) $withWallet++;
      $progress = ['phase' => 'wallets', 'done' => $withWallet, 'total' => $withWallet, 'pending' => 0];
      $out = ['progress' => $progress, 'pnl' => $pnl, 'trending' => $tw['7d'] ?: $tl, 'trendingWindows' => $tw, 'recap' => array_slice($recap, 0, 60), 'prices' => $px, 'window' => '7d', 'updated' => $now, 'pending' => 0, 'source' => 'd1', 'version' => 5];
      Cache::set('overview-d1', $out);
      return $out;
    }

    public static function overview(bool $force = false): array {
      $fromD1 = self::overviewFromD1();
      if ($fromD1 !== null) return $fromD1;
      $cached = Cache::get('overview2', 180);
      if ($cached !== null && !$force && empty($cached['pending']) && ($cached['version'] ?? 0) === 4) return $cached;
      $lock = Cache::dir() . '/overview2.lock';
      $lf = @fopen($lock, 'c');
      if ($lf && !flock($lf, LOCK_EX | LOCK_NB)) {
        $stale = Cache::get('overview2', 86400);
        if ($stale !== null) { $stale['pending'] = max(1, (int)($stale['pending'] ?? 0)); if ($cached !== null && empty($cached['pending'])) $stale['pending'] = 0; return $stale; }
        return ['pnl' => [], 'trending' => [], 'recap' => [], 'prices' => [], 'window' => '24h', 'updated' => time(), 'pending' => 1];
      }
      @set_time_limit(60);
      $t0 = microtime(true);
      $GLOBALS['cl_fast'] = true;
      $streamers = Streamers::all();
      $data = Cache::get('overview2-data', 86400) ?? [];
      if (($cached['version'] ?? 0) !== 4) foreach ($data as $id => $d) if (!empty($d['error'])) unset($data[$id]);
      $due = [];
      foreach ($streamers as $s) {
        $d = $data[$s['id']] ?? null;
        $ttl = $d && !empty($d['error']) ? 30 : 300;
        if ($d === null) $due[] = [0, $s];
        elseif (time() - $d['at'] >= $ttl || ($force && $d['at'] < time() - 60)) $due[] = [$d['at'], $s];
      }
      usort($due, fn($a, $b) => $a[0] <=> $b[0]);
      $hist = Cache::get('history3', 7 * 86400) ?? [];
      $key = Config::keys()['helius'];
      Cache::set('overview-progress', self::overviewProgress($streamers, $data, $hist));
      foreach (array_chunk($due, 25) as $chunk) {
        if (microtime(true) - $t0 > 10) break;
        $reqs = [];
        foreach ($chunk as [, $s]) {
          if ($key !== '') foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
            if (Cache::get('sol3:' . $w, 300) === null) $reqs['sol:' . $w] = ['url' => 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP', 'keep404' => true];
          }
          $ak = Config::keys()['alchemy'];
          foreach (array_slice($s['wallets']['evm'], 0, 2) as $w) {
            if ($ak === '' || Cache::get('evm:base:' . strtolower($w), 120) !== null) continue;
            foreach (['fromAddress','toAddress'] as $dir) $reqs['base:' . $w . ':' . $dir] = [
              'url' => 'https://' . CL_EVM['base']['alchemy'] . '.g.alchemy.com/v2/' . $ak,
              'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'alchemy_getAssetTransfers', 'params' => [[$dir => $w, 'category' => ['external','internal','erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true]]],
            ];
          }
        }
        if ($reqs) {
          $bodies = Http::multi($reqs, 25);
          $retry = [];
          foreach ($bodies as $id => $body) if ($body === null && str_starts_with((string)$id, 'sol:')) $retry[$id] = $reqs[$id];
          if ($retry && microtime(true) - $t0 < 30) {
            foreach (array_chunk(array_keys($retry), 5) as $group) {
              if (microtime(true) - $t0 > 35) break;
              usleep(300000);
              $q = []; foreach ($group as $id) $q[$id] = $retry[$id];
              foreach (Http::multi($q, 15) as $id => $body) $bodies[$id] = $body;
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
            if ($good) Cache::set('evm:base:' . strtolower($w), ['trades' => array_slice(Evm::tradesFromTransfers('base', $w, $all), 0, 500), 'provider' => 'alchemy']);
          }
        }
        foreach ($chunk as $chunkIndex => [, $s]) {
          if (!empty($GLOBALS['cl_overview_processed']) && microtime(true) - $t0 > 30) break;
          $GLOBALS['cl_overview_processed'] = true;
          $r = self::streamerTradesAll($s);
          $prev = $data[$s['id']] ?? null;
          if ($r['error'] && $prev && empty($prev['error'])) { $prev['at'] = time() - 240; $data[$s['id']] = $prev; }
          else {
            if ($prev && !empty($prev['trades'])) {
              $old = array_values(array_filter($prev['trades'], fn($t) => $t['time'] >= time() - 35 * 86400));
              $r['trades'] = self::mergeTrades($r['trades'], $old);
              if ($r['trades']) $r['unsignedOnly'] = false;
            }
            $r['at'] = time(); $data[$s['id']] = $r;
          }
          self::historyInit($hist, $s);
          if (Streamers::isGmgn($s)) {
            Cache::set('overview2-data', $data);
            Cache::set('overview-progress', self::overviewProgress($streamers, $data, $hist));
          }
        }
        $GLOBALS['cl_pre'] = [];
        Cache::set('overview2-data', $data);
        Cache::set('history3', $hist);
        Cache::set('overview-progress', self::overviewProgress($streamers, $data, $hist));
      }
      foreach ($streamers as $s) if (isset($data[$s['id']])) self::historyInit($hist, $s);
      Cache::set('overview-progress', self::overviewProgress($streamers, $data, $hist));
      $initialPending = 0;
      foreach ($streamers as $s) if (!isset($data[$s['id']])) $initialPending++;
      if (!$initialPending && self::historyPending($hist) && microtime(true) - $t0 < 12) self::historyStep($hist, $t0);
      $pending = 0;
      foreach ($streamers as $s) if (!isset($data[$s['id']])) $pending++;
      if (!$pending) $pending = self::historyPending($hist);
      $since = time() - 86400;
      $since7 = time() - 7 * 86400;
      $windows = ['24h' => 86400, '7d' => 7 * 86400, '30d' => 30 * 86400];
      $trends = ['24h' => [], '7d' => [], '30d' => []];
      $recap = [];
      $px = self::nativePrices();
      $pnl = []; $trend = [];
      foreach (Streamers::all() as $s) {
        $loaded = isset($data[$s['id']]);
        $r = $data[$s['id']] ?? ['trades' => [], 'error' => true, 'hasWallet' => (bool)($s['wallets']['solana'] || $s['wallets']['evm']), 'unsignedOnly' => false];
        if (Streamers::isGmgn($s)) {
          $available = [];
          foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) $available[] = 'sol3:' . $w;
          foreach ($s['wallets']['evm'] as $wi => $w) {
            if ($wi < 2) $available[] = 'evm:base:' . strtolower($w);
            $available[] = 'bnb-archive1:' . strtolower($w);
          }
          foreach ($available as $ck) {
            $c = Cache::get($ck, 7 * 86400);
            if (is_array($c) && empty($c['error']) && isset($c['trades'])) {
              $r['trades'] = self::mergeTrades($r['trades'], $c['trades']);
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
          foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) if (isset($hist['sol:' . $w])) $r['trades'] = self::mergeTrades($r['trades'], $hist['sol:' . $w]['trades']);
          if ($r['trades']) {
            $r['unsignedOnly'] = false;
          }
          usort($r['trades'], fn($a, $b) => $b['time'] <=> $a['time']);
          foreach ($windows as $wn => $secs) {
            $row['windows'][$wn] = self::windowStats($r['trades'], time() - $secs, $px);
            foreach ($r['trades'] as $t) {
              if ($t['time'] < time() - $secs || $t['side'] !== 'buy') continue;
              $k = $t['chain'] . ':' . strtolower($t['mint']);
              if (!isset($trends[$wn][$k])) $trends[$wn][$k] = self::tok($t) + ['buyers' => [], 'buys' => 0, 'lastBuy' => 0, 'buyVolume' => 0.0, 'pricedBuys' => 0, 'firstId' => $s['id'], 'firstName' => $s['name'], 'firstBuy' => $t['time']];
              $tr = &$trends[$wn][$k];
              $tr['buyers'][$s['id']] = $s['name']; $tr['buys']++; $tr['lastBuy'] = max($tr['lastBuy'], $t['time']);
              $usd = self::tradeUsd($t, $px);
              if ($usd !== null) { $tr['buyVolume'] += $usd; $tr['pricedBuys']++; }
              if ($t['time'] < $tr['firstBuy']) { $tr['firstBuy'] = $t['time']; $tr['firstId'] = $s['id']; $tr['firstName'] = $s['name']; }
              unset($tr);
            }
          }
          $row['lastToken'] = null;
          $row['lastBuy'] = null;
          foreach ($r['trades'] as $lt) if ($lt['side'] === 'buy') { $row['lastBuy'] = self::tok($lt) + ['time' => $lt['time'], 'side' => 'buy']; break; }
          if ($r['trades']) {
            $lt = $r['trades'][0];
            $row['lastToken'] = self::tok($lt) + ['time' => $lt['time'], 'side' => $lt['side']];
          }
          $c = self::realized($r['trades'], $since, $px);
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
          foreach (self::roundTrips($r['trades'], $since7) as $rt) { $rt['streamer'] = $s['id']; $rt['streamerName'] = $s['name']; $recap[] = $rt; }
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
      $progress = self::overviewProgress(Streamers::all(), $data, $hist);
      Cache::set('overview-progress', $progress);
      $out = ['progress' => $progress, 'pnl' => $pnl, 'trending' => $tw['7d'], 'trendingWindows' => $tw, 'recap' => array_slice($recap, 0, 60), 'prices' => $px, 'window' => '7d', 'updated' => time(), 'pending' => $pending, 'version' => 4];
      Cache::set('overview2', $out);
      if ($lf) { flock($lf, LOCK_UN); fclose($lf); }
      return $out;
    }

    // ---------- viewer balances (real RPC reads) ----------
    public static function balances(?string $sol, ?string $evm): array {
      $out = [];
      $k = Config::keys();
      if ($sol && preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $sol)) {
        $url = $k['helius'] ? 'https://mainnet.helius-rpc.com/?api-key=' . $k['helius'] : 'https://api.mainnet-beta.solana.com';
        $b = Http::rpc($url, 'getBalance', [$sol]);
        $u = Http::rpc($url, 'getTokenAccountsByOwner', [$sol, ['mint' => 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'], ['encoding' => 'jsonParsed']]);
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
          $nb = Http::rpc($url, 'eth_getBalance', [$evm, 'latest']);
          if ($nb === null && $k['alchemy']) $nb = Http::rpc($c['rpc'], 'eth_getBalance', [$evm, 'latest']);
          $data = '0x70a08231' . str_pad(substr(strtolower($evm), 2), 64, '0', STR_PAD_LEFT);
          $ub = Http::rpc($url, 'eth_call', [['to' => $c['usdc'], 'data' => $data], 'latest']);
          $dec = $chain === 'bnb' ? 18 : 6;
          $out[$chain] = [
            'native' => $nb !== null ? Evm::hexToFloat($nb) / 1e18 : null, 'nativeSymbol' => $c['sym'],
            'usd' => $ub !== null && $ub !== '0x' ? Evm::hexToFloat($ub) / pow(10, $dec) : null, 'usdSymbol' => $c['stable'],
          ];
        }
      }
      return $out;
    }


    // Round trips: a streamer's buys of a token followed by sells of it. Entry/exit are average quote price per token.
    public static function roundTrips(array $trades, int $since): array {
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


    public static function overviewProgress(array $streamers, array $data, array $hist): array {
      $total = 0; $done = 0; $initial = 0;
      foreach ($streamers as $s) {
        if (!$s['wallets']['solana'] && !$s['wallets']['evm']) continue;
        $n = 1;
        $total += $n;
        if (isset($data[$s['id']])) $done += $n; else $initial++;
      }
      if (!$initial) {
        $hp = self::historyPending($hist);
        if ($hp > 0) return ['phase' => 'history', 'done' => max(0, count($hist) - $hp), 'total' => count($hist), 'pending' => $hp];
      }
      return ['phase' => 'wallets', 'done' => $done, 'total' => $total, 'pending' => $initial];
    }

    public static function cachedFeed(array $s, string $chain): ?array {
      $key = Streamers::feedKey($s['id'], $chain);
      $prev = Cache::get($key, 7 * 86400);
      if (is_array($prev) && isset($prev['body'])) {
        $j = json_decode($prev['body'], true);
        if (is_array($j) && empty($j['error'])) return ['at' => (int)$prev['at'], 'body' => $prev['body'], 'data' => $j];
      }
      if (!$s['wallets']['solana'] && !$s['wallets']['evm']) {
        $j = ['trades' => [], 'wallets' => [], 'reason' => 'no_wallet', 'chain' => $chain];
        return ['at' => time(), 'body' => json_encode($j), 'data' => $j];
      }
      $data = Cache::get('overview2-data', 7 * 86400) ?? [];
      $hist = Cache::get('history3', 7 * 86400) ?? [];
      $selected = []; $other = []; $known = false;
      $saved = $data[$s['id']]['trades'] ?? [];
      if (isset($data[$s['id']]) && empty($data[$s['id']]['error'])) $known = true;
      $sources = [];
      foreach ($s['wallets']['solana'] as $w) $sources[] = ['solana', $w];
      foreach ($s['wallets']['evm'] as $w) foreach (['base','bnb'] as $c) $sources[] = [$c, $w];
      foreach ($sources as [$c,$w]) {
        $all = array_values(array_filter($saved, fn($t) => ($t['chain'] ?? '') === $c && strtolower($t['wallet'] ?? '') === strtolower($w)));
        $ck = $c === 'solana' ? 'sol3:' . $w : 'evm:' . $c . ':' . strtolower($w);
        $cached = Cache::get($ck, 7 * 86400);
        if (is_array($cached) && empty($cached['error'])) { $all = self::mergeTrades($cached['trades'] ?? [], $all); $known = true; }
        if ($c === 'solana' && isset($hist['sol:' . $w])) $all = self::mergeTrades($all, $hist['sol:' . $w]['trades'] ?? []);
        if ($c === $chain) $selected = self::mergeTrades($selected, $all); else $other = self::mergeTrades($other, $all);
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
      $all = self::mergeTrades($selected, $other);
      usort($all, fn($a,$b) => $b['time'] <=> $a['time']);
      $lastBuy = null;
      foreach ($all as $t) if ($t['side'] === 'buy' && $t['chain'] === $chain) { $lastBuy = $t; break; }
      if (!$lastBuy) foreach ($all as $t) if ($t['side'] === 'buy') { $lastBuy = $t; break; }
      $j = ['trades' => $out, 'lastBuy' => $lastBuy, 'wallets' => $chain === 'solana' ? $s['wallets']['solana'] : $s['wallets']['evm'], 'chain' => $chain, 'error' => null,
        'fallback' => (bool)array_filter($out, fn($t) => $t['chain'] !== $chain), 'stale' => true];
      return ['at' => 0, 'body' => json_encode($j), 'data' => $j];
    }
    public static function refreshFeed(array $s, string $chain): string {
      $key = Streamers::feedKey($s['id'], $chain);
      $lock = @fopen(Cache::dir() . '/feed-' . sha1($key) . '.lock', 'c');
      if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {
        $cached = self::cachedFeed($s, $chain);
        fclose($lock);
        if ($cached) return $cached['body'];
        // Another request is performing the first load; avoid losing the response.
        $wait = @fopen(Cache::dir() . '/feed-' . sha1($key) . '.lock', 'c');
        if ($wait) { flock($wait, LOCK_EX); flock($wait, LOCK_UN); fclose($wait); }
        $cached = self::cachedFeed($s, $chain);
        if ($cached) return $cached['body'];
        $lock = null;
      }
      try {
        $fresh = Cache::get($key, 7 * 86400);
        if ($fresh && time() - (int)$fresh['at'] < 12) return $fresh['body'];
        $j = self::feedActivity($s, $chain);
        $body = Helius::jsonTokens($j);
        if (empty($j['error'])) {
          Cache::set($key, ['at' => time(), 'body' => $body, 'v' => 2]);
          return $body;
        }
        $prev = Cache::get($key, 7 * 86400);
        return $prev ? $prev['body'] : $body;
      } finally {
        if ($lock) { flock($lock, LOCK_UN); fclose($lock); }
      }
    }
    public static function warmLive(): void {
      $lock = @fopen(Cache::dir() . '/warm-live.lock', 'c');
      if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) { if ($lock) fclose($lock); return; }
      try {
        if (Cache::get('warm-live', 20) !== null) return;
        Cache::set('warm-live', ['at' => time()]);
        @set_time_limit(90);
        $live = Cache::get('live2', 7 * 86400) ?? [];
      $sparkCached = Cache::get('spark-live1', 7 * 86400);
      if (is_array($sparkCached)) $live = array_merge($live, $sparkCached['status'] ?? []);
        $targets = [];
        foreach (Streamers::all() as $s) {
          if (!$s['wallets']['solana'] && !$s['wallets']['evm']) continue;
          $isLive = false;
          foreach ($s['channels'] as $c) if (!empty($live[$c['platform'] . ':' . strtolower($c['channel'])]['live'])) $isLive = true;
          if (!$isLive) continue;
          $chain = Streamers::defaultChain($s);
          $prev = Cache::get(Streamers::feedKey($s['id'], $chain), 7 * 86400);
          if (!$prev || time() - (int)$prev['at'] >= 20) $targets[] = [$s,$chain];
        }
        if (!$targets) return;
        $reqs = []; $key = Config::keys()['helius'];
        if ($key !== '') foreach ($targets as [$s,$chain]) if ($chain === 'solana') {
          foreach (array_slice($s['wallets']['solana'], 0, 3) as $w) {
            if (Cache::get('sol3:' . $w, 20) === null) $reqs[$w] = ['url' => 'https://api.helius.xyz/v0/addresses/' . rawurlencode($w) . '/transactions?api-key=' . rawurlencode($key) . '&limit=100&type=SWAP', 'keep404' => true];
          }
        }
        if ($reqs) foreach (Http::multi($reqs, 20) as $w => $body) {
          if ($body !== null) { $GLOBALS['cl_pre'][(string)$w] = (string)$body; Helius::solTrades((string)$w); }
        }
        $t0 = microtime(true);
        foreach ($targets as [$s,$chain]) {
          if (microtime(true) - $t0 > 40) break;
          self::refreshFeed($s, $chain);
        }
      } catch (Throwable $e) {
        error_log('CopyLive warm-up: ' . $e->getMessage());
      } finally {
        flock($lock, LOCK_UN); fclose($lock);
      }
    }
}
