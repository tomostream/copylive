<?php

declare(strict_types=1);

namespace CopyLive\Api;

use CopyLive\Api\Providers\Prices;

final class Streamers
{
    public static function slug(string $s): string
    {
        return trim((string)preg_replace('/[^a-z0-9]+/', '-', strtolower($s)), '-');
    }

    public static function channelFromUrl(string $platform, string $url): string
    {
        $url = trim($url);
        if ($platform === 'twitch' && preg_match('~twitch\.tv/([^/?\s]+)~i', $url, $m)) {
            return strtolower($m[1]);
        }
        if ($platform === 'kick' && preg_match('~kick\.com/([^/?\s]+)~i', $url, $m)) {
            return strtolower($m[1]);
        }
        if ($platform === 'spark' && preg_match('~(?:www\.)?tryspark\.live/([a-zA-Z0-9]+)~i', $url, $m)) {
            return $m[1];
        }
        if ($platform === 'youtube' && preg_match('~youtube\.com/(@[^/?\s]+|channel/[^/?\s]+)~i', $url, $m)) {
            return $m[1];
        }
        return '';
    }

    public static function all(): array
    {
        static $cached = null;
        if ($cached !== null) {
            return $cached;
        }
        $f = __DIR__ . '/../../data/streamers.json';
        if (!is_file($f)) {
            return [];
        }
        $raw = json_decode((string)file_get_contents($f), true);
        if (!is_array($raw)) {
            return [];
        }
        $out = [];
        foreach ($raw as $r) {
            $sol = [];
            $evm = [];
            $confidence = '';
            $walletSource = '';
            $evidenceParts = [];
            foreach ($r['wallets'] ?? [] as $w) {
                $addr = trim((string)($w['address'] ?? ''));
                if ($addr === '') {
                    continue;
                }
                if (($w['chain'] ?? '') === 'solana') {
                    $sol[] = $addr;
                } elseif (($w['chain'] ?? '') === 'evm') {
                    $evm[] = $addr;
                }
                if ($confidence === '' && !empty($w['confidence'])) {
                    $confidence = (string)$w['confidence'];
                }
                if ($walletSource === '' && !empty($w['evidence_url'])) {
                    $walletSource = (string)$w['evidence_url'];
                }
                if (!empty($w['evidence_url'])) {
                    $evidenceParts[] = $addr . ' (' . ($w['chain'] ?? '') . ', ' . ($w['confidence'] ?? '') . '): ' . $w['evidence_url'];
                }
            }
            $streamFollowers = isset($r['followers']['streaming']) ? (int)$r['followers']['streaming'] : null;
            $xFollowers = isset($r['followers']['x']) ? (int)$r['followers']['x'] : null;
            $out[] = [
                'id' => (string)$r['id'],
                'name' => (string)$r['name'],
                'x' => (string)($r['handle'] ?? ''),
                'platform' => (string)$r['platform'],
                'channels' => $r['channels'] ?? [],
                'chains' => $r['chains'] ?? [],
                'wallets' => ['solana' => $sol, 'evm' => $evm],
                'confidence' => $confidence,
                'walletSource' => $walletSource,
                'followers' => $streamFollowers,
                'live' => false,
                'viewers' => null,
                'title' => null,
                'avatar' => $r['avatar'] ?? null,
                'lastLive' => null,
                'xFollowers' => $xFollowers,
                'streamFollowers' => $streamFollowers,
                'walletEvidence' => implode('; ', $evidenceParts),
            ];
        }
        $cached = $out;
        return $out;
    }

    public static function find(string $id): ?array
    {
        foreach (self::all() as $s) {
            if ($s['id'] === $id) {
                return $s;
            }
        }
        return null;
    }

    public static function isGmgn(array $s): bool {
      return ($s['platform'] ?? '') === 'spark' && strpos($s['walletEvidence'] ?? '', 'gmgn.ai/profile/') !== false;
    }

    public static function feedKey(string $id, string $chain): string {
      return 'swr1:trades:' . json_encode([$id, $chain, 1, '', '']);
    }
    public static function latestGmgnChain(array $s): ?string {
      if (!self::isGmgn($s)) return null;
      $data = Cache::get('overview2-data', 7 * 86400) ?? [];
      $latest = null;
      foreach ($data[$s['id']]['trades'] ?? [] as $t) if ($latest === null || $t['time'] > $latest['time']) $latest = $t;
      foreach ($s['wallets']['evm'] as $w) {
        $c = Cache::get('bnb-archive1:' . strtolower($w), 30 * 86400);
        foreach (array_slice($c['trades'] ?? [], 0, 1) as $t) if ($latest === null || $t['time'] > $latest['time']) $latest = $t;
      }
      return $latest['chain'] ?? null;
    }

    public static function defaultChain(array $s, string $preferred = ''): string {
      if ($preferred === '' && self::isGmgn($s)) {
        $latest = self::latestGmgnChain($s);
        if ($latest !== null) return $latest;
      }
      if (in_array($preferred, ['solana','base','bnb'], true)) {
        if ($preferred === 'solana' && ($s['wallets']['solana'] || in_array('solana', $s['chains'], true))) return 'solana';
        if ($preferred !== 'solana' && $s['wallets']['evm']) return $preferred;
      }
      if ($s['wallets']['solana'] || in_array('solana', $s['chains'], true)) return 'solana';
      if ($s['wallets']['evm']) {
        if (($s['platform'] ?? '') === 'spark' && in_array('bnb', $s['chains'], true) && !in_array('base', $s['chains'], true)) return 'bnb';
        return 'base';
      }
      return 'solana';
    }
}
