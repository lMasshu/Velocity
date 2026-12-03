<?php

declare(strict_types=1);

namespace StrideAdmin;

final class Security
{
    public static function sendHeaders(): void
    {
        if (headers_sent()) {
            return;
        }
        header('X-Frame-Options: DENY');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: no-referrer');
        header('Permissions-Policy: geolocation=(), camera=(), microphone=()');
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('Pragma: no-cache');
        header(
            "Content-Security-Policy: default-src 'self'; "
            . "script-src 'self'; "
            . "style-src 'self'; "
            . "img-src 'self' data:; "
            . "font-src 'self'; "
            . "connect-src 'none'; "
            . "object-src 'none'; "
            . "base-uri 'self'; "
            . "form-action 'self'; "
            . "frame-ancestors 'none'"
        );
    }

    public static function startSession(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }

        session_name(Config::sessionName());
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => '/',
            'domain' => '',
            'secure' => Config::cookieSecure(),
            'httponly' => true,
            'samesite' => 'Strict',
        ]);
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        session_start();

        if (!isset($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        }
    }

    public static function csrfToken(): string
    {
        self::startSession();
        return (string) $_SESSION['csrf_token'];
    }

    public static function verifyCsrf(?string $submitted): bool
    {
        self::startSession();
        $expected = $_SESSION['csrf_token'] ?? '';
        if (!is_string($expected) || $expected === '' || !is_string($submitted) || $submitted === '') {
            return false;
        }
        return hash_equals($expected, $submitted);
    }

    public static function loginAdmin(string $jwt, array $admin): void
    {
        self::startSession();
        session_regenerate_id(true);
        $_SESSION['jwt'] = $jwt;
        $_SESSION['admin'] = [
            'id' => (string) ($admin['id'] ?? ''),
            'username' => (string) ($admin['username'] ?? ''),
            'email' => (string) ($admin['email'] ?? ''),
        ];
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }

    public static function logout(): void
    {
        self::startSession();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(
                session_name(),
                '',
                [
                    'expires' => time() - 42000,
                    'path' => $params['path'] ?: '/',
                    'domain' => $params['domain'] ?: '',
                    'secure' => (bool) $params['secure'],
                    'httponly' => true,
                    'samesite' => 'Strict',
                ]
            );
        }
        session_destroy();
    }

    public static function isAuthenticated(): bool
    {
        self::startSession();
        return isset($_SESSION['jwt'], $_SESSION['admin'])
            && is_string($_SESSION['jwt'])
            && $_SESSION['jwt'] !== ''
            && is_array($_SESSION['admin']);
    }

    public static function jwt(): ?string
    {
        self::startSession();
        return isset($_SESSION['jwt']) && is_string($_SESSION['jwt']) ? $_SESSION['jwt'] : null;
    }

    /** @return array{id: string, username: string, email: string}|null */
    public static function admin(): ?array
    {
        self::startSession();
        if (!isset($_SESSION['admin']) || !is_array($_SESSION['admin'])) {
            return null;
        }
        return [
            'id' => (string) ($_SESSION['admin']['id'] ?? ''),
            'username' => (string) ($_SESSION['admin']['username'] ?? ''),
            'email' => (string) ($_SESSION['admin']['email'] ?? ''),
        ];
    }

    public static function setFlash(string $type, string $message): void
    {
        self::startSession();
        $_SESSION['flash'] = ['type' => $type, 'message' => $message];
    }

    /** @return array{type: string, message: string}|null */
    public static function consumeFlash(): ?array
    {
        self::startSession();
        if (!isset($_SESSION['flash']) || !is_array($_SESSION['flash'])) {
            return null;
        }
        $flash = [
            'type' => (string) ($_SESSION['flash']['type'] ?? 'info'),
            'message' => (string) ($_SESSION['flash']['message'] ?? ''),
        ];
        unset($_SESSION['flash']);
        return $flash;
    }

    public static function e(string|int|float|null $value): string
    {
        return htmlspecialchars((string) ($value ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
