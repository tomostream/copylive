<?php

declare(strict_types=1);

namespace CopyLive\Api\Providers;

use CopyLive\Api\Cache;
use CopyLive\Api\Config;
use CopyLive\Api\Http;
use RuntimeException;

final class TokenInfo
{
    private static function num($v): ?float
    {
        if ($v === null || !is_numeric($v)) return null;
        $n = (float)$v;
        return is_finite($n) ? $n : null;
    }

    private static function decode($v): array
    {
        if (!is_string($v)) return [];
        $d = json_decode($v, true);
        return is_array($d) ? $d : [];
    }

    private static function time($v): ?int
    {
        if (empty($v) || (!is_string($v) && !is_numeric($v))) return null;
        if (is_numeric($v)) {
            $n = (float)$v;
            $n = $n > 100000000000 ? $n / 1000 : $n;
            $t = (int)$n;
        } else {
            $t = strtotime((string)$v);
        }
        return $t && $t > 0 && $t <= time() + 300 ? (int)$t : null;
    }

    private static function image($v): ?string
    {
        if (!is_string($v) || $v === '' || $v === 'missing.png') return null;
        if (str_starts_with($v, 'ipfs://')) $v = 'https://ipfs.io/ipfs/' . substr($v, 7);
        return Http::safeUrl($v);
    }

    private static function flap(string $html, string $mint): array
    {
        $flight = '';
        $chunks = explode('self.__next_f.push(', $html);
        array_shift($chunks);
        foreach ($chunks as $chunk) {
            $end = strpos($chunk, '<' . '/script>');
            if ($end === false) continue;
            $decoded = json_decode(rtrim(substr($chunk, 0, $end), ')'), true);
            if (is_array($decoded) && isset($decoded[1]) && is_string($decoded[1])) $flight .= $decoded[1];
        }

        for ($level = 0; $level < 4 && $flight !== ''; $level++) {
            $p = strpos($flight, '"coin":{"name"');
            if ($p !== false) {
                $start = $p + strlen('"coin":');
                $depth = 0; $quoted = false; $length = strlen($flight);
                for ($i = $start; $i < $length; $i++) {
                    $c = $flight[$i];
                    if ($quoted) {
                        if (ord($c) === 92) $i++;
                        elseif ($c === '"') $quoted = false;
                    } elseif ($c === '"') $quoted = true;
                    elseif ($c === '{') $depth++;
                    elseif ($c === '}' && --$depth === 0) {
                        $coin = self::decode(substr($flight, $start, $i - $start + 1));
                        if (is_string($coin['address'] ?? null) && strcasecmp($coin['address'], $mint) === 0) return $coin;
                        break 2;
                    }
                }
            }
            $flight = stripcslashes($flight);
        }

        if (stripos($html, 'https://flap.sh/bnb/' . $mint) !== false
            && preg_match('~https://flap\.mypinata\.cloud/ipfs/[a-zA-Z0-9]+~', $html, $m)) {
            return ['image' => $m[0]];
        }
        return [];
    }

    private static function evmText($hex): ?string
    {
        if (!is_string($hex) || !preg_match('/^0x(?:[0-9a-fA-F]{2})+$/', $hex)) return null;
        $bin = hex2bin(substr($hex, 2));
        if ($bin === false) return null;
        if (strlen($bin) >= 64) {
            $offset = hexdec(bin2hex(substr($bin, 0, 32)));
            if ($offset >= 32 && $offset + 32 <= strlen($bin)) {
                $len = (int)hexdec(bin2hex(substr($bin, (int)$offset, 32)));
                $bin = substr($bin, (int)$offset + 32, $len);
            } else {
                $bin = rtrim($bin, "\0");
            }
        }
        $bin = trim(rtrim((string)$bin, "\0"));
        return $bin !== '' && preg_match('//u', $bin) ? $bin : null;
    }

    public static function fetch(): array
    {
        $chain = strtolower((string)($_GET['chain'] ?? ''));
        $mint = (string)($_GET['token'] ?? '');
        if (!in_array($chain, ['solana', 'base', 'bnb'], true)) throw new RuntimeException('Invalid chain');
        $valid = $chain === 'solana' ? preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $mint) : preg_match('/^0x[a-fA-F0-9]{40}$/', $mint);
        if (!$valid) throw new RuntimeException('Invalid token');

