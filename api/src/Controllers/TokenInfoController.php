<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Providers\TokenInfo;
use Throwable;

final class TokenInfoController
{
    public static function index(): void
    {
        try {
            echo json_encode(TokenInfo::fetch());
        } catch (Throwable $e) {
            http_response_code(400);
            echo json_encode(['error' => $e->getMessage()]);
        }
    }
}
