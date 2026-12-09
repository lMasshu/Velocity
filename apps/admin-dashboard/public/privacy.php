<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/Security.php';
require_once __DIR__ . '/../src/ApiClient.php';

use StrideAdmin\ApiClient;
use StrideAdmin\Security;

Security::sendHeaders();
header('Cache-Control: no-store');
Security::startSession();
$jwt = Security::jwt();
$admin = Security::admin();
if (!Security::isAuthenticated() || $jwt === null || $admin === null) {
    header('Location: /login.php', true, 303);
    exit;
}

$api = new ApiClient();
$decisions = [
    'needs_information' => 'Demander un complément',
    'extended' => 'Motiver une prolongation',
    'completed' => 'Clore après traitement',
    'refused' => 'Refuser avec un motif',
    'erasing' => 'Approuver et lancer la suppression du compte',
];
$kinds = [
    'access' => 'Accès',
    'rectification' => 'Rectification',
    'erasure' => 'Suppression de compte',
    'restriction' => 'Limitation',
    'objection' => 'Opposition',
    'portability' => 'Portabilité',
    'withdrawal' => 'Retrait du consentement',
];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $csrf = is_string($_POST['csrf_token'] ?? null) ? $_POST['csrf_token'] : null;
    $id = is_string($_POST['request_id'] ?? null) ? $_POST['request_id'] : '';
    $decision = is_string($_POST['decision'] ?? null) ? $_POST['decision'] : '';
    $message = is_string($_POST['message'] ?? null) ? trim($_POST['message']) : '';
    $export = is_string($_POST['exported_json'] ?? null) ? trim($_POST['exported_json']) : '';
    if (!Security::verifyCsrf($csrf) || !isset($decisions[$decision]) ||
        preg_match('/^[0-9a-f-]{36}$/D', $id) !== 1 || $message === '') {
        Security::setFlash('error', 'Demande de mise à jour invalide.');
    } else {
        $result = $api->post('/api/admin/privacy/requests/' . rawurlencode($id), [
            'decision' => $decision,
            'message' => $message,
            ...($export !== '' ? ['exportedJson' => $export] : []),
        ], $jwt);
        Security::setFlash($result->ok() ? 'success' : 'error', $result->ok()
            ? 'La réponse a été transmise.'
            : ($result->error ?? 'Impossible de transmettre la réponse.'));
    }
    header('Location: /privacy.php', true, 303);
    exit;
}

$result = $api->get('/api/admin/privacy/requests', $jwt);
if ($result->status === 401) {
    Security::logout();
    header('Location: /login.php?expired=1', true, 303);
    exit;
}
if ($result->status === 403) {
    http_response_code(403);
}
$pageTitle = 'Demandes RGPD';
$activeTab = 'privacy';
$openReportsCount = null;
$flash = Security::consumeFlash();
ob_start();
?>
<h1>Demandes RGPD</h1>
<?php if (!$result->ok()): ?>
  <p><?= Security::e($result->status === 404 ? 'Le traitement des demandes n’est pas activé.' : ($result->error ?? 'Impossible de charger les demandes.')) ?></p>
<?php elseif (!$result->data): ?>
  <p>Aucune demande en attente.</p>
<?php else: ?>
  <?php foreach ($result->data as $request): ?>
    <article class="sq-card">
      <h2><?= Security::e($kinds[$request['kind']] ?? 'Demande') ?></h2>
      <p>Référence : <?= Security::e((string) $request['id']) ?></p>
      <p>Compte : <?= Security::e((string) $request['username']) ?> (<?= Security::e((string) $request['playerId']) ?>)</p>
      <p>Échéance : <time datetime="<?= Security::e((string) $request['dueAt']) ?>"><?= Security::e(substr((string) $request['dueAt'], 0, 10)) ?></time></p>
      <?php if ($request['detail'] !== ''): ?>
        <p><?= nl2br(Security::e((string) $request['detail'])) ?></p>
      <?php endif; ?>
      <?php if ($request['response'] !== null): ?>
        <p>Dernière réponse : <?= nl2br(Security::e((string) $request['response'])) ?></p>
      <?php endif; ?>
      <?php if ($request['supplement'] !== null): ?>
        <p>Complément du membre : <?= nl2br(Security::e((string) $request['supplement'])) ?></p>
      <?php endif; ?>
      <?php if ($request['status'] === 'erasing'): ?>
        <p>Effacement en cours. La confirmation sera envoyée après traitement.</p>
      <?php else: ?>
      <form method="post" action="/privacy.php">
        <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
        <input type="hidden" name="request_id" value="<?= Security::e((string) $request['id']) ?>">
        <label>
          Décision
          <select name="decision" required>
            <option value="">Choisir une décision</option>
            <?php foreach ($decisions as $value => $label): ?>
              <?php if (($request['kind'] !== 'erasure' || $value !== 'completed') &&
                        ($request['kind'] === 'erasure' || $value !== 'erasing')): ?>
                <option value="<?= Security::e($value) ?>"><?= Security::e($label) ?></option>
              <?php endif; ?>
            <?php endforeach; ?>
          </select>
        </label>
        <label>
          Réponse au membre
          <textarea name="message" maxlength="4000" required></textarea>
        </label>
        <?php if (in_array($request['kind'], ['access', 'portability'], true)): ?>
          <label>
            Export JSON vérifié (facultatif, disponible 7 jours après clôture)
            <textarea name="exported_json" maxlength="250000"></textarea>
          </label>
        <?php endif; ?>
        <button type="submit" class="sq-btn">Envoyer la réponse</button>
      </form>
      <?php endif; ?>
    </article>
  <?php endforeach; ?>
<?php endif; ?>
<?php
$contentHtml = (string) ob_get_clean();
require __DIR__ . '/../templates/layout.php';
