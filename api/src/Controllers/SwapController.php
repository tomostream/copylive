<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Providers\Swap;
use RuntimeException;
use Throwable;

final class SwapController
{
    public static function index(): void
    {
        try {
            echo json_encode(Swap::handle());
        } catch (Throwable $e) {
            http_response_code(400);
            echo json_encode([
                'error' => $e instanceof RuntimeException ? $e->getMessage() : 'Swap request failed',
            ]);
        }
    }
}
