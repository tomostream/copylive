<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Cache;
use CopyLive\Api\Providers\Helius;
use CopyLive\Api\Providers\Prices;
use CopyLive\Api\Streamers;

final class OverviewController
{
    public static function progress(): void
    {
        echo json_encode(['progress' => Cache::get('overview-progress', 86400)]);
    }

    public static function index(): void
    {
        $o = Prices::overview();
        if (!empty($_GET['id'])) {
            $id = preg_replace('/[^a-z0-9-]/', '', strtolower((string)$_GET['id']));
            foreach ($o['pnl'] as $row) {
                if ($row['id'] === $id) {
                    echo Helius::jsonTokens(['stats' => $row, 'updated' => $o['updated']]);
                    return;
                }
            }
            if (Streamers::find((string)$id) !== null) {
                echo json_encode(['stats' => ['id' => $id, 'status' => 'loading', 'pnl' => null], 'updated' => time()]);
                return;
            }
            http_response_code(404);
            echo json_encode(['error' => 'unknown_streamer']);
            return;
        }
        $o = Prices::marketData($o);
        echo Helius::jsonTokens($o);
    }
}
