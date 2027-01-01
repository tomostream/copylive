<?php

declare(strict_types=1);

namespace CopyLive\Api;

final class Config
{
    public static function keys(): array
    {
        static $k = null;
        if ($k !== null) {
            return $k;
        }
        $k = [
            'helius' => getenv('HELIUS_API_KEY') ?: '',
            'alchemy' => getenv('ALCHEMY_API_KEY') ?: '',
            'alchemy_keys' => [],
            'twitch_id' => getenv('TWITCH_CLIENT_ID') ?: '',
            'twitch_secret' => getenv('TWITCH_CLIENT_SECRET') ?: '',
        ];
        foreach ([getenv('ALCHEMY_API_KEY_PREMIUM') ?: '', getenv('ALCHEMY_API_KEY') ?: ''] as $a) {
            if ($a !== '') {
                $k['alchemy_keys'][] = $a;
            }
        }
        foreach (explode(',', getenv('ALCHEMY_API_KEYS_BACKUP') ?: '') as $a) {
            $a = trim($a);
            if ($a !== '') {
                $k['alchemy_keys'][] = $a;
            }
        }
        $candidates = [
            __DIR__ . '/../../cl-data/keys.php',
            __DIR__ . '/../../../cl-data/keys.php',
            __DIR__ . '/../cl-data/keys.php',
        ];
        foreach ($candidates as $f) {
            if (is_file($f)) {
                $j = include $f;
                if (is_array($j)) {
                    foreach (['helius', 'alchemy', 'twitch_id', 'twitch_secret'] as $n) {
                        if (empty($k[$n]) && !empty($j[$n])) {
                            $k[$n] = $j[$n];
                        }
                    }
                    if (!empty($j['alchemy_keys']) && is_array($j['alchemy_keys'])) {
                        foreach ($j['alchemy_keys'] as $a) {
                            if ($a && !in_array($a, $k['alchemy_keys'], true)) {
                                $k['alchemy_keys'][] = $a;
                            }
                        }
                    }
                }
            }
        }
        if ($k['alchemy'] !== '' && !in_array($k['alchemy'], $k['alchemy_keys'], true)) {
            $k['alchemy_keys'][] = $k['alchemy'];
        }
        if ($k['alchemy'] === '' && $k['alchemy_keys']) {
            $k['alchemy'] = $k['alchemy_keys'][0];
        }
        $k['alchemy_keys'] = array_values(array_unique($k['alchemy_keys']));
        return $k;
    }
}
