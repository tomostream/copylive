<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Cache;
use CopyLive\Api\Providers\Evm;
use CopyLive\Api\Providers\Helius;
use CopyLive\Api\Http;
use CopyLive\Api\Providers\Prices;
use CopyLive\Api\Streamers;

final class TradesController
{
    public static function feedFast(): bool
    {
        $fid = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
        $fchain = strtolower((string)($_GET['chain'] ?? 'solana'));
        if (!in_array($fchain, ['solana', 'base', 'bnb'], true)) {
            return false;
        }
        $fs = Streamers::find((string)$fid);
        if (!$fs) {
            return false;
        }
        if (empty($_GET['fresh'])) {
            $body = Http::request(
                'https://copylive-collector.gooddevweb3.workers.dev/api/streamer/' . rawurlencode((string)$fs['id']) . '/feed?chain=' . $fchain,
                null,
                ['Origin: https://copylive.fun'],
                3
            );
            $d1 = $body ? json_decode($body, true) : null;
            if (is_array($d1) && !empty($d1['fresh']) && isset($d1['trades']) && is_array($d1['trades']) && empty($d1['error'])) {
                echo $body;
                return true;
            }
        }
        // Never return an old feed while the new result is still being fetched.
        $key = Streamers::feedKey($fs['id'], $fchain);
        $recent = Cache::get($key, 12);
        if (is_array($recent) && isset($recent['body']) && time() - (int)($recent['at'] ?? 0) < 12 && !empty($recent['v'])) {
            echo $recent['body'];
            return true;
        }
        echo Prices::refreshFeed($fs, $fchain);
        return true;
    }

    public static function index(): void
    {
        $id = preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
        $chain = strtolower((string)($_GET['chain'] ?? 'solana'));
        $s = Streamers::find((string)$id);
        if (!$s) {
            http_response_code(404);
            echo json_encode(['error' => 'unknown_streamer']);
            return;
        }
        if (!empty($_GET['feed']) && in_array($chain, ['solana', 'base', 'bnb'], true)) {
            echo Helius::jsonTokens(Prices::feedActivity($s, $chain));
            return;
        }
        if ($chain === 'solana') {
            $ws = $s['wallets']['solana'];
            if (!$ws) {
                echo Helius::jsonTokens(['trades' => [], 'wallets' => [], 'reason' => 'no_wallet']);
                return;
            }
            $all = [];
            $err = null;
            foreach (array_slice($ws, 0, 3) as $w) {
                $r = Helius::solTrades($w);
                $all = array_merge($all, $r['trades']);
                if (!empty($r['error'])) {
                    $err = $r['error'];
                }
            }
            usort($all, static fn(array $a, array $b): int => $b['time'] <=> $a['time']);
            echo Helius::jsonTokens(['trades' => array_slice($all, 0, 30), 'wallets' => $ws, 'chain' => 'solana', 'error' => $err]);
            return;
        }
        if ($chain === 'base' || $chain === 'bnb') {
            $ws = $s['wallets']['evm'];
            if (!$ws) {
                echo Helius::jsonTokens(['trades' => [], 'wallets' => [], 'reason' => 'no_wallet']);
                return;
            }
            $all = [];
            $err = null;
            $prov = null;
            if ($chain === 'bnb') {
                Evm::bnbPrepare($s);
            }
            $tracked = array_slice($ws, 0, 4);
            foreach ($tracked as $w) {
                $r = Evm::trades($chain, $w);
                $all = array_merge($all, $r['trades']);
                if (!empty($r['error'])) {
                    $err = $r['error'];
                }
                $prov = $r['provider'] ?? null;
            }
            usort($all, static fn(array $a, array $b): int => $b['time'] <=> $a['time']);
            echo Helius::jsonTokens(['trades' => array_slice($all, 0, 30), 'wallets' => $ws, 'chain' => $chain, 'error' => $err, 'provider' => $prov]);
            return;
        }
        http_response_code(400);
        echo json_encode(['error' => 'bad_chain']);
    }
}
