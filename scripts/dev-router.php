<?php

declare(strict_types=1);

// Local development router: php -S localhost:8000 scripts/dev-router.php
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = rawurldecode($path);
$repoRoot = realpath(__DIR__ . '/..');
$webRoot = $repoRoot . '/web';

if ($path === '/') {
    readfile($webRoot . '/index.html');
    return true;
}

if ($path === '/api/index.php') {
    require $repoRoot . '/api/index.php';
    return true;
}

$file = realpath($webRoot . $path);
if ($file === false || !str_starts_with($file, $webRoot . DIRECTORY_SEPARATOR)) {
    http_response_code(404);
    readfile($webRoot . '/404.html');
    return true;
}

$rel = str_replace(DIRECTORY_SEPARATOR, '/', substr($file, strlen($webRoot) + 1));
foreach (explode('/', $rel) as $part) {
    if (str_starts_with($part, '.')) {
        http_response_code(403);
        return true;
    }
}

if (is_file($file) && !str_ends_with(strtolower($file), '.php')) {
    $ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
    $types = [
        'js' => 'application/javascript; charset=utf-8',
        'mjs' => 'application/javascript; charset=utf-8',
        'css' => 'text/css; charset=utf-8',
        'svg' => 'image/svg+xml',
        'png' => 'image/png',
        'webp' => 'image/webp',
        'woff2' => 'font/woff2',
        'json' => 'application/json; charset=utf-8',
        'webmanifest' => 'application/manifest+json',
        'html' => 'text/html; charset=utf-8',
        'xml' => 'application/xml',
        'txt' => 'text/plain; charset=utf-8',
    ];
    if (isset($types[$ext])) {
        header('Content-Type: ' . $types[$ext]);
    }
    readfile($file);
    return true;
}

http_response_code(404);
readfile($webRoot . '/404.html');
return true;