        $ck = 'token-info2:' . $chain . ':' . ($chain === 'solana' ? $mint : strtolower($mint));
        $c = Cache::get($ck, 45);
        if (is_array($c)) {
            $c['links'] = (object)($c['links'] ?? []);
            return $c;
        }

        $dex = $chain === 'bnb' ? 'bsc' : $chain;
        $same = static fn($a): bool => is_string($a) && ($chain === 'solana' ? $a === $mint : strtolower($a) === strtolower($mint));
        $q = static fn(string $url): array => ['url' => $url];
        $enc = rawurlencode($mint);
        $keys = Config::keys();

        $out = [
            'chain' => $chain, 'mint' => $mint, 'name' => null, 'symbol' => null, 'image' => null,
            'price' => null, 'change24h' => null, 'marketCap' => null, 'isFdv' => false,
            'liquidity' => null, 'volume24h' => null, 'holders' => null, 'createdAt' => null,
            'links' => [], 'dexUrl' => null,
        ];
        $links = [];
        $add = static function ($k, $u) use (&$links): void {
            $safe = Http::safeUrl($u);
            if ($safe && empty($links[$k])) $links[$k] = $safe;
        };
        $socials = static function (array $d, array $map = ['x' => 'twitter', 'website' => 'website', 'telegram' => 'telegram', 'discord' => 'discord']) use ($add): void {
            foreach ($map as $k => $field) $add($k, $d[$field] ?? null);
        };
        $merge = static function (array $d) use (&$out): void {
            foreach (['name', 'symbol'] as $k) {
                $v = $d[$k] ?? null;
                if ($out[$k] === null && is_string($v) && trim($v) !== '') $out[$k] = trim($v);
            }
            if ($out['image'] === null) $out['image'] = self::image($d['image'] ?? null);
            foreach (['price', 'change24h', 'marketCap', 'liquidity', 'volume24h', 'holders'] as $k) {
                $n = self::num($d[$k] ?? null);
                if ($k === 'price' && $n !== null && $n <= 0) $n = null;
                if (in_array($k, ['marketCap', 'liquidity', 'volume24h', 'holders'], true) && $n !== null && $n < 0) $n = null;
                if ($out[$k] === null && $n !== null) {
                    $out[$k] = $k === 'holders' ? (int)$n : $n;
                    if ($k === 'marketCap') $out['isFdv'] = false;
                }
            }
            if ($out['marketCap'] !== null && $out['isFdv'] && isset($d['marketCap']) && ($mc = self::num($d['marketCap'])) !== null && $mc > 0) {
                $out['marketCap'] = $mc;
                $out['isFdv'] = false;
            }
            if ($out['marketCap'] === null && ($fdv = self::num($d['fdv'] ?? null)) !== null && $fdv > 0) {
                $out['marketCap'] = $fdv;
                $out['isFdv'] = true;
            }
            $created = self::time($d['createdAt'] ?? null);
            if ($created !== null) $out['createdAt'] = $out['createdAt'] === null ? $created : min($out['createdAt'], $created);
        };
        $missing = static function (array $fields) use (&$out): bool {
            foreach ($fields as $f) if ($out[$f] === null) return true;
            return false;
        };
        $all = ['name', 'symbol', 'image', 'price', 'change24h', 'marketCap', 'liquidity', 'volume24h', 'holders', 'createdAt'];

