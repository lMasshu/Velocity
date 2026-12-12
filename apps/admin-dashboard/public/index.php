<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/Security.php';
require_once __DIR__ . '/../src/ApiClient.php';
require_once __DIR__ . '/../src/Labels.php';
require_once __DIR__ . '/../src/SvgCharts.php';
require_once __DIR__ . '/../src/CsvExport.php';

use StrideAdmin\ApiClient;
use StrideAdmin\CsvExport;
use StrideAdmin\Labels;
use StrideAdmin\Security;

Security::sendHeaders();
Security::startSession();

if (!Security::isAuthenticated()) {
    header('Location: /login.php', true, 303);
    exit;
}

$jwt = Security::jwt();
$admin = Security::admin();
if ($jwt === null || $admin === null) {
    Security::logout();
    header('Location: /login.php', true, 303);
    exit;
}

$api = new ApiClient();

/**
 * Convertit un champ HTML datetime-local (UTC) en ISO 8601 avec fuseau Z.
 */
function parseUtcLocalDateTime(?string $raw): ?string
{
    if ($raw === null) {
        return null;
    }
    $val = trim($raw);
    if ($val === '') {
        return null;
    }
    if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/', $val) !== 1) {
        return null;
    }
    return strlen($val) === 16 ? $val . ':00Z' : $val . 'Z';
}

/**
 * Lit un fichier image uploadé (JPEG/PNG/WebP <= 1 Mo) et le convertit en data URL.
 * Retourne ['ok' => true, 'dataUrl' => ?string] ou ['ok' => false, 'error' => string].
 *
 * @return array{ok: bool, dataUrl?: ?string, error?: string}
 */
function readUploadedBossImage(string $fieldName): array
{
    if (!isset($_FILES[$fieldName]) || !is_array($_FILES[$fieldName])) {
        return ['ok' => true, 'dataUrl' => null];
    }
    $file = $_FILES[$fieldName];
    $code = (int) ($file['error'] ?? UPLOAD_ERR_NO_FILE);
    if ($code === UPLOAD_ERR_NO_FILE) {
        return ['ok' => true, 'dataUrl' => null];
    }
    if ($code === UPLOAD_ERR_INI_SIZE || $code === UPLOAD_ERR_FORM_SIZE) {
        return ['ok' => false, 'error' => 'Image trop lourde (1 Mo maximum).'];
    }
    if ($code !== UPLOAD_ERR_OK || !isset($file['tmp_name']) || !is_string($file['tmp_name']) || !is_uploaded_file($file['tmp_name'])) {
        return ['ok' => false, 'error' => 'Échec du téléversement de l’image.'];
    }
    $size = (int) ($file['size'] ?? 0);
    if ($size <= 0 || $size > 1024 * 1024) {
        return ['ok' => false, 'error' => 'Image vide ou trop lourde (1 Mo maximum).'];
    }
    $finfo = new finfo(FILEINFO_MIME_TYPE);
    $mime = $finfo->file($file['tmp_name']);
    if (!in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) {
        return ['ok' => false, 'error' => 'Format non pris en charge : utilisez une image JPEG, PNG ou WebP.'];
    }
    $bytes = file_get_contents($file['tmp_name']);
    if ($bytes === false || $bytes === '') {
        return ['ok' => false, 'error' => 'Impossible de lire le fichier image.'];
    }
    return ['ok' => true, 'dataUrl' => 'data:' . $mime . ';base64,' . base64_encode($bytes)];
}

