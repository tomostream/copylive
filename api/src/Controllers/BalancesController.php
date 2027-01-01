<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Cache;
use CopyLive\Api\Providers\Prices;

final class BalancesController
{
    public static function index(): void
    {
        $sol = trim((string)($_GET['sol'] ?? '')) ?: null;
        $evm = trim((string)($_GET['evm'] ?? '')) ?: null;
        $ck = 'bal:' . $sol . ':' . strtolower((string)$evm);
        $c = Cache::get($ck, 20);
        if ($c === null) {
            $c = ['balances' => Prices::balances($sol, $evm), 'updated' => time()];
            Cache::set($ck, $c);
        }
        echo json_encode($c);
    }
}