        $useDex = static function (array $pairs) use ($dex, $same, $merge, $add, &$out): array {
            $base = [];
            $quote = [];
            foreach ($pairs as $p) {
                if (!is_array($p) || ($p['chainId'] ?? '') !== $dex) continue;
                if ($same($p['baseToken']['address'] ?? null)) $base[] = $p;
                elseif ($same($p['quoteToken']['address'] ?? null)) $quote[] = $p;
            }
            $isQuote = !$base;
            $list = $base ?: $quote;
            $score = static fn(array $p): array => [
                (float)($p['liquidity']['usd'] ?? 0),
                (float)($p['volume']['h24'] ?? 0),
            ];
            usort($list, static fn($a, $b) => $score($b) <=> $score($a));
            $volume = null;
            foreach ($list as $p) {
                $v = self::num($p['volume']['h24'] ?? null);
                if ($v !== null) $volume = (float)$volume + $v;
            }
            foreach ($list as $i => $p) {
                $tok = $isQuote ? $p['quoteToken'] : $p['baseToken'];
                $price = self::num($p['priceUsd'] ?? null);
                if ($isQuote) {
                    $native = self::num($p['priceNative'] ?? null);
                    $price = $price !== null && $native !== null && $native > 0 ? $price / $native : null;
                }
                $d = [
                    'name' => $tok['name'] ?? null,
                    'symbol' => $tok['symbol'] ?? null,
                    'price' => $price,
                    'createdAt' => $p['pairCreatedAt'] ?? null,
                    'liquidity' => $p['liquidity']['usd'] ?? null,
                    'volume24h' => $i === 0 ? $volume : null,
                ];
                if (!$isQuote) {
                    $d += [
                        'image' => $p['info']['imageUrl'] ?? null,
                        'change24h' => $p['priceChange']['h24'] ?? null,
                        'marketCap' => $p['marketCap'] ?? null,
                        'fdv' => $p['fdv'] ?? null,
                    ];
                    foreach ((array)($p['info']['websites'] ?? []) as $w) if (is_array($w)) $add('website', $w['url'] ?? null);
                    foreach ((array)($p['info']['socials'] ?? []) as $soc) {
                        if (!is_array($soc)) continue;
                        $type = strtolower((string)($soc['type'] ?? ''));
                        $k = in_array($type, ['twitter', 'x'], true) ? 'x' : $type;
                        if (in_array($k, ['x', 'telegram', 'discord'], true)) $add($k, $soc['url'] ?? null);
                    }
                }
                // Lower-ranked pools may fill metadata, but should not replace the main pool's liquidity.
                $outBefore = $out;
                $merge($d);
                if ($i > 0 && $outBefore['liquidity'] === null && isset($list[0]['liquidity']['usd'])) $out['liquidity'] = $outBefore['liquidity'];
            }
            if ($list && $out['dexUrl'] === null) $out['dexUrl'] = Http::safeUrl($list[0]['url'] ?? null);
            return $list;
        };

        $useJup = static function (array $jl) use ($same, $merge, $socials): bool {
            foreach ($jl as $j) {
                if (!is_array($j) || !$same($j['id'] ?? null)) continue;
                $st = is_array($j['stats24h'] ?? null) ? $j['stats24h'] : [];
                $volume = isset($st['buyVolume']) || isset($st['sellVolume'])
                    ? (float)($st['buyVolume'] ?? 0) + (float)($st['sellVolume'] ?? 0) : null;
                $merge([
                    'name' => $j['name'] ?? null, 'symbol' => $j['symbol'] ?? null, 'image' => $j['icon'] ?? null,
                    'price' => $j['usdPrice'] ?? null, 'change24h' => $st['priceChange'] ?? null,
                    'marketCap' => $j['mcap'] ?? null, 'fdv' => $j['fdv'] ?? null,
                    'liquidity' => $j['liquidity'] ?? null, 'volume24h' => $volume,
                    'holders' => $j['holderCount'] ?? null,
                    'createdAt' => $j['createdAt'] ?? ($j['firstPool']['createdAt'] ?? null),
                ]);
                if (!empty($j['firstPool']['createdAt'])) $merge(['createdAt' => $j['firstPool']['createdAt']]);
                $socials($j);
                return true;
            }
            return false;
        };

        $dexLatest = 'https://api.dexscreener.com/latest/dex/tokens/' . $enc;
        $dexChain = 'https://api.dexscreener.com/tokens/v1/' . $dex . '/' . $enc;
        $jupUrl = 'https://lite-api.jup.ag/tokens/v2/search?query=' . $enc;
        $reqs = ['dex' => $q($dexChain)];
        if ($chain === 'solana') {
            $reqs['jup'] = $q($jupUrl);
        } else {
            $id = $chain === 'base' ? '8453' : '56';
            $reqs['holders'] = $q('https://api.gopluslabs.io/api/v1/token_security/' . $id . '?contract_addresses=' . $enc);
        }
        $res = Http::multi($reqs, 4);
        $pairs = $useDex(self::decode($res['dex'] ?? null));
        $jupFound = false;
        if ($chain === 'solana') {
            $jupFound = $useJup(self::decode($res['jup'] ?? null));
        } else {
            $gp = self::decode($res['holders'] ?? null);
            $g = is_array($gp['result'] ?? null) ? ($gp['result'][strtolower($mint)] ?? []) : [];
            if (is_array($g)) {
                $merge([
                    'holders' => $g['holder_count'] ?? null,
                    'name' => $g['token_name'] ?? null,
                    'symbol' => $g['token_symbol'] ?? null,
                ]);
            }
        }