// Traitement des actions POST protégées par jeton CSRF (PRG)
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $submittedToken = isset($_POST['csrf_token']) && is_string($_POST['csrf_token']) ? $_POST['csrf_token'] : null;
    if (!Security::verifyCsrf($submittedToken)) {
        Security::setFlash('error', 'Jeton CSRF invalide ou expiré. Rechargez la page et réessayez.');
        header('Location: /index.php', true, 303);
        exit;
    }

    $action = isset($_POST['action']) && is_string($_POST['action']) ? $_POST['action'] : '';

    if ($action === 'logout') {
        Security::logout();
        header('Location: /login.php', true, 303);
        exit;
    }

    if ($action === 'update_report') {
        $reportId = isset($_POST['report_id']) && is_string($_POST['report_id']) ? trim($_POST['report_id']) : '';
        $newStatus = isset($_POST['new_status']) && is_string($_POST['new_status']) ? trim($_POST['new_status']) : '';
        $note = isset($_POST['note']) && is_string($_POST['note']) ? trim($_POST['note']) : '';

        $redirectQuery = http_build_query(array_filter([
            'tab' => 'moderation',
            'report_status' => is_string($_POST['report_status_filter'] ?? null) ? $_POST['report_status_filter'] : '',
            'report_reason' => is_string($_POST['report_reason_filter'] ?? null) ? $_POST['report_reason_filter'] : '',
            'q' => is_string($_POST['q'] ?? null) ? $_POST['q'] : '',
            'account_status' => is_string($_POST['account_status'] ?? null) ? $_POST['account_status'] : '',
        ], static fn($v) => $v !== ''));

        if (
            preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $reportId) !== 1
            || !array_key_exists($newStatus, Labels::REPORT_STATUSES)
        ) {
            Security::setFlash('error', 'Paramètres de mise à jour de signalement invalides.');
            header('Location: /index.php?' . $redirectQuery, true, 303);
            exit;
        }

        $payload = ['status' => $newStatus];
        if ($note !== '') {
            $payload['note'] = mb_substr($note, 0, 500);
        }

        $res = $api->patch('/api/admin/reports/' . rawurlencode($reportId), $payload, $jwt);
        if ($res->status === 401 || $res->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }

        if ($res->ok()) {
            Security::setFlash(
                'success',
                'Signalement mis à jour (« ' . Labels::reportStatus($newStatus) . ' ») et journalisé.'
            );
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible de mettre à jour le signalement.');
        }

        header('Location: /index.php?' . $redirectQuery, true, 303);
        exit;
    }

    if ($action === 'update_raid_cycle') {
        $uploaded = readUploadedBossImage('boss_image');
        if (!$uploaded['ok']) {
            Security::setFlash('error', (string) ($uploaded['error'] ?? 'Image invalide.'));
        } else {
            $payload = [
                'maxHealth' => (int) ($_POST['max_health'] ?? 0),
                'rewardXp' => (int) ($_POST['reward_xp'] ?? 0),
            ];
            if (!empty($uploaded['dataUrl'])) {
                $payload['bossImage'] = $uploaded['dataUrl'];
            }
            $code = rawurlencode((string) ($_POST['cycle_code'] ?? ''));
            $res = $api->patch('/api/admin/raid-cycles/' . $code, $payload, $jwt);
            Security::setFlash(
                $res->ok() ? 'success' : 'error',
                $res->ok() ? 'Réglages enregistrés pour le prochain cycle.' : ($res->error ?? 'Impossible de modifier le cycle.')
            );
        }
        header('Location: /index.php?tab=raids', true, 303);
        exit;
    }

    if ($action === 'create_raid') {
        $payload = [
            'name' => trim((string) ($_POST['name'] ?? '')),
            'maxHealth' => (int) ($_POST['max_health'] ?? 0),
            'latitude' => (float) ($_POST['latitude'] ?? 0),
            'longitude' => (float) ($_POST['longitude'] ?? 0),
            'radiusMeters' => (int) ($_POST['radius_meters'] ?? 0),
            'elevationMultiplier' => (float) ($_POST['elevation_multiplier'] ?? 1.5),
            'runWeight' => (float) ($_POST['run_weight'] ?? 1.0),
            'bikeWeight' => (float) ($_POST['bike_weight'] ?? 1.0),
            'swimWeight' => (float) ($_POST['swim_weight'] ?? 1.0),
        ];
        $opensAt = parseUtcLocalDateTime(is_string($_POST['opens_at'] ?? null) ? $_POST['opens_at'] : null);
        if ($opensAt !== null) {
            $payload['opensAt'] = $opensAt;
        }
        $expiresAt = parseUtcLocalDateTime(is_string($_POST['expires_at'] ?? null) ? $_POST['expires_at'] : null);
        $payload['expiresAt'] = $expiresAt;

        $uploaded = readUploadedBossImage('boss_image');
        if (!$uploaded['ok']) {
            Security::setFlash('error', (string) ($uploaded['error'] ?? 'Image invalide.'));
            header('Location: /index.php?tab=raids', true, 303);
            exit;
        }
        if (!empty($uploaded['dataUrl'])) {
            $payload['bossImage'] = $uploaded['dataUrl'];
        }

        $res = $api->post('/api/admin/raids', $payload, $jwt);
        if ($res->status === 401 || $res->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if ($res->ok()) {
            $createdName = (string) ($res->data['raid']['name'] ?? $payload['name']);
            Security::setFlash('success', 'Défi collectif « ' . $createdName . ' » créé et diffusé aux joueurs.');
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible de créer le défi collectif.');
        }
        header('Location: /index.php?tab=raids', true, 303);
        exit;
    }

    if ($action === 'update_raid' || $action === 'set_raid_status') {
        $raidId = isset($_POST['raid_id']) && is_string($_POST['raid_id']) ? trim($_POST['raid_id']) : '';
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $raidId) !== 1) {
            Security::setFlash('error', 'Identifiant de défi collectif invalide.');
            header('Location: /index.php?tab=raids', true, 303);
            exit;
        }

        if ($action === 'set_raid_status') {
            $status = isset($_POST['status']) && is_string($_POST['status']) ? trim($_POST['status']) : '';
            $payload = ['status' => $status];
        } else {
            $payload = [
                'name' => trim((string) ($_POST['name'] ?? '')),
                'maxHealth' => (int) ($_POST['max_health'] ?? 0),
                'currentHealth' => (int) ($_POST['current_health'] ?? 0),
                'radiusMeters' => (int) ($_POST['radius_meters'] ?? 0),
                'elevationMultiplier' => (float) ($_POST['elevation_multiplier'] ?? 1.5),
                'runWeight' => (float) ($_POST['run_weight'] ?? 1.0),
                'bikeWeight' => (float) ($_POST['bike_weight'] ?? 1.0),
                'swimWeight' => (float) ($_POST['swim_weight'] ?? 1.0),
                'expiresAt' => parseUtcLocalDateTime(is_string($_POST['expires_at'] ?? null) ? $_POST['expires_at'] : null),
            ];
        }

        $res = $api->patch('/api/admin/raids/' . rawurlencode($raidId), $payload, $jwt);
        if ($res->status === 401 || $res->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if ($res->ok()) {
            Security::setFlash('success', 'Configuration du défi collectif mise à jour et notifiée.');
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible de modifier le défi collectif.');
        }
        header('Location: /index.php?tab=raids', true, 303);
        exit;
    }

    if ($action === 'upload_raid_image' || $action === 'delete_raid_image') {
        $raidId = isset($_POST['raid_id']) && is_string($_POST['raid_id']) ? trim($_POST['raid_id']) : '';
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $raidId) !== 1) {
            Security::setFlash('error', 'Identifiant de défi collectif invalide.');
            header('Location: /index.php?tab=raids', true, 303);
            exit;
        }

        if ($action === 'delete_raid_image') {
            $res = $api->delete('/api/admin/raids/' . rawurlencode($raidId) . '/image', $jwt);
            if ($res->status === 401 || $res->status === 403) {
                Security::logout();
                header('Location: /login.php?expired=1', true, 303);
                exit;
            }
            if ($res->ok()) {
                Security::setFlash('success', 'Image du défi supprimée.');
            } else {
                Security::setFlash('error', $res->error ?? 'Impossible de supprimer l’image.');
            }
            header('Location: /index.php?tab=raids', true, 303);
            exit;
        }

        $uploaded = readUploadedBossImage('boss_image');
        if (!$uploaded['ok'] || empty($uploaded['dataUrl'])) {
            Security::setFlash('error', (string) ($uploaded['error'] ?? 'Veuillez sélectionner une image JPEG, PNG ou WebP (1 Mo max).'));
            header('Location: /index.php?tab=raids', true, 303);
            exit;
        }

        $res = $api->put('/api/admin/raids/' . rawurlencode($raidId) . '/image', ['image' => $uploaded['dataUrl']], $jwt);
        if ($res->status === 401 || $res->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if ($res->ok()) {
            Security::setFlash('success', 'Image du défi enregistrée et diffusée.');
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible d’enregistrer l’image.');
        }
        header('Location: /index.php?tab=raids', true, 303);
        exit;
    }

    if ($action === 'remove_route') {
        $routeId = isset($_POST['route_id']) && is_string($_POST['route_id']) ? trim($_POST['route_id']) : '';
        $routeName = isset($_POST['route_name']) && is_string($_POST['route_name']) ? mb_substr(trim($_POST['route_name']), 0, 60) : '';
        if (preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $routeId) !== 1) {
            Security::setFlash('error', 'Identifiant de parcours invalide.');
            header('Location: /index.php?tab=routes', true, 303);
            exit;
        }

        $res = $api->delete('/api/admin/routes/' . rawurlencode($routeId), $jwt);
        if ($res->status === 401 || $res->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if ($res->ok()) {
            Security::setFlash('success', 'Parcours « ' . $routeName . ' » retiré de la bibliothèque et journalisé.');
        } elseif ($res->status === 404) {
            Security::setFlash('error', 'Ce parcours n’est plus dans la bibliothèque (déjà retiré par son auteur ?).');
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible de retirer le parcours.');
        }
        header('Location: /index.php?tab=routes', true, 303);
        exit;
    }

    if ($action === 'moderate_account') {
        $accountId = isset($_POST['account_id']) && is_string($_POST['account_id']) ? trim($_POST['account_id']) : '';
        $modAction = isset($_POST['mod_action']) && is_string($_POST['mod_action']) ? trim($_POST['mod_action']) : '';
        $reason = isset($_POST['reason']) && is_string($_POST['reason']) ? trim($_POST['reason']) : '';
        $durationHours = isset($_POST['duration_hours']) ? (int) $_POST['duration_hours'] : 24;

        $redirectQuery = http_build_query(array_filter([
            'tab' => 'moderation',
            'report_status' => is_string($_POST['report_status_filter'] ?? null) ? $_POST['report_status_filter'] : '',
            'report_reason' => is_string($_POST['report_reason_filter'] ?? null) ? $_POST['report_reason_filter'] : '',
            'q' => is_string($_POST['q'] ?? null) ? $_POST['q'] : '',
            'account_status' => is_string($_POST['account_status'] ?? null) ? $_POST['account_status'] : '',
        ], static fn($v) => $v !== ''));

        if (
            preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $accountId) !== 1
            || !in_array($modAction, ['warn', 'suspend', 'ban', 'reactivate'], true)
        ) {
            Security::setFlash('error', 'Action de modération de compte invalide.');
            header('Location: /index.php?' . $redirectQuery . '#annuaire', true, 303);
            exit;
        }

        $payload = ['action' => $modAction];
        if ($reason !== '') {
            $payload['reason'] = mb_substr($reason, 0, 1000);
        }
        if ($modAction === 'suspend') {
            $payload['durationHours'] = max(1, min(8760, $durationHours));
        }

        $res = $api->post('/api/admin/accounts/' . rawurlencode($accountId) . '/moderation', $payload, $jwt);
        if ($res->status === 401 || ($res->status === 403 && !is_string($res->error))) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }

        if ($res->ok()) {
            $username = (string) ($res->data['account']['username'] ?? 'le compte');
            $messages = [
                'warn' => 'Avertissement enregistré pour « ' . $username . ' ».',
                'suspend' => 'Compte « ' . $username . ' » suspendu (' . $durationHours . ' h) et sessions coupées.',
                'ban' => 'Compte « ' . $username . ' » banni définitivement et sessions coupées.',
                'reactivate' => 'Compte « ' . $username . ' » réactivé.',
            ];
            Security::setFlash('success', $messages[$modAction]);
        } else {
            Security::setFlash('error', $res->error ?? 'Impossible d’appliquer la sanction.');
        }

        header('Location: /index.php?' . $redirectQuery . '#annuaire', true, 303);
        exit;
    }

    header('Location: /index.php', true, 303);
    exit;
}

