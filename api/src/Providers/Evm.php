<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;
use CopyLive\Api\Streamers;

final class Evm
{
    public static function transfersAlchemy(string $chain, string $wallet): ?array {
      $keys = Config::keys()['alchemy_keys']; if (!$keys) return null;
      // "Network not enabled" is cached briefly so the feed switches to Alchemy by itself once it is enabled.
      if (Cache::get('alchoff2:' . $chain, 600) !== null) return null;
      $n = count($keys);
      $rot = Cache::get('alchrot:' . $chain, 86400);
      $start = is_array($rot) ? (int)($rot['i'] ?? 0) % $n : 0;
      Cache::set('alchrot:' . $chain, ['i' => ($start + 1) % $n]);
      $disabled = 0;
      for ($i = 0; $i < $n; $i++) {
        $key = $keys[($start + $i) % $n];
        [$r, $state] = self::transfersAlchemyKey($chain, $wallet, $key);
        if ($r !== null) return $r;
        if ($state === 'disabled') $disabled++;
      }
      if ($disabled === $n) Cache::set('alchoff2:' . $chain, ['off' => true]);
      return null;
    }
    /** @return array{0: ?array, 1: string} transfers (null on failure) and state: ok | disabled | error */
    public static function transfersAlchemyKey(string $chain, string $wallet, string $key): array {
      $url = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $key;
      $all = [];
      foreach (['fromAddress', 'toAddress'] as $dir) {
        $params = [$dir => $wallet, 'category' => ['external', 'internal', 'erc20'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true];
        $body = Http::request($url, ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'alchemy_getAssetTransfers', 'params' => [$params]], [], 12, true);
        if ($body === null) return [null, 'error'];
        $j = json_decode($body, true);
        if (!is_array($j)) return [null, 'error'];
        $err = strtolower((string)($j['error']['message'] ?? ''));
        if ($err !== '' && (str_contains($err, 'internal') || str_contains($err, 'category'))) {
          $params['category'] = ['external', 'erc20'];
          $body = Http::request($url, ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'alchemy_getAssetTransfers', 'params' => [$params]], [], 12, true);
          if ($body === null) return [null, 'error'];
          $j = json_decode($body, true);
          if (!is_array($j)) return [null, 'error'];
        }
        if (isset($j['error']) || !isset($j['result'])) {
          $msg = strtolower((string)($j['error']['message'] ?? ''));
          $disabled = str_contains($msg, 'not enabled') || str_contains($msg, 'not supported') || str_contains($msg, 'unauthorized');
          return [null, $disabled ? 'disabled' : 'error'];
        }
        foreach ($j['result']['transfers'] ?? [] as $tr) $all[] = $tr;
      }
      // Keep native sale proceeds even when incoming token spam fills the combined results.
      if (Cache::get('alch-internal-off:' . $chain, 600) === null) {
        $internal = Http::rpc($url, 'alchemy_getAssetTransfers', [['toAddress' => $wallet, 'category' => ['internal'], 'maxCount' => '0x3e8', 'order' => 'desc', 'withMetadata' => true]]);
        if (is_array($internal) && isset($internal['transfers'])) {
          $seen = [];
          foreach ($all as $tr) if (!empty($tr['uniqueId'])) $seen[$tr['uniqueId']] = true;
          foreach ($internal['transfers'] as $tr) {
            if (!empty($tr['uniqueId']) && isset($seen[$tr['uniqueId']])) continue;
            $all[] = $tr;
            if (!empty($tr['uniqueId'])) $seen[$tr['uniqueId']] = true;
          }
        }
      }
      return [$all, 'ok'];
    }

    private const SELL_ROUTERS = [
      '0x1de460f363af910f51726def188f9004276bf4bc',
      '0xd8ba9d1a99fc21f0eca24e9b85737c28a194a4e2',
      '0x01a21c857a3219991fba2b1a2824b1b758966b54',
      '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0',
      '0x5c952063c7fc8610ffdb798152d69f0b9550762b',
      '0xf251f83e40a78868fcfa3fa4599dad6494e46034',
      '0xec4549cadce5da21df6e6422d448034b5233bfbc',
      '0x10ed43c718714eb63d5aa57b78b54704e256024e',
      '0x13f4ea83d0bd40e75c8222255bc855a974568dd4',
      '0x1b81d678ffb9c0263b24a97847620c99d213eb14',
      '0x498581ff718922c3f8e6a244956af099b2652b2b',
      '0x2626664c2603336e57b271c5c0b26f421741e481',
      '0x6ff5693b99212da76ad316178a184ab56d299b43',
      '0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad',
      '0x111111125421ca6dc452d289314280a0f8842a65',
    ];

    private static function removeIntermediateTransfers(string $chain, string $wallet, array $transfers): array {
      $w = strtolower($wallet); $groups = []; $remove = [];
      foreach ($transfers as $i => $t) {
        if (($t['category'] ?? '') !== 'erc20' || (float)($t['value'] ?? 0) <= 0) continue;
        $token = strtolower($t['rawContract']['address'] ?? '');
        if ($token === '' || isset(CL_EVM[$chain]['quotes'][$token])) continue;
        $groups[strtolower($t['hash']) . '|' . $token][] = $i;
      }
      foreach ($groups as $ids) {
        $net = 0; $total = 0; $in = false; $out = false;
        foreach ($ids as $i) {
          $v = (float)$transfers[$i]['value']; $total += $v;
          if (strtolower($transfers[$i]['from'] ?? '') === $w) { $net -= $v; $out = true; }
          else { $net += $v; $in = true; }
        }
        if ($in && $out && abs($net) <= max(1e-12, $total * 1e-9)) foreach ($ids as $i) $remove[$i] = true;
      }
      if (!$remove) return $transfers;
      return array_values(array_filter($transfers, fn($t, $i) => !isset($remove[$i]), ARRAY_FILTER_USE_BOTH));
    }

    private static function rpcBatches(string $url, array $hashes, string $method): array {
      $reqs = []; $chunks = array_chunk(array_values($hashes), 40);
      foreach ($chunks as $i => $chunk) {
        $calls = [];
        foreach ($chunk as $id => $h) $calls[] = ['jsonrpc' => '2.0', 'id' => $id, 'method' => $method,
          'params' => $method === 'debug_traceTransaction' ? [$h, ['tracer' => 'callTracer']] : [$h]];
        $reqs[$i] = ['url' => $url, 'post' => $calls];
      }
      $out = [];
      if (!$reqs) return $out;
      foreach (Http::multi($reqs, 10) as $i => $body) {
        $j = $body ? json_decode($body, true) : null;
        if (!is_array($j)) continue;
        foreach ($j as $x) {
          if (isset($x['id'], $chunks[$i][$x['id']]) && !empty($x['result'])) $out[$chunks[$i][$x['id']]] = $x['result'];
        }
      }
      return $out;
    }

    private static function tracedPayout(?array $trace, string $w): array {
      $value = 0.0; $sender = '';
      if (!$trace || strtolower($trace['from'] ?? '') !== $w || !empty($trace['error'])) return [0.0, ''];
      $walk = function ($n) use (&$walk, &$value, &$sender, $w) {
        if (!is_array($n) || !empty($n['error'])) return;
        $type = strtoupper($n['type'] ?? 'CALL');
        $v = !empty($n['value']) ? self::hexToFloat($n['value']) / 1e18 : 0;
        if ($v > 0 && strtolower($n['to'] ?? '') === $w && strtolower($n['from'] ?? '') !== $w && !in_array($type, ['DELEGATECALL', 'CALLCODE', 'STATICCALL'], true)) {
          $value += $v; $sender = strtolower($n['from']);
        }
        foreach ($n['calls'] ?? [] as $c) $walk($c);
      };
      $walk($trace);
      return [$value, $sender];
    }

    private static function receiptPayout(?array $rc, string $chain, string $w, array $outs): ?array {
      if (!$rc || ($rc['status'] ?? '') === '0x0' || strtolower($rc['from'] ?? '') !== $w) return null;
      $wrapped = $chain === 'base' ? '0x4200000000000000000000000000000000000006' : '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c';
      $router = in_array(strtolower($rc['to'] ?? ''), self::SELL_ROUTERS, true);
      foreach ($outs as $t) if (in_array(strtolower($t['to'] ?? ''), self::SELL_ROUTERS, true)) $router = true;
      foreach ($rc['logs'] ?? [] as $l) if (in_array(strtolower($l['address'] ?? ''), ['0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0', '0x5c952063c7fc8610ffdb798152d69f0b9550762b'], true)) $router = true;
      $direct = []; $withdrawn = 0; $lastWrapped = 0;
      foreach ($rc['logs'] ?? [] as $l) {
        $a = strtolower($l['address'] ?? ''); $tp = $l['topics'] ?? []; $data = $l['data'] ?? '';
        if (strlen($data) !== 66) continue;
        if (($tp[0] ?? '') === '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef' && count($tp) === 3 && isset(CL_EVM[$chain]['quotes'][$a])) {
          $v = self::hexToFloat($data) / pow(10, $chain === 'base' && $a !== $wrapped ? 6 : 18);
          $from = '0x' . substr(strtolower($tp[1]), -40); $to = '0x' . substr(strtolower($tp[2]), -40);
          if ($to === $w || $from === $w) $direct[$a] = ($direct[$a] ?? 0) + ($to === $w ? $v : 0) - ($from === $w ? $v : 0);
          if ($a === $wrapped) $lastWrapped = $v;
        } elseif (($tp[0] ?? '') === '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65' && $a === $wrapped) {
          $from = '0x' . substr(strtolower($tp[1] ?? ''), -40);
          if ($router || $from === $w) $withdrawn += self::hexToFloat($data) / 1e18;
        }
      }
      foreach ($direct as $a => $v) if ($v > 0) return ['from' => strtolower($rc['to'] ?? ''), 'category' => 'erc20', 'asset' => CL_EVM[$chain]['quotes'][$a], 'value' => $v, 'rawContract' => ['address' => $a]];
      $v = $withdrawn > 0 ? $withdrawn : ($router ? $lastWrapped : 0);
      return $v > 0 ? ['from' => strtolower($rc['to'] ?? ''), 'category' => 'internal', 'asset' => CL_EVM[$chain]['native'], 'value' => $v, 'rawContract' => ['address' => null]] : null;
    }

    private static function enrichSells(string $chain, string $wallet, array $transfers): array {
      $w = strtolower($wallet); $groups = [];
      foreach ($transfers as $t) {
        if (empty($t['hash']) || (float)($t['value'] ?? 0) <= 0) continue;
        $groups[strtolower($t['hash'])][] = $t;
      }
      $candidates = []; $add = [];
      foreach ($groups as $h => $ls) {
        $outs = []; $incoming = false;
        foreach ($ls as $t) {
          if (strtolower($t['from'] ?? '') !== $w) $incoming = true;
          elseif (!in_array($t['category'], ['external', 'internal'], true) && !isset(CL_EVM[$chain]['quotes'][strtolower($t['rawContract']['address'] ?? '')])) $outs[] = $t;
        }
        if (!$outs || $incoming) continue;
        $ck = 'evm-sell1:' . $chain . ':' . $w . ':' . $h;
        $cached = Cache::get($ck, 30 * 86400);
        if (is_array($cached)) { if (!empty($cached['payout'])) $add[] = $cached['payout']; continue; }
        $priority = 0;
        foreach ($outs as $t) if (in_array(strtolower($t['to'] ?? ''), self::SELL_ROUTERS, true)) $priority = 1;
        $candidates[(string)$h] = ['outs' => $outs, 'ck' => $ck, 'priority' => $priority, 'ts' => strtotime($ls[0]['metadata']['blockTimestamp'] ?? '') ?: 0, 'first' => $ls[0]];
      }
      if (!$candidates) return array_merge($transfers, $add);
      $keys = Config::keys()['alchemy_keys'] ?? [];
      if (!$keys) return array_merge($transfers, $add);
      uasort($candidates, fn($a, $b) => ($b['priority'] <=> $a['priority']) ?: ($b['ts'] <=> $a['ts']));
      $candidates = array_slice($candidates, 0, 40, true);
      // array_slice numeric keys are reindexed; restore them below is unnecessary because the first transfer holds the hash.
      $hashes = [];
      foreach ($candidates as $c) $hashes[] = strtolower($c['first']['hash']);
      $url = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $keys[0];
      $traces = self::rpcBatches($url, $hashes, 'debug_traceTransaction');
      $need = [];
      foreach ($hashes as $h) {
        $tr = $traces[$h] ?? null;
        if (!$tr || (strtolower($tr['from'] ?? '') === $w && empty($tr['error']) && self::tracedPayout($tr, $w)[0] <= 0)) $need[] = $h;
      }
      $receipts = self::rpcBatches($url, $need, 'eth_getTransactionReceipt');
      foreach ($candidates as $c) {
        $h = strtolower($c['first']['hash']);
        $tr = $traces[$h] ?? null; $rc = $receipts[$h] ?? null;
        [$v, $sender] = self::tracedPayout($tr, $w);
        $payout = null;
        if ($v > 0) $payout = ['from' => $sender, 'category' => 'internal', 'asset' => CL_EVM[$chain]['native'], 'value' => $v, 'rawContract' => ['address' => null]];
        elseif ($rc) {
          $payout = self::receiptPayout($rc, $chain, $w, $c['outs']);
          if ($tr && ($payout['category'] ?? '') === 'internal') $payout = null;
        }
        if ($payout) {
          $payout += ['hash' => $h, 'to' => $w, 'blockNum' => $c['first']['blockNum'] ?? null, 'metadata' => $c['first']['metadata'] ?? [], 'uniqueId' => $h . ':recovered'];
          $add[] = $payout;
        }
        if ($tr || $rc) Cache::set($c['ck'], ['payout' => $payout]);
      }
      return array_merge($transfers, $add);
    }

    public static function tradesFromTransfers(string $chain, string $wallet, array $transfers): array {
      $w = strtolower($wallet); $byTx = [];
      $transfers = self::removeIntermediateTransfers($chain, $wallet, $transfers);
      $transfers = self::enrichSells($chain, $wallet, $transfers);
      foreach ($transfers as $tr) {
        $h = $tr['hash'];
        $token = strtolower($tr['rawContract']['address'] ?? '');
        $cat = $tr['category'];
        $sym = $tr['asset'] ?? '?';
        $val = (float)($tr['value'] ?? 0);
        $isQuote = in_array($cat, ['external', 'internal'], true) || isset(CL_EVM[$chain]['quotes'][$token]);
        if (in_array($cat, ['external', 'internal'], true)) { $sym = CL_EVM[$chain]['native']; $token = 'native'; }
        elseif (isset(CL_EVM[$chain]['quotes'][$token])) $sym = CL_EVM[$chain]['quotes'][$token];
        $dir = strtolower($tr['from'] ?? '') === $w ? 'out' : 'in';
        $ts = isset($tr['metadata']['blockTimestamp']) ? strtotime($tr['metadata']['blockTimestamp']) : 0;
        $byTx[$h]['time'] = $ts;
        $byTx[$h]['legs'][] = ['dir' => $dir, 'token' => $token, 'symbol' => $sym, 'amount' => $val, 'quote' => $isQuote];
      }
      return self::classify($chain, $wallet, $byTx);
    }
    public static function classify(string $chain, string $wallet, array $byTx): array {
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
    public static function bnbLogs(string $wallet): ?array {
      // Public BNB RPC fallback: ERC-20 Transfer logs to/from the wallet over a recent block window.
      $rpc = CL_EVM['bnb']['rpc'];
      $head = Http::rpc($rpc, 'eth_blockNumber', []); if (!$head) return null;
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
      foreach (Http::multi($reqs, 15) as $body) {
        $j = $body ? json_decode($body, true) : null;
        foreach (($j['result'] ?? []) as $lg) { $logs[] = $lg; $blocks[$lg['blockNumber']] = true; }
      }
      $breqs = [];
      foreach (array_keys($blocks) as $b) $breqs[$b] = ['url' => $rpc, 'post' => ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_getBlockByNumber', 'params' => [$b, false]]];
      $bts = [];
      foreach (Http::multi($breqs, 15) as $b => $body) { $j = $body ? json_decode($body, true) : null; if (isset($j['result']['timestamp'])) $bts[$b] = hexdec($j['result']['timestamp']); }
      $meta = [];
      $w = strtolower($wallet); $byTx = [];
      foreach ($logs as $lg) {
        $token = strtolower($lg['address']);
        if (!isset($meta[$token])) {
          $dec = Http::rpc($rpc, 'eth_call', [['to' => $token, 'data' => '0x313ce567'], 'latest']);
          $symHex = Http::rpc($rpc, 'eth_call', [['to' => $token, 'data' => '0x95d89b41'], 'latest']);
          $sym = '';
          if ($symHex && strlen($symHex) > 130) { $len = hexdec(substr($symHex, 66, 64)); $sym = hex2bin(substr($symHex, 130, $len * 2)) ?: ''; }
          elseif ($symHex) $sym = rtrim(hex2bin(substr($symHex, 2)) ?: '', "\0");
          $meta[$token] = ['dec' => $dec ? hexdec($dec) : 18, 'sym' => trim($sym) ?: substr($token, 0, 6)];
        }
        $raw = $lg['data'];
        $amt = hexdec(substr($raw, 2, 32)) * pow(16, 0); // placeholder replaced below
        $amt = self::hexToFloat($raw) / pow(10, $meta[$token]['dec']);
        $from = '0x' . substr($lg['topics'][1], 26); $to = '0x' . substr($lg['topics'][2], 26);
        $dir = strtolower($from) === $w ? 'out' : 'in';
        $isQuote = isset(CL_EVM['bnb']['quotes'][$token]);
        $h = $lg['transactionHash'];
        $byTx[$h]['time'] = $bts[$lg['blockNumber']] ?? 0;
        $byTx[$h]['legs'][] = ['dir' => $dir, 'token' => $token, 'symbol' => $isQuote ? CL_EVM['bnb']['quotes'][$token] : $meta[$token]['sym'], 'amount' => $amt, 'quote' => $isQuote];
      }
      return self::classify('bnb', $wallet, $byTx);
    }
    public static function hexToFloat(string $hex): float {
      $hex = ltrim(substr($hex, 2), '0'); if ($hex === '') return 0;
      $v = 0.0; foreach (str_split($hex) as $c) $v = $v * 16 + hexdec($c); return $v;
    }

    /** Archive RPC with a fallback: public endpoints rate-limit, so remember a working one briefly. */
    public static function bnbArchiveUrl(): string {
      $pick = Cache::get('bnb-archive-rpc', 300);
      if (is_array($pick) && !empty($pick['url'])) return (string)$pick['url'];
      foreach (CL_BNB_ARCHIVES as $url) {
        $body = Http::request($url, ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_blockNumber', 'params' => []], [], 6);
        $j = $body ? json_decode($body, true) : null;
        if (is_array($j) && isset($j['result'])) { Cache::set('bnb-archive-rpc', ['url' => $url]); return $url; }
      }
      return CL_BNB_ARCHIVE;
    }

    public static function bnbArchiveBatch(array $calls, float $deadline): array {
      if (!$calls) return [];
      $calls = array_values($calls);
      $heavy = in_array($calls[0][0] ?? '', ['eth_getBlockByNumber','eth_getTransactionReceipt'], true);
      $chunks = array_chunk($calls, $heavy ? 4 : 30, true);
      $reqs = [];
      foreach ($chunks as $ci => $chunk) {
        $batch = [];
        foreach ($chunk as $i => $c) $batch[] = ['jsonrpc'=>'2.0','id'=>$i,'method'=>$c[0],'params'=>$c[1]];
        $reqs[$ci] = ['url'=>self::bnbArchiveUrl(),'post'=>$batch,'calls'=>$chunk];
      }
      $out = array_fill(0,count($calls),null);
      foreach (array_chunk($reqs, 12, true) as $part) {
        for ($attempt=0; $attempt<2 && $part; $attempt++) {
          if (microtime(true)>$deadline) throw new \RuntimeException('BNB lookup timed out');
          $bodies = Http::multi($part,8);
          $retry = [];
          foreach ($part as $ci=>$req) {
            $j = isset($bodies[$ci]) ? json_decode((string)$bodies[$ci],true) : null;
            $valid = is_array($j) && count($j)===count($req['post']);
            if ($valid) foreach ($j as $r) if (!is_array($r) || !array_key_exists('id',$r) || isset($r['error'])) { $valid=false; break; }
            if (!$valid && !empty($req['calls'])) {
              // Provider rejected the batch (e.g. batch requires a paid plan): retry call by call.
              $single = self::bnbArchiveSingles((string)$req['url'], $req['calls']);
              if ($single !== null) { foreach ($single as $id=>$v) $out[(int)$id] = $v; continue; }
            }
            if (!$valid) { $retry[$ci]=$req; continue; }
            foreach ($j as $r) $out[(int)$r['id']] = $r['result'] ?? null;
          }
          $part=$retry;
          if ($part) usleep(300000);
        }
        if ($part) throw new \RuntimeException('BNB RPC unavailable');
      }
      return $out;
    }

    public static function bnbArchiveSingles(string $url, array $calls): ?array {
      $reqs=[];
      foreach ($calls as $i=>$c) $reqs[$i]=['url'=>$url,'post'=>['jsonrpc'=>'2.0','id'=>$i,'method'=>$c[0],'params'=>$c[1]]];
      $out=[];
      foreach (Http::multi($reqs,8) as $i=>$body) {
        $j=$body ? json_decode((string)$body,true) : null;
        if (!is_array($j) || isset($j['error']) || !array_key_exists('result',$j)) return null;
        $out[$i]=$j['result'];
      }
      return $out;
    }

    public static function bnbString($hex, string $fallback): string {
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
    public static function bnbPrefetch(array $wallets): void {
      $wallets=array_values(array_unique(array_map('strtolower',$wallets)));
      $need=[];
      foreach ($wallets as $w) {
        $c=Cache::get('bnb-archive1:'.$w,12);
        if ($c===null && empty($GLOBALS['cl_bnb_failed'][$w]) && Cache::get('bnb-fail:'.$w,30)===null) $need[]=$w;
      }
      if (!$need) return;
      if (Cache::get('bnb-archive-off',20)!==null) return;
      $deadline=microtime(true)+25;
      $locks=[]; $active=[]; $prev=[];
      foreach ($need as $w) {
        $lf=@fopen(Cache::dir().'/bnb-'.sha1($w).'.lock','c');
        if ($lf && !flock($lf,LOCK_EX|LOCK_NB)) { fclose($lf); continue; }
        $locks[]=$lf;
        $active[]=$w;
        $prev[$w]=Cache::get('bnb-archive1:'.$w,30*86400) ?? ['trades'=>[],'provider'=>'bnb-archive'];
      }
      if (!$active) return;
      try {
        $head=(int)hexdec(self::bnbArchiveBatch([['eth_blockNumber',[]]],$deadline)[0])-3;
        $calls=[];
        foreach ($active as $w) $calls[]=['eth_getTransactionCount',[$w,'0x'.dechex($head)]];
        $vals=self::bnbArchiveBatch($calls,$deadline);
        $current=[]; $hist=[]; $changed=[];
        foreach ($active as $i=>$w) {
          if ($vals[$i]===null) throw new \RuntimeException('BNB nonce unavailable');
          $current[$w]=(int)hexdec($vals[$i]);
          $hist[$w]=[$head=>$current[$w]];
          if (isset($prev[$w]['nonce']) && $prev[$w]['nonce']===$current[$w]) {
            Cache::set('bnb-archive1:'.$w,$prev[$w]);
            Cache::set('evm:bnb:'.$w,$prev[$w]);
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
        $vals=self::bnbArchiveBatch($calls,$deadline);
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
          $vals=self::bnbArchiveBatch($calls,$deadline);
          foreach ($keys as $i=>[$w,$b]) {
            if ($vals[$i]===null) throw new \RuntimeException('BNB historical nonce unavailable');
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
        foreach ($search as $s) if ($s['hi']-$s['lo']>1) throw new \RuntimeException('BNB search incomplete');

        $blocks=array_values(array_unique(array_column($search,'hi')));
        $calls=[];
        foreach ($blocks as $b) $calls[]=['eth_getBlockByNumber',['0x'.dechex($b),true]];
        $vals=self::bnbArchiveBatch($calls,$deadline);
        $bm=array_combine($blocks,$vals) ?: [];
        $found=[];
        foreach ($search as $s) {
          $b=$bm[$s['hi']] ?? null;
          if (!$b) throw new \RuntimeException('BNB block unavailable');
          foreach ($b['transactions'] as $tx) {
            if (strtolower($tx['from'] ?? '')===$s['w'] && (int)hexdec($tx['nonce'])===$s['target']-1) {
              $found[]=['w'=>$s['w'],'tx'=>$tx,'time'=>(int)hexdec($b['timestamp'])];
              break;
            }
          }
        }
        $calls=[];
        foreach ($found as $f) $calls[]=['eth_getTransactionReceipt',[$f['tx']['hash']]];
        $receipts=self::bnbArchiveBatch($calls,$deadline);
        $transfer='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
        $gmgn='0x8619026a40';
        $tokens=[]; $parsed=[];
        foreach ($found as $i=>$f) {
          $rc=$receipts[$i] ?? null;
          if (!$rc) throw new \RuntimeException('BNB receipt unavailable');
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
          $c=Cache::get('bnb-token1:'.$token,30*86400);
          if ($c!==null) { $meta[$token]=$c; continue; }
          $calls[]=['eth_call',[['to'=>$token,'data'=>'0x313ce567'],'latest']]; $keys[]=[$token,'dec'];
          $calls[]=['eth_call',[['to'=>$token,'data'=>'0x95d89b41'],'latest']]; $keys[]=[$token,'sym'];
        }
        // Metadata calls may revert for unusual tokens; use public fallback below if needed.
        try {
          $vals=$calls ? self::bnbArchiveBatch($calls,microtime(true)+8) : [];
        } catch (\Throwable $e) { $vals=[]; }
        foreach ($keys as $i=>[$token,$field]) {
          if ($field==='dec') {
            $v=$vals[$i] ?? null;
            $meta[$token]['dec']=is_string($v) && preg_match('/^0x[0-9a-fA-F]{1,64}$/',$v) ? (int)self::hexToFloat($v) : 18;
          } else {
            $meta[$token]['sym']=self::bnbString($vals[$i] ?? null,substr($token,0,6));
            if (!empty($vals[$i])) Cache::set('bnb-token1:'.$token,$meta[$token]);
          }
        }

        $byWallet=[]; foreach ($changed as $w) $byWallet[$w]=[];
        foreach ($parsed as $f) {
          $w=$f['w']; $legs=[];
          foreach ($f['legs'] as $l) {
            $token=$l['token']; $dec=$meta[$token]['dec'] ?? 18;
            $isQuote=isset(CL_EVM['bnb']['quotes'][$token]);
            $legs[]=['dir'=>$l['dir'],'token'=>$token,'symbol'=>$isQuote?CL_EVM['bnb']['quotes'][$token]:($meta[$token]['sym'] ?? substr($token,0,6)),
              'amount'=>self::hexToFloat($l['raw'])/pow(10,$dec),'quote'=>$isQuote];
          }
          $value=self::hexToFloat($f['tx']['value'] ?? '0x0');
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
                  $amount=self::hexToFloat('0x'.substr($data,64,64))/1e18;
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
          $trades=Prices::mergeTrades(self::classify('bnb',$w,$byWallet[$w]),$prev[$w]['trades'] ?? []);
          $trades=array_values(array_filter($trades,fn($t)=>$t['time']>=time()-35*86400));
          usort($trades,fn($a,$b)=>$b['time']<=>$a['time']);
          $res=['trades'=>array_slice($trades,0,500),'provider'=>'bnb-archive','nonce'=>$current[$w],'head'=>$head];
          Cache::set('bnb-archive1:'.$w,$res);
          Cache::set('evm:bnb:'.$w,$res);
        }
      } catch (\Throwable $e) {
        foreach ($active as $w) $GLOBALS['cl_bnb_failed'][$w]=true;
        foreach ($active as $w) Cache::set('bnb-fail:'.$w,['at'=>time()]);
        error_log('CopyLive BNB: '.$e->getMessage());
      } finally {
        foreach ($locks as $lf) if ($lf) { flock($lf,LOCK_UN); fclose($lf); }
      }
    }

    public static function trades(string $chain, string $wallet): array {
      if ($chain === 'bnb') {
        $w = strtolower($wallet);
        // Alchemy BNB first (once enabled on the app); otherwise public archive RPC via nonce lookup.
        $trs = self::transfersAlchemy('bnb', $wallet);
        if ($trs !== null) {
          $ck = 'evm:bnb:' . $w;
          $c = Cache::get($ck, 12);
          if ($c !== null && ($c['provider'] ?? '') === 'alchemy') return $c;
          $res = ['trades' => array_slice(self::tradesFromTransfers('bnb', $wallet, $trs), 0, 500), 'provider' => 'alchemy'];
          Cache::set($ck, $res);
          return $res;
        }
        self::bnbPrefetch([$w]);
        $cached = Cache::get('bnb-archive1:' . $w, 30 * 86400);
        if ($cached !== null) return $cached;
        $t = self::bnbLogs($wallet);
        if ($t !== null) return ['trades' => array_slice($t, 0, 30), 'provider' => 'bnb-rpc'];
        return ['trades' => [], 'provider' => 'skipped', 'error' => 'feed_unavailable'];
      }
      $ck = 'evm:' . $chain . ':' . strtolower($wallet);
      $c = Cache::get($ck, 12); if ($c !== null && empty($c['error'])) return $c;
      $trs = self::transfersAlchemy($chain, $wallet);
      if ($trs !== null) $res = ['trades' => array_slice(self::tradesFromTransfers($chain, $wallet, $trs), 0, 500), 'provider' => 'alchemy'];
      else $res = ['trades' => [], 'error' => 'feed_unavailable'];
      if ($trs === null && $c !== null) return $c;
      Cache::set($ck, $res);
      return $res;
    }


    // ---------- aggregate: 24h PnL per streamer + trending tokens (cached) ----------

    public static function bnbPrepare(array $s): void {
      // Kept for callers; BNB lookups now pick their source inside trades().
    }

}
