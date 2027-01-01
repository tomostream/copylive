<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Cache;
use CopyLive\Api\Providers\LiveStatus;
use CopyLive\Api\Providers\Prices;
use CopyLive\Api\Streamers;

final class StreamersController
{
    public static function index(): void
    {
        $list = Streamers::all();
        $live = array_merge(LiveStatus::live($list), LiveStatus::sparkLive($list));
        foreach ($list as &$s) {
            $s['live'] = false;
            $s['viewers'] = null;
            $s['title'] = null;
            $s['avatar'] = $s['platform'] === 'spark' ? ($s['avatar'] ?? null) : null;
            $s['liveChannel'] = null;
            foreach ($s['channels'] as $c) {
                $st = $live[$c['platform'] . ':' . strtolower($c['channel'])] ?? null;
                if (!$st) {
                    continue;
                }
                if (!$s['avatar'] && !empty($st['avatar'])) {
                    $s['avatar'] = $st['avatar'];
                }
                if ($st['live'] && !$s['live']) {
                    $s['live'] = true;
                    $s['viewers'] = $st['viewers'];
                    $s['title'] = $st['title'];
                    $s['liveChannel'] = $c;
                    $s['startedAt'] = $c['platform'] === 'twitch' ? ($st['lastLive'] ?? null) : ($st['startedAt'] ?? null);
                }
                if (!empty($st['lastLive'])) {
                    $s['lastLive'] = max($s['lastLive'] ?? 0, (int)$st['lastLive']);
                }
            }
        }
        unset($s);

        $sparkBlocked = LiveStatus::sparkEmbedBlocked($list);
        foreach ($list as &$sparkEntry) {
            if ($sparkEntry['platform'] === 'spark') {
                $sparkEntry['sparkEmbedBlocked'] = $sparkBlocked;
            }
        }
        unset($sparkEntry);

        foreach ($list as &$gs) {
            if (Streamers::isGmgn($gs)) {
                $gs['defaultChain'] = Streamers::latestGmgnChain($gs) ?? 'bnb';
            }
        }
        unset($gs);

        echo json_encode(['streamers' => $list, 'updated' => time()]);
    }

    public static function preload(): void
    {
        $want = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
        $list = Streamers::all();
        $pick = Streamers::find((string)$want);
        if (!$pick) {
            $snapshot = Cache::get('swr1:streamers:' . json_encode(['', '', 0, '', '']), 7 * 86400);
            $j = $snapshot ? json_decode($snapshot['body'], true) : null;
            $candidates = is_array($j) ? ($j['streamers'] ?? []) : $list;
            usort(
                $candidates,
                static fn(array $a, array $b): int =>
                    [(int)!empty($b['live']), (int)($b['viewers'] ?? 0)]
                    <=> [(int)!empty($a['live']), (int)($a['viewers'] ?? 0)]
            );
            $first = (string)($candidates[0]['id'] ?? '');
            $pick = Streamers::find($first);
        }
        if (!$pick) {
            echo json_encode(['id' => null, 'token' => null]);
            return;
        }
        $chain = Streamers::defaultChain($pick, strtolower((string)($_GET['chain'] ?? '')));
        $cached = Prices::cachedFeed($pick, $chain);
        $data = $cached['data'] ?? [];
        $token = $data['lastBuy'] ?? null;
        if (!$token) {
            foreach ($data['trades'] ?? [] as $t) {
                if (($t['side'] ?? '') === 'buy') {
                    $token = $t;
                    break;
                }
            }
        }
        if (!$token && !empty($data['trades'])) {
            $token = $data['trades'][0];
        }
        echo json_encode(['id' => $pick['id'], 'chain' => $chain, 'token' => $token]);
    }
}