        $marketFields = ['name', 'symbol', 'image', 'price', 'change24h', 'marketCap', 'liquidity', 'volume24h', 'createdAt'];
        $gecko = 'https://api.geckoterminal.com/api/v2/networks/' . $dex . '/tokens/' . $enc;
        $dexIds = array_map(static fn($p) => strtolower((string)($p['dexId'] ?? '')), $pairs);
        $isFlap = $chain === 'bnb' && (in_array('flapsh', $dexIds, true) || preg_match('/7777$/', $mint));
        $isFour = $chain === 'bnb' && (in_array('fourmeme', $dexIds, true) || preg_match('/(?:4444|ffff)$/i', $mint));

        // Fetch independent fallback sources together, then merge them in priority order.
        $second = [];
        if (!$pairs) $second['dex2'] = $q($dexLatest);
        $geckoFields = $isFlap ? array_values(array_diff($marketFields, ['image'])) : $marketFields;
        if ($missing($geckoFields)) {
            $second['gecko'] = $q($gecko . '/pools?include=base_token,quote_token');
        }
        if ($missing(['name', 'symbol']) || (!$isFlap && $missing(['image'])) || ($missing(['holders']) && $chain !== 'solana')) {
            $second['geckoInfo'] = $q($gecko . '/info');
        }
        if ($chain === 'solana') {
            if (!$jupFound && !isset($res['jup'])) $second['jup'] = $q($jupUrl);
            if ($missing(['name', 'symbol', 'image', 'price', 'marketCap', 'createdAt'])) {
                $second['pump'] = $q('https://frontend-api-v3.pump.fun/coins/' . $enc);
                if (($keys['helius'] ?? '') !== '') {
                    $second['helius'] = [
                        'url' => 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($keys['helius']),
                        'post' => ['jsonrpc' => '2.0', 'id' => 'token', 'method' => 'getAsset', 'params' => ['id' => $mint]],
                    ];
                }
            } elseif (!$jupFound) {
                // Keep using Helius for social metadata when the indexers have none.
                if (empty($links) && ($keys['helius'] ?? '') !== '') {
                    $second['helius'] = [
                        'url' => 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($keys['helius']),
                        'post' => ['jsonrpc' => '2.0', 'id' => 'token', 'method' => 'getAsset', 'params' => ['id' => $mint]],
                    ];
                }
            }
        } elseif ($chain === 'bnb' && $missing(array_merge($marketFields, ['holders']))) {
            if ($isFlap || (!$pairs && !$isFour)) $second['flap'] = $q('https://flap.sh/bnb/' . strtolower($mint));
            if ($isFour || (!$pairs && !$isFlap)) $second['four'] = $q('https://four.meme/meme-api/v1/private/token/get?address=' . strtolower($mint));
        }

        $marketId = ['solana' => 'CT_501', 'bnb' => '56', 'base' => '8453'][$chain];
        if ($missing(['price', 'change24h', 'marketCap', 'liquidity', 'volume24h', 'holders', 'createdAt'])) {
            $second['market'] = $q('https://web3.binance.com/bapi/defi/v4/public/wallet-direct/buw/wallet/market/token/dynamic/info?chainId=' . $marketId . '&contractAddress=' . $enc);
        }
        if ($chain === 'base' && $missing(['name', 'symbol'])) {
            $second['blockscout'] = $q('https://base.blockscout.com/api/v2/tokens/' . $enc);
        }

        $r2 = $second ? Http::multi($second, 3) : [];
        if (isset($r2['dex2'])) {
            $alt = self::decode($r2['dex2']);
            $pairs = $useDex(is_array($alt['pairs'] ?? null) ? $alt['pairs'] : []);
            if ($pairs) $dexIds = array_map(static fn($p) => strtolower((string)($p['dexId'] ?? '')), $pairs);
        }

