<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Config;
use CopyLive\Api\Http;
use RuntimeException;

final class Swap
{
    public static function rpc(string $chain, array $calls): array {
      $urls = [];
      if ($chain === 'solana') {
        $k = Config::keys()['helius'];
        if ($k) $urls[] = 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($k);
        $urls[] = 'https://api.mainnet-beta.solana.com';
      } else {
        foreach (array_slice(Config::keys()['alchemy_keys'], 0, 2) as $k) $urls[] = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $k;
        $urls[] = $chain === 'base' ? 'https://mainnet.base.org' : 'https://bsc-dataseed.bnbchain.org';
      }
      $batch = [];
      foreach (array_values($calls) as $i => $c) $batch[] = ['jsonrpc' => '2.0', 'id' => $i, 'method' => $c['method'], 'params' => $c['params'] ?? []];
      foreach ($urls as $url) {
        $r = Http::request($url, $batch, [], 15);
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
    public static function handle(): array {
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
        return ['results' => self::rpc($chain, $calls)];
      }
      if ($op === 'market') {
        $token = $in['token'] ?? '';
        if (!$valid($token)) throw new RuntimeException('Invalid token');
        $ck = 'swap-market:' . $chain . ':' . $token;
        $c = Cache::get($ck, 30); if ($c !== null) return $c;
        $dex = $chain === 'bnb' ? 'bsc' : $chain;
        $r = Http::request('https://api.dexscreener.com/tokens/v1/' . $dex . '/' . rawurlencode($token), null, [], 8);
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
          $meta = Cache::get('swap-dec:' . $token, 86400);
          if ($meta === null) {
            $a = self::rpc('solana', [['method' => 'getAccountInfo', 'params' => [$token, ['encoding' => 'jsonParsed']]]])[0];
            $d = $a['result']['value']['data']['parsed']['info']['decimals'] ?? null;
            if ($d !== null) { $meta = ['decimals' => (int)$d]; Cache::set('swap-dec:' . $token, $meta); }
          }
          $out['decimals'] = $meta['decimals'] ?? null;
        }
        $out['prices'] = Prices::nativePrices();
        Cache::set($ck, $out);
        return $out;
      }
      if ($chain === 'solana' && $op === 'quote') {
        foreach (['inputMint','outputMint'] as $k) if (!$valid($in[$k] ?? null)) throw new RuntimeException('Invalid token');
        $amount = (string)($in['amount'] ?? '');
        if (!preg_match('/^[1-9][0-9]{0,30}$/', $amount)) throw new RuntimeException('Invalid amount');
        $slip = (int)($in['slippageBps'] ?? 100);
        if ($slip < 1 || $slip > 5000) throw new RuntimeException('Invalid slippage');
        $q = http_build_query(['inputMint' => $in['inputMint'], 'outputMint' => $in['outputMint'], 'amount' => $amount, 'slippageBps' => $slip, 'restrictIntermediateTokens' => 'true']);
        $r = Http::request('https://lite-api.jup.ag/swap/v1/quote?' . $q, null, [], 12, true);
        $j = $r ? json_decode($r, true) : null;
        if (!is_array($j) || empty($j['outAmount'])) throw new RuntimeException(is_array($j) && !empty($j['error']) && is_string($j['error']) ? $j['error'] : 'No Jupiter route available');
        return ['quote' => $j];
      }
      if ($chain === 'solana' && $op === 'build') {
        $q = $in['quote'] ?? null; $user = $in['user'] ?? '';
        if (!is_array($q) || !$valid($user) || empty($q['outAmount'])) throw new RuntimeException('Invalid swap request');
        $body = ['quoteResponse' => $q, 'userPublicKey' => $user, 'wrapAndUnwrapSol' => true, 'dynamicComputeUnitLimit' => true,
          'prioritizationFeeLamports' => ['priorityLevelWithMaxLamports' => ['maxLamports' => 1000000, 'priorityLevel' => 'high']]];
        $r = Http::request('https://lite-api.jup.ag/swap/v1/swap', $body, [], 15, true);
        $j = $r ? json_decode($r, true) : null;
        if (!is_array($j) || empty($j['swapTransaction'])) throw new RuntimeException(is_array($j) && !empty($j['error']) && is_string($j['error']) ? $j['error'] : 'Could not build Jupiter swap');
        return ['transaction' => $j['swapTransaction']];
      }
      throw new RuntimeException('Unknown swap operation');
    }
}
