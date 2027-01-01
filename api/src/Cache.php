<?php

declare(strict_types=1);

namespace CopyLive\Api;

final class Cache
{
    public static function dir(): string
    {
        static $d = null;
        if ($d !== null) {
            return $d;
        }
        $d = __DIR__ . '/../../cl-data/cache';
        if (!is_dir($d)) {
            @mkdir($d, 0700, true);
        }
        if (!is_dir($d) || !is_writable($d)) {
            $t = sys_get_temp_dir() . '/copylive-cache';
            if (!is_dir($t)) {
                @mkdir($t, 0700, true);
            }
            if (is_writable($t)) {
                $d = $t;
            }
        }
        return $d;
    }

    public static function get(string $key, int $ttl): mixed
    {
        $f = self::dir() . '/' . sha1($key) . '.json';
        if (is_file($f) && time() - filemtime($f) < $ttl) {
            $j = json_decode((string)file_get_contents($f), true);
            if ($j !== null) {
                return $j;
            }
        }
        return null;
    }

    public static function set(string $key, mixed $val): void
    {
        @file_put_contents(self::dir() . '/' . sha1($key) . '.json', json_encode($val), LOCK_EX);
    }

    public static function finishResponse(string $body): void
    {
        ignore_user_abort(true);
        echo $body;
        if (function_exists('fastcgi_finish_request')) {
            fastcgi_finish_request();
        } elseif (function_exists('litespeed_finish_request')) {
            litespeed_finish_request();
        }
    }
}