        $geo = self::decode($r2['gecko'] ?? null);
        $gpools = [];
        $included = [];
        foreach ((array)($geo['included'] ?? []) as $inc) {
            if (is_array($inc) && isset($inc['id'])) $included[$inc['id']] = $inc['attributes'] ?? [];
        }
        foreach ((array)($geo['data'] ?? []) as $p) {
            if (!is_array($p) || !is_array($p['attributes'] ?? null)) continue;
            foreach (['base', 'quote'] as $side) {
                $tid = $p['relationships'][$side . '_token']['data']['id'] ?? '';
                if (!is_string($tid) || !str_starts_with($tid, $dex . '_')) continue;
                if ($same(substr($tid, strlen($dex) + 1))) {
                    $p['_side'] = $side;
                    $p['_token'] = $included[$tid] ?? [];
                    $gpools[] = $p;
                }
            }
        }
        usort($gpools, static fn($a, $b) => [
            (float)($b['attributes']['reserve_in_usd'] ?? 0),
            (float)($b['attributes']['volume_usd']['h24'] ?? 0),
        ] <=> [
            (float)($a['attributes']['reserve_in_usd'] ?? 0),
            (float)($a['attributes']['volume_usd']['h24'] ?? 0),
        ]);
        $gvolume = null;
        foreach ($gpools as $p) {
            $v = self::num($p['attributes']['volume_usd']['h24'] ?? null);
            if ($v !== null) $gvolume = (float)$gvolume + $v;
        }
        foreach ($gpools as $i => $p) {
            $a = $p['attributes'];
            $side = $p['_side'];
            $meta = $p['_token'];
            $parts = explode(' / ', (string)($a['name'] ?? ''), 2);
            $symbol = $meta['symbol'] ?? ($parts[$side === 'base' ? 0 : 1] ?? null);
            $d = [
                'name' => $meta['name'] ?? null,
                'symbol' => $symbol,
                'image' => $meta['image_url'] ?? null,
                'createdAt' => $a['pool_created_at'] ?? null,
            ];
            if ($i === 0) {
                $d += [
                    'price' => $a[$side . '_token_price_usd'] ?? ($a['token_price_usd'] ?? null),
                    'liquidity' => $a['reserve_in_usd'] ?? null,
                    'volume24h' => $gvolume,
                ];
                if ($side === 'base') {
                    $d += [
                        'change24h' => $a['price_change_percentage']['h24'] ?? null,
                        'marketCap' => $a['market_cap_usd'] ?? null,
                        'fdv' => $a['fdv_usd'] ?? null,
                    ];
                }
            }
            $merge($d);
        }

        $gi = self::decode($r2['geckoInfo'] ?? null)['data']['attributes'] ?? [];
        if (is_array($gi) && $same($gi['address'] ?? null)) {
            $merge([
                'name' => $gi['name'] ?? null, 'symbol' => $gi['symbol'] ?? null,
                'image' => $gi['image_url'] ?? null,
                'holders' => is_array($gi['holders'] ?? null) ? ($gi['holders']['count'] ?? null) : null,
            ]);
            foreach ((array)($gi['websites'] ?? []) as $w) $add('website', $w);
            if (!empty($gi['twitter_handle']) && is_string($gi['twitter_handle'])) $add('x', 'https://x.com/' . ltrim($gi['twitter_handle'], '@'));
            if (!empty($gi['telegram_handle']) && is_string($gi['telegram_handle'])) $add('telegram', 'https://t.me/' . ltrim($gi['telegram_handle'], '@'));
            $add('discord', $gi['discord_url'] ?? null);
        }
        if (isset($r2['jup'])) $jupFound = $useJup(self::decode($r2['jup']));

