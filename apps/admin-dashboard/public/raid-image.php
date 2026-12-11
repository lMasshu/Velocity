<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/Security.php';
require_once __DIR__ . '/../src/ApiClient.php';

use StrideAdmin\ApiClient;
use StrideAdmin\Security;

Security::startSession();
if (!Security::isAuthenticated()) {
    http_response_code(401);
    exit;
}

$raidId = isset($_GET['id']) && is_string($_GET['id']) ? trim($_GET['id']) : '';
if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $raidId) !== 1) {
    http_response_code(400);
    exit;
}

$api = new ApiClient();
$res = $api->getBinary('/api/raids/' . rawurlencode($raidId) . '/image');
$mime = strtolower(trim(explode(';', $res['contentType'])[0] ?? ''));
if ($res['status'] !== 200 || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) {
    http_response_code($res['status'] === 404 ? 404 : 502);
    exit;
}

header('Content-Type: ' . $mime);
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'");
header('Cache-Control: private, max-age=300');
echo $res['body'];
