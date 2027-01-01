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
            if (!($e instanceof RuntimeException)) {
                error_log('CopyLive swap: ' . get_class($e) . ' in ' . basename($e->getFile()) . ':' . $e->getLine());
            }
            http_response_code(400);
            echo json_encode([
                'error' => $e instanceof RuntimeException ? $e->getMessage() : 'We could not complete this swap request. Please try again.',
            ]);
        }
    }
}
