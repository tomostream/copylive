<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;
use RuntimeException;

final class Swap
{
    private const KYBER_ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5';
    private const LIFI_ROUTER = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
    private const EVM_NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    private const SOLANA_UNAVAILABLE = 'We could not get a quote right now. Please try again.';

    private static array $off = [];

    private static function backoff(int $attempt = 0): void
    {
        usleep((200000 << min($attempt, 3)) + random_int(0, 80000));
    }

    private static function http(string $url, ?array $post = null, int $timeout = 8): array
    {
        $ch = curl_init($url);
        $headers = ['Accept: application/json', 'User-Agent: Mozilla/5.0 (CopyLive)'];
        if (str_contains($url, 'aggregator-api.kyberswap.com')) $headers[] = 'x-client-id: copylive';
        if ($post !== null) {
            $headers[] = 'Content-Type: application/json';
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($post));
        }
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => max(1, $timeout),
            CURLOPT_CONNECTTIMEOUT => min(4, max(1, $timeout)),
            CURLOPT_ENCODING => '',
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $r = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        $j = is_string($r) ? json_decode($r, true) : null;
        return ['code' => $r === false ? 0 : $code, 'data' => is_array($j) ? $j : null];
    }

    private static function transient(array $r): bool
    {
        $c = $r['code'];
        return $c === 0 || $c === 408 || $c === 429 || $c >= 500 || !is_array($r['data']);
    }

    private static function transientRpc($err): bool
    {
        if (!is_array($err)) return true;
        $code = (int)($err['code'] ?? 0);
        $msg = strtolower((string)($err['message'] ?? ''));
        if ($code === 3 || str_contains($msg, 'revert')) return false;
        return in_array($code, [-32005, -32029, -32603, 429], true)
            || (bool)preg_match('/rate.?limit|too many|limit exceeded|capacity|timeout|timed out|internal error|temporar|unavailable|not enabled|capacity exceeded/i', $msg);
    }

    private static function providers(string $chain): array
    {
        $p = [];
        if ($chain === 'solana') {
            $k = Config::keys()['helius'];
            if ($k) $p[] = 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($k);
            $p[] = 'https://api.mainnet-beta.solana.com';
            $p[] = 'https://solana-rpc.publicnode.com';
        } else {
            $keys = Config::keys()['alchemy_keys'];
            if ($keys) {
                $start = random_int(0, count($keys) - 1);
                $keys = array_merge(array_slice($keys, $start), array_slice($keys, 0, $start));
            }
            foreach ($keys as $k) $p[] = 'https://' . CL_EVM[$chain]['alchemy'] . '.g.alchemy.com/v2/' . $k;
            if ($chain === 'base') {
                $p[] = 'https://mainnet.base.org';
                $p[] = 'https://base-rpc.publicnode.com';
            } else {
                $p[] = 'https://bsc-dataseed.bnbchain.org';
                $p[] = 'https://bsc-dataseed1.defibit.io';
                $p[] = 'https://bsc-rpc.publicnode.com';
            }
        }
        $ready = [];
        foreach ($p as $u) {
            $id = 'swap-rpc-off:' . sha1($u);
            $off = self::$off[$id] ?? Cache::get($id, 600);
            if (is_array($off) && (int)($off['until'] ?? 0) > time()) continue;
            $ready[] = $u;
        }
        return $ready ?: $p;
    }

    public static function rpc(string $chain, array $calls): array {
      $calls = array_values($calls);
      $write = false;
      foreach ($calls as $c) if (($c['method'] ?? '') === 'sendTransaction') $write = true;

      $ttl = 5;
      $cacheable = !$write && $chain !== 'solana';
      foreach ($calls as $c) {
        $data = strtolower((string)($c['params'][0]['data'] ?? ''));
        $sel = substr($data, 0, 10);
        if (($c['method'] ?? '') !== 'eth_call' || ($c['params'][1] ?? '') !== 'latest'
            || !in_array($sel, ['0xcdca1753','0xd06ca61f','0x5509a1ac','0x313ce567'], true)) {
          $cacheable = false;
          break;
        }
      }
      $ck = 'swap-rpc-quote:' . $chain . ':' . hash('sha256', json_encode($calls));
      if ($cacheable) {
        $c = Cache::get($ck, $ttl);
        if (is_array($c)) return $c;
      }

      $batch = [];
      foreach ($calls as $i => $c) $batch[] = ['jsonrpc' => '2.0', 'id' => $i, 'method' => $c['method'], 'params' => $c['params'] ?? []];

      if ($write) {
        $urls = self::providers($chain);
        foreach (array_slice($urls, 0, 2) as $url) {
          $r = Http::request($url, $batch, [], 15);
          $j = $r ? json_decode($r, true) : null;
          if (!is_array($j) || isset($j['error'])) continue;
          $out = array_fill(0, count($batch), ['error' => 'No response']);
          foreach ($j as $x) if (is_array($x) && isset($x['id']) && is_int($x['id']) && $x['id'] >= 0 && $x['id'] < count($batch)) {
            $out[$x['id']] = isset($x['error']) ? ['error' => 'RPC call failed'] : ['result' => $x['result'] ?? null];
          }
          return $out;
        }
        throw new RuntimeException('Blockchain RPC unavailable');
      }

      $out = array_fill(0, count($batch), ['error' => 'No response']);
      $pending = array_keys($batch);
      $urls = self::providers($chain);
      $deadline = microtime(true) + 20;
      $attempts = 0;
      for ($round = 0; $round < 2 && $pending; $round++) {
        foreach ($urls as $url) {
          if (!$pending || microtime(true) >= $deadline || $attempts >= 5) break 2;
          if ($attempts > 0) self::backoff(min($attempts - 1, 2));
          $attempts++;
          $sub = array_values(array_map(fn($i) => $batch[$i], $pending));
          $timeout = (int)max(1, min(7, ceil($deadline - microtime(true))));
          $r = self::http($url, $sub, $timeout);
          $j = $r['data'];
          $id = 'swap-rpc-off:' . sha1($url);
          $body = is_array($j) ? strtolower((string)json_encode($j['error'] ?? '')) : '';
          if ($r['code'] >= 200 && $r['code'] < 300 && is_array($j) && !isset($j['error']) && array_is_list($j)) {
            foreach ($j as $x) {
              if (!is_array($x) || !isset($x['id']) || !is_int($x['id']) || !in_array($x['id'], $pending, true)) continue;
              if (isset($x['error'])) {
                if (self::transientRpc($x['error'])) {
                  if (stripos((string)($x['error']['message'] ?? ''), 'not enabled') !== false) $body = 'not enabled';
                  continue;
                }
                $out[$x['id']] = ['error' => 'RPC call failed'];
                unset($pending[array_search($x['id'], $pending, true)]);
                $pending = array_values($pending);
              } elseif (array_key_exists('result', $x)) {
                $out[$x['id']] = ['result' => $x['result']];
                unset($pending[array_search($x['id'], $pending, true)]);
                $pending = array_values($pending);
              }
            }
          }
          if (str_contains($body, 'not enabled') || in_array($r['code'], [401, 403], true)) {
            $off = ['until' => time() + 600];
            self::$off[$id] = $off;
            Cache::set($id, $off);
          } elseif ($r['code'] === 429 || $r['code'] === 0 || $r['code'] >= 500) {
            $off = ['until' => time() + 15];
            Cache::set($id, $off);
          }
        }
      }
      $resolved = count($batch) - count($pending);
      if ($resolved === 0) throw new RuntimeException('Blockchain RPC unavailable');
      if ($pending) {
        foreach ($pending as $i) $out[$i] = ['error' => 'No response'];
      } elseif ($cacheable) {
        Cache::set($ck, $out);
      }
      return $out;
    }

    private static function jupiterQuote(string $input, string $output, string $amount, int $slip): array
    {
        $params = ['inputMint' => $input, 'outputMint' => $output, 'amount' => $amount, 'slippageBps' => $slip, 'restrictIntermediateTokens' => 'true'];
        $ck = 'swap-sol-quote:' . hash('sha256', json_encode($params));
        $cached = Cache::get($ck, 5);
        if (is_array($cached)) return $cached;

        $hosts = ['https://lite-api.jup.ag', 'https://lite-api.jup.ag', 'https://api.jup.ag'];
        $transient = false;
        for ($i = 0; $i < count($hosts); $i++) {
            if ($i > 0 && $transient) self::backoff($i - 1);
            $r = self::http($hosts[$i] . '/swap/v1/quote?' . http_build_query($params), null, $i === 0 ? 8 : 7);
            $j = $r['data'];
            if ($r['code'] >= 200 && $r['code'] < 300 && is_array($j) && !empty($j['outAmount']) && ctype_digit((string)$j['outAmount']) && (string)$j['outAmount'] !== '0') {
                $out = ['quote' => $j];
                Cache::set($ck, $out);
                return $out;
            }
            $transient = self::transient($r);
            // Include every supported venue, including pump.fun and other launchpads.
            unset($params['restrictIntermediateTokens']);
        }
        throw new RuntimeException($transient ? self::SOLANA_UNAVAILABLE : 'No route available for this token');
    }

    private static function words($hex): array
    {
        if (!is_string($hex) || !preg_match('/^0x[0-9a-fA-F]+$/', $hex)) return [];
        $h = substr($hex, 2);
        if (strlen($h) % 64 !== 0) return [];
        return str_split($h, 64);
    }

    private static function launchpad(string $token): ?array
    {
        $ck = 'swap-launchpad:' . strtolower($token);
        $c = Cache::get($ck, 60);
        if (is_array($c)) return $c['launchpad'];
        $arg = str_pad(strtolower(substr($token, 2)), 64, '0', STR_PAD_LEFT);
        $pad = null;
        try {
            $r = self::rpc('bnb', [
                ['method' => 'eth_call', 'params' => [['to' => '0xF251F83e40a78868FcfA3FA4599Dad6494E46034', 'data' => '0x1f69565f' . $arg], 'latest']],
                ['method' => 'eth_call', 'params' => [['to' => '0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0', 'data' => '0x5c4bc504' . $arg], 'latest']],
            ]);
            $four = self::words($r[0]['result'] ?? null);
            $flap = self::words($r[1]['result'] ?? null);
            if (count($four) >= 12 && trim($four[1], '0') !== '' && trim($four[11], '0') === '') {
                $pad = ['name' => 'Four.meme', 'url' => 'https://four.meme/token/' . $token];
            } elseif (count($flap) >= 1 && in_array(ltrim($flap[0], '0'), ['1', '2'], true)) {
                $pad = ['name' => 'Flap', 'url' => 'https://flap.sh/bnb/' . $token];
            }
        } catch (\Throwable $e) {
            return null;
        }
        Cache::set($ck, ['launchpad' => $pad]);
        return $pad;
    }

    private static function kyberQuote(string $chain, string $token, string $side, string $amount, bool $fresh = false): ?array
    {
        $net = $chain === 'bnb' ? 'bsc' : 'base';
        $token = strtolower($token);
        $in = $side === 'buy' ? self::EVM_NATIVE : $token;
        $out = $side === 'buy' ? $token : self::EVM_NATIVE;
        $params = ['tokenIn' => $in, 'tokenOut' => $out, 'amountIn' => $amount, 'gasInclude' => 'true'];
        $ck = 'swap-evm-quote:' . $chain . ':' . hash('sha256', json_encode($params));
        if (!$fresh) {
            $c = Cache::get($ck, 5);
            if (is_array($c)) return $c['quote'];
        }
        for ($i = 0; $i < 2; $i++) {
            if ($i > 0) self::backoff($i - 1);
            $r = self::http("https://aggregator-api.kyberswap.com/$net/api/v1/routes?" . http_build_query($params), null, 7);
            $d = $r['data']['data'] ?? null;
            $rs = is_array($d) ? ($d['routeSummary'] ?? null) : null;
            if ($r['code'] === 200 && is_array($rs) && isset($rs['amountOut']) && preg_match('/^[1-9][0-9]*$/', (string)$rs['amountOut'])
                && strtolower((string)($d['routerAddress'] ?? '')) === strtolower(self::KYBER_ROUTER)
                && strtolower((string)($rs['tokenIn'] ?? '')) === $in
                && strtolower((string)($rs['tokenOut'] ?? '')) === $out
                && (string)($rs['amountIn'] ?? '') === $amount) {
                $id = hash('sha256', $chain . json_encode($rs));
                Cache::set('swap-kyber:' . $chain . ':' . $id, [
                    'summary' => $rs, 'token' => $token, 'side' => $side, 'amount' => $amount, 'at' => time(),
                ]);
                $labels = [];
                foreach (($rs['route'] ?? []) as $leg) foreach ((array)$leg as $hop) {
                    $ex = strtolower((string)($hop['exchange'] ?? ''));
                    if ($ex === '') continue;
                    $label = match (true) {
                        $ex === 'flap' => 'Flap',
                        str_contains($ex, 'four') => 'Four.meme',
                        str_starts_with($ex, 'pancake') => 'PancakeSwap',
                        str_starts_with($ex, 'uniswap') => 'Uniswap',
                        str_starts_with($ex, 'solidly') || str_starts_with($ex, 'aerodrome') => $chain === 'base' ? 'Aerodrome' : ucfirst($ex),
                        default => ucfirst($ex),
                    };
                    $labels[$label] = true;
                }
                $impact = null;
                $a = (float)($rs['amountInUsd'] ?? 0);
                $b = (float)($rs['amountOutUsd'] ?? 0);
                if ($a > 0 && $b > 0) $impact = max(0, (1 - $b / $a) * 100);
                $q = ['id' => $id, 'out' => (string)$rs['amountOut'], 'router' => self::KYBER_ROUTER,
                    'route' => 'KyberSwap · ' . (implode(' → ', array_keys($labels)) ?: 'KyberSwap'), 'impact' => $impact];
                Cache::set($ck, ['quote' => $q]);
                return $q;
            }
            if (!self::transient($r)) return null;
        }
        throw new RuntimeException(self::SOLANA_UNAVAILABLE);
    }

    private static function decimalFromHex(string $hex): ?string
    {
        if (!preg_match('/^0x[0-9a-fA-F]+$/', $hex)) return null;
        $dec = '0';
        foreach (str_split(substr($hex, 2)) as $ch) {
            $carry = (int)hexdec($ch);
            $digits = '';
            for ($i = strlen($dec) - 1; $i >= 0; $i--) {
                $v = (int)$dec[$i] * 16 + $carry;
                $digits .= (string)($v % 10);
                $carry = intdiv($v, 10);
            }
            while ($carry > 0) {
                $digits .= (string)($carry % 10);
                $carry = intdiv($carry, 10);
            }
            $dec = ltrim(strrev($digits), '0');
            if ($dec === '') $dec = '0';
        }
        return $dec;
    }

    private static function lifi(string $chain, string $token, string $side, string $amount, int $slip, ?string $user = null): ?array
    {
        $zero = '0x0000000000000000000000000000000000000000';
        $token = strtolower($token);
        $in = $side === 'buy' ? $zero : $token;
        $out = $side === 'buy' ? $token : $zero;
        $idChain = $chain === 'bnb' ? 56 : 8453;
        $address = strtolower($user ?? '0x1111111111111111111111111111111111111111');
        $params = [
            'fromChain' => $idChain, 'toChain' => $idChain, 'fromToken' => $in, 'toToken' => $out,
            'fromAmount' => $amount, 'fromAddress' => $address, 'toAddress' => $address,
            'slippage' => rtrim(rtrim(number_format($slip / 10000, 4, '.', ''), '0'), '.'),
        ];
        $ck = 'swap-lifi:' . hash('sha256', json_encode($params));
        $cached = Cache::get($ck, 5);
        if (is_array($cached)) return $user !== null ? ($cached['transaction'] ?? null) : $cached['quote'];

        for ($i = 0; $i < 2; $i++) {
            if ($i > 0) self::backoff($i);
            $r = self::http('https://li.quest/v1/quote?' . http_build_query($params), null, 8);
            $j = $r['data'];
            $a = is_array($j) ? ($j['action'] ?? []) : [];
            $e = is_array($j) ? ($j['estimate'] ?? []) : [];
            $tx = is_array($j) ? ($j['transactionRequest'] ?? []) : [];
            $value = isset($tx['value']) && is_string($tx['value']) ? self::decimalFromHex($tx['value']) : '0';
            if ($r['code'] === 200 && is_array($j)
                && (int)($a['fromChainId'] ?? 0) === $idChain && (int)($a['toChainId'] ?? 0) === $idChain
                && strtolower((string)($a['fromToken']['address'] ?? '')) === $in
                && strtolower((string)($a['toToken']['address'] ?? '')) === $out
                && (string)($a['fromAmount'] ?? '') === $amount
                && strtolower((string)($tx['to'] ?? '')) === strtolower(self::LIFI_ROUTER)
                && strtolower((string)($e['approvalAddress'] ?? '')) === strtolower(self::LIFI_ROUTER)
                && strtolower((string)($tx['from'] ?? '')) === $address
                && (int)($tx['chainId'] ?? 0) === $idChain
                && $value === ($side === 'buy' ? $amount : '0')
                && is_string($tx['data'] ?? null) && preg_match('/^0x(?:[0-9a-fA-F]{2})+$/', $tx['data'])
                && preg_match('/^[1-9][0-9]*$/', (string)($e['toAmount'] ?? ''))) {
                $id = hash('sha256', 'lifi:' . $chain . ':' . $token . ':' . $side . ':' . $amount . ':' . $e['toAmount']);
                $ain = (float)($e['fromAmountUSD'] ?? 0);
                $aout = (float)($e['toAmountUSD'] ?? 0);
                $pad = $chain === 'bnb' && $user === null ? self::launchpad($token) : null;
                $q = [
                    'id' => $id, 'out' => (string)$e['toAmount'], 'router' => self::LIFI_ROUTER,
                    'route' => 'LI.FI' . ($pad ? ' . ' . $pad['name'] : ''),
                    'impact' => $ain > 0 && $aout > 0 ? max(0, (1 - $aout / $ain) * 100) : null,
                ];
                $q['route'] = str_replace(' . ', ' · ', $q['route']);
                $transaction = ['to' => self::LIFI_ROUTER, 'data' => $tx['data'], 'value' => $value, 'out' => (string)$e['toAmount']];
                Cache::set('swap-lifi-id:' . $chain . ':' . $id, ['token' => $token, 'side' => $side, 'amount' => $amount]);
                Cache::set($ck, ['quote' => $q, 'transaction' => $transaction]);
                return $user !== null ? $transaction : $q;
            }
            if (!self::transient($r)) {
                Cache::set($ck, ['quote' => null]);
                return null;
            }
        }
        throw new RuntimeException(self::SOLANA_UNAVAILABLE);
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
        $pairs = [];
        $dexOk = false;
        for ($i = 0; $i < 2; $i++) {
          if ($i > 0) self::backoff($i - 1);
          $r = Http::request('https://api.dexscreener.com/tokens/v1/' . $dex . '/' . rawurlencode($token), null, [], 5);
          $decoded = $r ? json_decode($r, true) : null;
          if (is_array($decoded)) { $pairs = $decoded; $dexOk = true; break; }
        }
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
        try {
          $out['prices'] = Prices::nativePrices();
        } catch (\Throwable $e) {
          $out['prices'] = ['SOL' => null, 'ETH' => null, 'BNB' => null];
        }
        if ($dexOk) Cache::set($ck, $out);
        return $out;
      }
      if ($chain === 'solana' && $op === 'quote') {
        foreach (['inputMint','outputMint'] as $k) if (!$valid($in[$k] ?? null)) throw new RuntimeException('Invalid token');
        $amount = (string)($in['amount'] ?? '');
        if (!preg_match('/^[1-9][0-9]{0,30}$/', $amount)) throw new RuntimeException('Invalid amount');
        $slip = (int)($in['slippageBps'] ?? 100);
        if ($slip < 1 || $slip > 5000) throw new RuntimeException('Invalid slippage');
        return self::jupiterQuote($in['inputMint'], $in['outputMint'], $amount, $slip);
      }
      if ($chain === 'solana' && $op === 'build') {
        $q = $in['quote'] ?? null; $user = $in['user'] ?? '';
        if (!is_array($q) || !$valid($user) || empty($q['outAmount'])) throw new RuntimeException('Invalid swap request');
        $body = ['quoteResponse' => $q, 'userPublicKey' => $user, 'wrapAndUnwrapSol' => true, 'dynamicComputeUnitLimit' => true,
          'prioritizationFeeLamports' => ['priorityLevelWithMaxLamports' => ['maxLamports' => 1000000, 'priorityLevel' => 'high']]];
        $j = null;
        foreach (['https://lite-api.jup.ag', 'https://lite-api.jup.ag', 'https://api.jup.ag'] as $i => $host) {
          if ($i > 0) self::backoff($i - 1);
          $r = self::http($host . '/swap/v1/swap', $body, 10);
          $j = $r['data'];
          if ($r['code'] >= 200 && $r['code'] < 300 && is_array($j) && !empty($j['swapTransaction'])) break;
          $j = null;
          if (!self::transient($r)) break;
        }
        if (!is_array($j) || empty($j['swapTransaction'])) throw new RuntimeException('We could not prepare this swap. Please try again.');
        return ['transaction' => $j['swapTransaction']];
      }

      if (in_array($chain, ['base', 'bnb'], true) && in_array($op, ['quote', 'build'], true)) {
        $token = $in['token'] ?? '';
        $side = $in['side'] ?? '';
        $amount = (string)($in['amount'] ?? '');
        $slip = (int)($in['slippageBps'] ?? 100);
        if (!$valid($token)) throw new RuntimeException('Invalid token');
        if (!in_array($side, ['buy', 'sell'], true)) throw new RuntimeException('Invalid request');
        if (!preg_match('/^[1-9][0-9]{0,77}$/', $amount)) throw new RuntimeException('Invalid amount');
        if ($slip < 1 || $slip > 5000) throw new RuntimeException('Invalid slippage');
        if ($op === 'quote') {
          $combinedKey = 'swap-evm-combined:' . hash('sha256', json_encode([$chain, strtolower($token), $side, $amount, $slip]));
          $combined = Cache::get($combinedKey, 5);
          if (is_array($combined)) return ['quote' => $combined];
          $quoteError = null;
          try {
            $q = self::kyberQuote($chain, $token, $side, $amount);
          } catch (RuntimeException $e) {
            $quoteError = $e;
            $q = null;
          }
          if (!$q) {
            try {
              $q = self::lifi($chain, $token, $side, $amount, $slip);
            } catch (RuntimeException $e) {
              $quoteError = $e;
            }
          }
          if ($q) {
            Cache::set($combinedKey, $q);
            return ['quote' => $q];
          }
          if ($quoteError !== null) {
            $pad = $chain === 'bnb' ? self::launchpad($token) : null;
            if ($pad) return ['unavailable' => true, 'launchpad' => $pad];
            throw $quoteError;
          }
          return ['unavailable' => true, 'launchpad' => $chain === 'bnb' ? self::launchpad($token) : null];
        }
        $user = $in['user'] ?? '';
        $qid = $in['quoteId'] ?? '';
        if (!$valid($user) || !is_string($qid) || !preg_match('/^[a-f0-9]{64}$/', $qid)) throw new RuntimeException('Invalid swap request');
        $router = strtolower((string)($in['router'] ?? ''));
        if ($router === strtolower(self::LIFI_ROUTER)
            || ($router === '' && Cache::get('swap-lifi-id:' . $chain . ':' . $qid, 600) !== null)) {
          $transaction = self::lifi($chain, $token, $side, $amount, $slip, $user);
          if (!$transaction) throw new RuntimeException('We could not prepare this swap. Please try again.');
          return $transaction;
        }
        if ($router !== '' && $router !== strtolower(self::KYBER_ROUTER)) throw new RuntimeException('Invalid swap request');
        $stored = Cache::get('swap-kyber:' . $chain . ':' . $qid, 30);
        if (!is_array($stored)) {
          $fresh = self::kyberQuote($chain, $token, $side, $amount, true);
          if (!$fresh) throw new RuntimeException(self::SOLANA_UNAVAILABLE);
          $stored = Cache::get('swap-kyber:' . $chain . ':' . $fresh['id'], 30);
          $qid = $fresh['id'];
        }
        if (!is_array($stored) || $stored['token'] !== strtolower($token) || $stored['side'] !== $side || $stored['amount'] !== $amount) {
          throw new RuntimeException('Invalid swap request');
        }
        $net = $chain === 'bnb' ? 'bsc' : 'base';
        $body = ['routeSummary' => $stored['summary'], 'sender' => $user, 'recipient' => $user,
          'slippageTolerance' => $slip, 'deadline' => time() + 600, 'source' => 'copylive'];
        for ($i = 0; $i < 3; $i++) {
          if ($i > 0) self::backoff($i - 1);
          $r = self::http("https://aggregator-api.kyberswap.com/$net/api/v1/route/build", $body, 10);
          $d = $r['data']['data'] ?? null;
          if ($r['code'] === 200 && is_array($d) && strtolower((string)($d['routerAddress'] ?? '')) === strtolower(self::KYBER_ROUTER)
              && is_string($d['data'] ?? null) && preg_match('/^0x(?:[0-9a-fA-F]{2})+$/', $d['data'])
              && (string)($d['transactionValue'] ?? '') === ($side === 'buy' ? $amount : '0')) {
            $builtOut = (string)($d['amountOut'] ?? '');
            if (!preg_match('/^[1-9][0-9]*$/', $builtOut)) break;
            return ['to' => self::KYBER_ROUTER, 'data' => $d['data'], 'value' => (string)$d['transactionValue'], 'out' => $builtOut];
          }
          if (!self::transient($r)) break;
        }
        throw new RuntimeException('We could not prepare this swap. Please try again.');
      }
      throw new RuntimeException('Unknown swap operation');
    }
}