        $pump = self::decode($r2['pump'] ?? null);
        if ($pump && isset($pump['mint']) && $same($pump['mint'])) {
            $decimals = (int)($pump['base_decimals'] ?? 6);
            $supply = self::num($pump['total_supply'] ?? null);
            if ($supply !== null) $supply /= 10 ** $decimals;
            $cap = self::num($pump['usd_market_cap'] ?? null);
            $price = null;
            if ($cap !== null && $supply !== null && $supply > 0) $price = $cap / $supply;
            $liquidity = null;
            $vs = self::num($pump['virtual_sol_reserves'] ?? null);
            $vt = self::num($pump['virtual_token_reserves'] ?? null);
            if ($price !== null && $vs !== null && $vs > 0 && $vt !== null && $vt > 0) {
                $solPerToken = ($vs / 1e9) / ($vt / (10 ** $decimals));
                $realSol = self::num($pump['real_sol_reserves'] ?? null);
                $realTokens = self::num($pump['real_token_reserves'] ?? null);
                if ($solPerToken > 0 && $realSol !== null && empty($pump['complete'])) {
                    $liquidity = ($realSol / 1e9 / $solPerToken) * $price;
                    if ($realTokens !== null) $liquidity += ($realTokens / (10 ** $decimals)) * $price;
                }
            }
            $merge([
                'name' => $pump['name'] ?? null, 'symbol' => $pump['symbol'] ?? null,
                'image' => $pump['image_uri'] ?? null, 'price' => $price,
                'marketCap' => $cap, 'liquidity' => $liquidity,
                'createdAt' => $pump['created_timestamp'] ?? null,
            ]);
            $socials($pump);
        }

        $asset = self::decode($r2['helius'] ?? null)['result'] ?? [];
        $solPrice = null;
        if (is_array($asset) && $same($asset['id'] ?? null)) {
            $content = is_array($asset['content'] ?? null) ? $asset['content'] : [];
            $meta = $content['metadata'] ?? [];
            $ti = $content['token_info'] ?? [];
            $hp = self::num($ti['price_info']['price_per_token'] ?? null);
            $supply = self::num($ti['supply'] ?? null);
            $decimals = (int)($ti['decimals'] ?? 6);
            if ($supply !== null) $supply /= 10 ** $decimals;
            $image = $content['links']['image'] ?? ($content['files'][0]['cdn_uri'] ?? ($content['files'][0]['uri'] ?? null));
            $merge([
                'name' => $meta['name'] ?? null, 'symbol' => $meta['symbol'] ?? null,
                'image' => $image, 'price' => $hp,
                'fdv' => $hp !== null && $supply !== null ? $hp * $supply : null,
            ]);
            $add('website', $content['links']['external_url'] ?? null);

            // Newly launched pump.fun tokens can exist onchain before indexers list them.
            if ($out['price'] === null && str_ends_with($mint, 'pump') && ($keys['helius'] ?? '') !== '') {
                $curve = null;
                if (is_string($pump['bonding_curve'] ?? null)) $curve = $pump['bonding_curve'];
                foreach ($pairs as $pair) {
                    if ($curve === null && ($pair['dexId'] ?? '') === 'pumpfun') $curve = $pair['pairAddress'] ?? null;
                }
                foreach ($gpools as $pool) {
                    if ($curve === null && ($pool['relationships']['dex']['data']['id'] ?? '') === 'pump-fun') $curve = $pool['attributes']['address'] ?? null;
                }
                if ($curve === null) $curve = self::bondingCurve($mint);
                if ($curve !== null) {
                    $cr = Http::multi([
                        'curve' => [
                            'url' => 'https://mainnet.helius-rpc.com/?api-key=' . rawurlencode($keys['helius']),
                            'post' => ['jsonrpc' => '2.0', 'id' => 'curve', 'method' => 'getAccountInfo',
                                'params' => [$curve, ['encoding' => 'base64']]],
                        ],
                        'sol' => $q('https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112'),
                    ], 4);
                    $data = self::decode($cr['curve'] ?? null)['result']['value']['data'][0] ?? null;
                    $bin = is_string($data) ? base64_decode($data, true) : false;
                    $sd = self::decode($cr['sol'] ?? null);
                    $bestSol = -1;
                    foreach ((array)($sd['pairs'] ?? []) as $p) {
                        if (is_array($p) && ($p['chainId'] ?? '') === 'solana'
                            && ($p['baseToken']['address'] ?? '') === 'So11111111111111111111111111111111111111112'
                            && is_numeric($p['priceUsd'] ?? null)) {
                            $liq = (float)($p['liquidity']['usd'] ?? 0);
                            if ($liq > $bestSol) {
                                $bestSol = $liq;
                                $solPrice = (float)$p['priceUsd'];
                            }
                        }
                    }
                    if (is_string($bin) && strlen($bin) >= 49) {
                        $u64 = static function (int $off) use ($bin): float {
                            $u = unpack('V2', substr($bin, $off, 8));
                            return (float)$u[1] + (float)$u[2] * 4294967296.0;
                        };
                        $vt = $u64(8) / (10 ** $decimals);
                        $vs = $u64(16) / 1e9;
                        $rt = $u64(24) / (10 ** $decimals);
                        $rs = $u64(32) / 1e9;
                        $ts = $u64(40) / (10 ** $decimals);
                        if ($vt > 0 && $vs > 0 && $solPrice !== null && ord($bin[48]) === 0) {
                            $price = $vs / $vt * $solPrice;
                            $merge([
                                'price' => $price,
                                'marketCap' => $price * ($supply ?? $ts),
                                'liquidity' => $rs * $solPrice + $rt * $price,
                            ]);
                        }
                    }
                }
            }
        }