// Vérification de la session admin active auprès de l'API
$meRes = $api->get('/api/admin/me', $jwt);
if ($meRes->status === 401 || $meRes->status === 403) {
    Security::logout();
    header('Location: /login.php?expired=1', true, 303);
    exit;
}

// Exports CSV sécurisés (GET ?export=daily|reports|accounts)
if (isset($_GET['export']) && is_string($_GET['export'])) {
    $exportKind = $_GET['export'];
    if ($exportKind === 'daily') {
        $rawRange = isset($_GET['range']) && is_string($_GET['range']) ? $_GET['range'] : '30d';
        $range = in_array($rawRange, ['7d', '30d', '90d'], true) ? $rawRange : '30d';
        $res = $api->get('/api/admin/stats/overview', $jwt, ['range' => $range]);
        $series = ($res->ok() && is_array($res->data['dailySeries'] ?? null)) ? $res->data['dailySeries'] : [];
        $rows = array_map(
            static fn(array $r): array => [
                (string) ($r['day'] ?? ''),
                (int) ($r['newPlayers'] ?? 0),
                (int) ($r['activities'] ?? 0),
                (float) ($r['distanceKm'] ?? 0),
                (int) ($r['xpEarned'] ?? 0),
            ],
            $series
        );
        CsvExport::send('stride-quest-daily-' . $range . '.csv', ['Jour UTC', 'Nouveaux joueurs', 'Sorties', 'Distance (km)', 'XP'], $rows);
    }
    if ($exportKind === 'reports') {
        $st = is_string($_GET['report_status'] ?? null) && array_key_exists($_GET['report_status'], Labels::REPORT_STATUSES)
            ? $_GET['report_status']
            : '';
        $rs = is_string($_GET['report_reason'] ?? null) && array_key_exists($_GET['report_reason'], Labels::REPORT_REASONS)
            ? $_GET['report_reason']
            : '';
        $res = $api->get('/api/admin/reports', $jwt, ['status' => $st, 'reason' => $rs, 'limit' => 100]);
        $items = ($res->ok() && is_array($res->data['reports'] ?? null)) ? $res->data['reports'] : [];
        $rows = array_map(
            static fn(array $r): array => [
                (string) ($r['createdAt'] ?? ''),
                Labels::reportStatus((string) ($r['status'] ?? '')),
                Labels::reportReason((string) ($r['reason'] ?? '')),
                (string) ($r['reported']['username'] ?? ''),
                (string) ($r['reporter']['username'] ?? ''),
                (string) ($r['message'] ?? ''),
            ],
            $items
        );
        CsvExport::send('stride-quest-signalements.csv', ['Date UTC', 'Statut', 'Motif', 'Compte signalé', 'Signalé par', 'Précisions'], $rows);
    }
    if ($exportKind === 'accounts') {
        $q = is_string($_GET['q'] ?? null) ? trim(mb_substr($_GET['q'], 0, 80)) : '';
        $st = is_string($_GET['account_status'] ?? null) && array_key_exists($_GET['account_status'], Labels::ACCOUNT_STATUSES)
            ? $_GET['account_status']
            : '';
        $res = $api->get('/api/admin/accounts', $jwt, ['q' => $q, 'status' => $st, 'limit' => 100]);
        $items = ($res->ok() && is_array($res->data['accounts'] ?? null)) ? $res->data['accounts'] : [];
        $rows = array_map(
            static fn(array $a): array => [
                (string) ($a['username'] ?? ''),
                (string) ($a['email'] ?? ''),
                (string) ($a['role'] ?? 'player'),
                Labels::accountStatus((string) ($a['accountStatus'] ?? 'active')),
                (string) ($a['accountVisibility'] ?? 'public'),
                (int) ($a['level'] ?? 1),
                (int) ($a['experience'] ?? 0),
                (int) ($a['activitiesCount'] ?? 0),
                (int) ($a['openReportsCount'] ?? 0),
                (int) ($a['blocksReceivedCount'] ?? 0),
                (int) ($a['warningsCount'] ?? 0),
                (string) ($a['suspendedUntil'] ?? ''),
                (string) ($a['createdAt'] ?? ''),
            ],
            $items
        );
        CsvExport::send(
            'stride-quest-comptes.csv',
            ['Pseudo', 'Email', 'Rôle', 'Statut', 'Visibilité', 'Niveau', 'XP', 'Sorties', 'Signalements ouverts', 'Blocages reçus', 'Avertissements', 'Suspendu jusqu’au (UTC)', 'Inscription UTC'],
            $rows
        );
    }
}

