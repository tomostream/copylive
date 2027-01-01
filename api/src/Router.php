<?php

declare(strict_types=1);

namespace CopyLive\Api;

use CopyLive\Api\Controllers\BalancesController;
use CopyLive\Api\Controllers\HighlightsController;
use CopyLive\Api\Controllers\OverviewController;
use CopyLive\Api\Controllers\StreamersController;
use CopyLive\Api\Controllers\SwapController;
use CopyLive\Api\Controllers\TokenInfoController;
use CopyLive\Api\Controllers\TradesController;
use CopyLive\Api\Providers\Prices;

final class Router
{
    private const SWR_TTL = [
        'streamers' => 45,
        'trades' => 12,
        'highlights' => 900,
        'overview' => 180,
        'balances' => 20,
    ];

    public static function dispatch(): void
    {
        $action = (string)($_GET['action'] ?? 'streamers');
        $method = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');

        if ($action === 'progress') {
            OverviewController::progress();
            return;
        }
        if ($method === 'GET' && $action === 'preload') {
            StreamersController::preload();
            return;
        }
        if ($method === 'GET' && $action === 'trades' && !empty($_GET['feed'])) {
            if (TradesController::feedFast()) {
                return;
            }
        }
        if ($action === 'tokeninfo') {
            TokenInfoController::index();
            return;
        }

        if ($method === 'GET' && isset(self::SWR_TTL[$action])) {
            if (self::beginSwr($action)) {
                return;
            }
        }

        match ($action) {
            'streamers' => StreamersController::index(),
            'trades' => TradesController::index(),
            'overview' => OverviewController::index(),
            'swap' => SwapController::index(),
            'balances' => BalancesController::index(),
            'highlights' => HighlightsController::index(),
            default => self::badAction(),
        };
    }

    private static function beginSwr(string $action): bool
    {
        $sid = (string)preg_replace('/[^a-z0-9-]/', '', strtolower((string)($_GET['id'] ?? '')));
        $schain = strtolower((string)($_GET['chain'] ?? 'solana'));
        if ($action === 'trades' || ($action !== 'balances' && $sid !== '')) {
            if (Streamers::find($sid) === null) {
                return false;
            }
        }
        if ($action === 'trades' && !in_array($schain, ['solana', 'base', 'bnb'], true)) {
            return false;
        }
        if ($action === 'balances') {
            $bs = (string)($_GET['sol'] ?? '');
            $be = (string)($_GET['evm'] ?? '');
            if (
                ($bs === '' && $be === '')
                || ($bs !== '' && !preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/', $bs))
                || ($be !== '' && !preg_match('/^0x[a-fA-F0-9]{40}$/', $be))
            ) {
                return false;
            }
        }

        $swrKey = 'swr1:' . $action . ':' . json_encode([
            $sid,
            $action === 'trades' ? $schain : '',
            $action === 'trades' ? (!empty($_GET['feed']) ? 1 : 0) : 0,
            $action === 'balances' ? (string)($_GET['sol'] ?? '') : '',
            $action === 'balances' ? strtolower((string)($_GET['evm'] ?? '')) : '',
        ]);
        $prevSwr = Cache::get($swrKey, 7 * 86400);
        $freshSwr = $prevSwr !== null && time() - (int)$prevSwr['at'] < self::SWR_TTL[$action];

        if ($freshSwr && in_array($action, ['streamers', 'highlights'], true)) {
            echo $prevSwr['body'];
            return true;
        }

        $swrEarly = false;
        if ($prevSwr !== null && !$freshSwr) {
            $canFinish = function_exists('fastcgi_finish_request') || function_exists('litespeed_finish_request');
            if ($canFinish) {
                $swrEarly = true;
                Cache::finishResponse($prevSwr['body']);
            }
        }

        ob_start();
        register_shutdown_function(static function () use ($swrKey, $swrEarly, $action): void {
            $body = '';
            if (ob_get_level() > 0) {
                $body = (string)ob_get_clean();
            }
            $j = json_decode($body, true);
            $code = http_response_code();
            if ($code >= 200 && $code < 300 && is_array($j) && empty($j['error'])) {
                $pending = $action === 'overview' && !empty($j['pending']);
                if (!$pending) {
                    Cache::set($swrKey, ['at' => time(), 'body' => $body]);
                }
            }
            if ($action === 'overview') {
                if (!$swrEarly) {
                    Cache::finishResponse($body);
                } else {
                    if (function_exists('fastcgi_finish_request')) {
                        fastcgi_finish_request();
                    } elseif (function_exists('litespeed_finish_request')) {
                        litespeed_finish_request();
                    }
                }
                Prices::warmLive();
            } elseif (!$swrEarly) {
                echo $body;
            }
        });

        return false;
    }

    private static function badAction(): void
    {
        http_response_code(400);
        echo json_encode(['error' => 'bad_action']);
    }
}
