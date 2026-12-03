<?php

declare(strict_types=1);

namespace StrideAdmin;

final class Config
{
    public static function apiBaseUrl(): string
    {
        $raw = getenv('API_INTERNAL_URL');
        $url = ($raw !== false && trim($raw) !== '') ? trim($raw) : 'http://api:3000';
        return rtrim($url, '/');
    }

    public static function sessionName(): string
    {
        $raw = getenv('ADMIN_SESSION_NAME');
        if ($raw !== false && preg_match('/^[A-Za-z0-9_]{3,40}$/', $raw) === 1) {
            return $raw;
        }
        return 'sq_admin_sid';
    }

    public static function cookieSecure(): bool
    {
        $raw = getenv('ADMIN_COOKIE_SECURE');
        if ($raw !== false) {
            return in_array(strtolower(trim($raw)), ['1', 'true', 'yes'], true);
        }
        $https = $_SERVER['HTTPS'] ?? '';
        return $https !== '' && strtolower((string) $https) !== 'off';
    }
}