$rawTab = isset($_GET['tab']) && is_string($_GET['tab']) ? $_GET['tab'] : 'performance';
$activeTab = in_array($rawTab, ['performance', 'raids', 'routes', 'moderation'], true) ? $rawTab : 'performance';
$errors = [];
$openReportsCount = null;

if (!$meRes->ok()) {
    $errors[] = $meRes->error ?? 'Erreur de communication avec l’API interne.';
}

if ($activeTab === 'performance') {
    $rawRange = isset($_GET['range']) && is_string($_GET['range']) ? $_GET['range'] : '30d';
    $range = in_array($rawRange, ['7d', '30d', '90d'], true) ? $rawRange : '30d';

    $overviewRes = $api->get('/api/admin/stats/overview', $jwt, ['range' => $range]);
    $rpgRes = $api->get('/api/admin/stats/rpg', $jwt);
    $healthRes = $api->get('/api/admin/stats/health', $jwt);

    foreach ([$overviewRes, $rpgRes, $healthRes] as $resp) {
        if ($resp->status === 401 || $resp->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if (!$resp->ok() && $resp->error !== null) {
            $errors[] = $resp->error;
        }
    }

    $overview = $overviewRes->ok() ? $overviewRes->data : null;
    $rpg = $rpgRes->ok() ? $rpgRes->data : null;
    $health = $healthRes->ok() ? $healthRes->data : null;
    if (is_array($overview) && isset($overview['kpis']['openReports'])) {
        $openReportsCount = (int) $overview['kpis']['openReports'];
    }

    $pageTitle = 'Performances & Santé';
    ob_start();
    require __DIR__ . '/../templates/performance.php';
    $contentHtml = (string) ob_get_clean();
} elseif ($activeTab === 'raids') {
    $raidsRes = $api->get('/api/admin/raids', $jwt, ['limit' => 50]);
    $auditRes = $api->get('/api/admin/audit-logs', $jwt, ['limit' => 15]);

    foreach ([$raidsRes, $auditRes] as $resp) {
        if ($resp->status === 401 || $resp->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if (!$resp->ok() && $resp->error !== null) {
            $errors[] = $resp->error;
        }
    }

    $raids = ($raidsRes->ok() && isset($raidsRes->data['raids']) && is_array($raidsRes->data['raids']))
        ? $raidsRes->data['raids']
        : [];
    $auditLogs = ($auditRes->ok() && isset($auditRes->data['logs']) && is_array($auditRes->data['logs']))
        ? $auditRes->data['logs']
        : [];

    $pageTitle = 'Configuration des défis collectifs';
    ob_start();
    $cycles = $raidsRes->data['cycles'] ?? [];
    require __DIR__ . '/../templates/raids.php';
    $contentHtml = (string) ob_get_clean();
} elseif ($activeTab === 'routes') {
    $routesRes = $api->get('/api/admin/routes', $jwt, ['limit' => 100]);
    if ($routesRes->status === 401 || $routesRes->status === 403) {
        Security::logout();
        header('Location: /login.php?expired=1', true, 303);
        exit;
    }
    if (!$routesRes->ok() && $routesRes->error !== null) {
        $errors[] = $routesRes->error;
    }
    $publishedRoutes = ($routesRes->ok() && isset($routesRes->data['routes']) && is_array($routesRes->data['routes']))
        ? $routesRes->data['routes']
        : [];
    $communityRoutes = ($routesRes->ok() && isset($routesRes->data['communityRoutes']) && is_array($routesRes->data['communityRoutes']))
        ? $routesRes->data['communityRoutes']
        : [];

    $selectedRoute = null;
    $selectedRouteId = isset($_GET['route']) && is_string($_GET['route']) ? trim($_GET['route']) : '';
    if ($selectedRouteId !== '' && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $selectedRouteId) === 1) {
        $detailRes = $api->get('/api/admin/routes/' . rawurlencode($selectedRouteId), $jwt);
        if ($detailRes->status === 401 || $detailRes->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if ($detailRes->ok() && isset($detailRes->data['route']) && is_array($detailRes->data['route'])) {
            $selectedRoute = $detailRes->data['route'];
        } elseif ($detailRes->error !== null) {
            $errors[] = $detailRes->error;
        }
    }

    $pageTitle = 'Parcours partagés';
    ob_start();
    require __DIR__ . '/../templates/routes.php';
    $contentHtml = (string) ob_get_clean();
} else {
    $reportStatusFilter = isset($_GET['report_status']) && is_string($_GET['report_status'])
        && array_key_exists($_GET['report_status'], Labels::REPORT_STATUSES)
        ? $_GET['report_status']
        : '';
    $reportReasonFilter = isset($_GET['report_reason']) && is_string($_GET['report_reason'])
        && array_key_exists($_GET['report_reason'], Labels::REPORT_REASONS)
        ? $_GET['report_reason']
        : '';
    $accountQuery = isset($_GET['q']) && is_string($_GET['q']) ? trim(mb_substr($_GET['q'], 0, 80)) : '';
    $accountStatusFilter = isset($_GET['account_status']) && is_string($_GET['account_status'])
        && array_key_exists($_GET['account_status'], Labels::ACCOUNT_STATUSES)
        ? $_GET['account_status']
        : '';

    $suspectsRes = $api->get('/api/admin/suspects', $jwt);
    $reportsRes = $api->get('/api/admin/reports', $jwt, [
        'status' => $reportStatusFilter,
        'reason' => $reportReasonFilter,
        'limit' => 50,
    ]);
    $accountsRes = $api->get('/api/admin/accounts', $jwt, [
        'q' => $accountQuery,
        'status' => $accountStatusFilter,
        'limit' => 50,
    ]);
    $auditRes = $api->get('/api/admin/audit-logs', $jwt, ['limit' => 25]);

    foreach ([$suspectsRes, $reportsRes, $accountsRes, $auditRes] as $resp) {
        if ($resp->status === 401 || $resp->status === 403) {
            Security::logout();
            header('Location: /login.php?expired=1', true, 303);
            exit;
        }
        if (!$resp->ok() && $resp->error !== null) {
            $errors[] = $resp->error;
        }
    }

    $suspects = ($suspectsRes->ok() && isset($suspectsRes->data['suspects']) && is_array($suspectsRes->data['suspects']))
        ? $suspectsRes->data['suspects']
        : [];
    $reports = ($reportsRes->ok() && isset($reportsRes->data['reports']) && is_array($reportsRes->data['reports']))
        ? $reportsRes->data['reports']
        : [];
    $accounts = ($accountsRes->ok() && isset($accountsRes->data['accounts']) && is_array($accountsRes->data['accounts']))
        ? $accountsRes->data['accounts']
        : [];
    $auditLogs = ($auditRes->ok() && isset($auditRes->data['logs']) && is_array($auditRes->data['logs']))
        ? $auditRes->data['logs']
        : [];

    $openReportsCount = count(array_filter($reports, static fn(array $r): bool => ($r['status'] ?? '') === 'open'));

    $pageTitle = 'Comptes & Signalements';
    ob_start();
    require __DIR__ . '/../templates/moderation.php';
    $contentHtml = (string) ob_get_clean();
}

$flash = Security::consumeFlash();
require __DIR__ . '/../templates/layout.php';
