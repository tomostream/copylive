<?php

declare(strict_types=1);

namespace CopyLive\Api\Controllers;

use CopyLive\Api\Providers\Highlights;

final class HighlightsController
{
    public static function index(): void
    {
        $id = isset($_GET['id']) ? preg_replace('/[^a-z0-9-]/', '', strtolower((string)$_GET['id'])) : null;
        echo json_encode(Highlights::list($id ?: null));
    }
}