        if (isset($r2['flap']) && is_string($r2['flap'])) {
            $f = self::flap($r2['flap'], $mint);
            if ($f) {
                $merge([
                    'name' => $f['name'] ?? null, 'symbol' => $f['symbol'] ?? null,
                    'image' => is_string($f['image'] ?? null) ? $f['image'] : null,
                    'price' => $f['price'] ?? null, 'change24h' => $f['change24h'] ?? null,
                    'marketCap' => $f['marketcap'] ?? null, 'liquidity' => $f['liquidity'] ?? null,
                    'volume24h' => $f['volume24h'] ?? null, 'holders' => $f['holdersCount'] ?? null,
                    'createdAt' => $f['createdAt'] ?? null,
                ]);
                if (is_array($f['metadata'] ?? null)) $socials($f['metadata']);
            }
        }
        $four = self::decode($r2['four'] ?? null)['data'] ?? [];
        if (is_array($four) && $same($four['address'] ?? ($four['tokenAddress'] ?? null))) {
            $merge([
                'name' => $four['name'] ?? null, 'symbol' => $four['shortName'] ?? ($four['symbol'] ?? null),
                'image' => $four['img'] ?? ($four['image'] ?? null),
                'holders' => $four['holders'] ?? null,
                'createdAt' => $four['createTime'] ?? ($four['launchTime'] ?? null),
            ]);
        }

        if ($out['marketCap'] === null && $out['price'] !== null && is_array($asset) && isset($asset['token_info']['supply'])) {
            $supply = self::num($asset['token_info']['supply']);
            if ($supply !== null) $merge(['fdv' => $out['price'] * $supply / (10 ** (int)($asset['token_info']['decimals'] ?? 6))]);
        }

        // Reuse parallel fallback responses and only read onchain EVM metadata if still needed.
        $third = [];
        $rpc = null;
        if ($chain !== 'solana' && $missing(['name', 'symbol'])) {
            if ($chain === 'base' && ($keys['alchemy'] ?? '') !== '') $rpc = 'https://base-mainnet.g.alchemy.com/v2/' . $keys['alchemy'];
            elseif ($chain === 'base') $rpc = 'https://mainnet.base.org';
            else $rpc = 'https://bsc-dataseed.bnbchain.org';
            foreach (['evmName' => '0x06fdde03', 'evmSymbol' => '0x95d89b41'] as $k => $selector) {
                $third[$k] = ['url' => $rpc, 'post' => [
                    'jsonrpc' => '2.0', 'id' => 1, 'method' => 'eth_call',
                    'params' => [['to' => $mint, 'data' => $selector], 'latest'],
                ]];
            }
        }
        $r3 = array_merge($r2, $third ? Http::multi($third, 3) : []);
        unset($r3['jup']);
        $bs = self::decode($r3['blockscout'] ?? null);
        if ($bs && $same($bs['address_hash'] ?? ($bs['address'] ?? null))) {
            $merge([
                'name' => $bs['name'] ?? null, 'symbol' => $bs['symbol'] ?? null,
                'image' => $bs['icon_url'] ?? null, 'holders' => $bs['holders_count'] ?? null,
                'price' => $bs['exchange_rate'] ?? null,
            ]);
        }
        $md = self::decode($r3['market'] ?? null);
        if (($md['code'] ?? '') === '000000' && is_array($md['data'] ?? null)) {
            $d = $md['data'];
            $merge([
                'price' => $d['price'] ?? null, 'change24h' => $d['percentChange24h'] ?? null,
                'marketCap' => $d['marketCap'] ?? null, 'fdv' => $d['fdv'] ?? null,
                'liquidity' => $d['liquidity'] ?? null, 'volume24h' => $d['volume24h'] ?? null,
                'holders' => $d['holders'] ?? null, 'createdAt' => $d['launchTime'] ?? null,
            ]);
        }
        if ($rpc !== null) {
            $merge([
                'name' => self::evmText(self::decode($r3['evmName'] ?? null)['result'] ?? null),
                'symbol' => self::evmText(self::decode($r3['evmSymbol'] ?? null)['result'] ?? null),
            ]);
        }

        $old = Cache::get($ck, 86400);
        $found = $out['price'] !== null || $out['name'] !== null || $out['symbol'] !== null;
        if (!$found && is_array($old)) {
            $old['links'] = (object)($old['links'] ?? []);
            return $old;
        }
        if ($out['price'] === null && is_array($old) && ($old['price'] ?? null) !== null) {
            $old['links'] = (object)($old['links'] ?? []);
            return $old;
        }
        if (is_array($old)) {
            foreach (['name', 'symbol', 'image', 'createdAt'] as $k) {
                if ($out[$k] === null && isset($old[$k])) $out[$k] = $old[$k];
            }
            foreach ((array)($old['links'] ?? []) as $k => $u) $add($k, $u);
        }
        $out['links'] = (object)$links;
        Cache::set($ck, $out);
        return $out;
    }

    /** Derive the pump.fun bonding-curve program address for a mint. */
    private static function bondingCurve(string $mint): ?string
    {
        $mintBin = self::unbase58($mint);
        $program = self::unbase58('6EF8rrecthR5Dkzon8NwuQ4mYJyS7mdQahar4CeKE2');
        if ($mintBin === null || $program === null || strlen($mintBin) !== 32 || !function_exists('gmp_init')) return null;
        $p = gmp_sub(gmp_pow(2, 255), 19);
        $d = gmp_mul(-121665, gmp_invert(121666, $p));
        $d = gmp_mod($d, $p);
        for ($bump = 255; $bump >= 0; $bump--) {
            $h = hash('sha256', 'bonding-curve' . $mintBin . chr($bump) . $program . 'ProgramDerivedAddress', true);
            $copy = $h;
            $sign = ord($copy[31]) >> 7;
            $copy[31] = chr(ord($copy[31]) & 127);
            $y = gmp_import(strrev($copy), 1, GMP_BIG_ENDIAN);
            $y = gmp_mod($y, $p);
            $yy = gmp_mod(gmp_mul($y, $y), $p);
            $u = gmp_sub($yy, 1);
            $v = gmp_add(gmp_mul($d, $yy), 1);
            $inv = gmp_invert(gmp_mod($v, $p), $p);
            $onCurve = false;
            if ($inv !== false) {
                $x2 = gmp_mod(gmp_mul($u, $inv), $p);
                if (gmp_cmp($x2, 0) === 0) $onCurve = $sign === 0;
                elseif (gmp_legendre($x2, $p) === 1) $onCurve = true;
            }
            if (!$onCurve) return self::base58($h);
        }
        return null;
    }

    private static function unbase58(string $s): ?string
    {
        if (!function_exists('gmp_init')) return null;
        $alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
        $n = gmp_init(0);
        foreach (str_split($s) as $c) {
            $i = strpos($alphabet, $c);
            if ($i === false) return null;
            $n = gmp_add(gmp_mul($n, 58), $i);
        }
        $bin = gmp_cmp($n, 0) === 0 ? '' : gmp_export($n, 1, GMP_BIG_ENDIAN);
        return str_repeat("\0", strlen($s) - strlen(ltrim($s, '1'))) . $bin;
    }

    private static function base58(string $bin): string
    {
        $alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
        $n = gmp_import($bin === '' ? "\0" : $bin, 1, GMP_BIG_ENDIAN);
        $out = '';
        while (gmp_cmp($n, 0) > 0) {
            [$n, $rem] = gmp_div_qr($n, 58);
            $out = $alphabet[gmp_intval($rem)] . $out;
        }
        return str_repeat('1', strlen($bin) - strlen(ltrim($bin, "\0"))) . $out;
    }
}
