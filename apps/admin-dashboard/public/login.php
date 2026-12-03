<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Config.php';
require_once __DIR__ . '/../src/Security.php';
require_once __DIR__ . '/../src/ApiClient.php';

use StrideAdmin\ApiClient;
use StrideAdmin\Security;

Security::sendHeaders();
Security::startSession();

if (Security::isAuthenticated()) {
    header('Location: /index.php', true, 303);
    exit;
}

$error = null;
$email = '';

if (isset($_GET['expired']) && $_GET['expired'] === '1') {
    $error = 'Votre session administrateur a expiré ou vos droits ont changé. Reconnectez-vous.';
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $submittedToken = isset($_POST['csrf_token']) && is_string($_POST['csrf_token']) ? $_POST['csrf_token'] : null;
    $email = isset($_POST['email']) && is_string($_POST['email']) ? trim($_POST['email']) : '';
    $password = isset($_POST['password']) && is_string($_POST['password']) ? $_POST['password'] : '';

    if (!Security::verifyCsrf($submittedToken)) {
        $error = 'Jeton CSRF invalide. Rechargez la page et réessayez.';
    } elseif ($email === '' || $password === '') {
        $error = 'Veuillez saisir votre e-mail et votre mot de passe.';
    } else {
        $api = new ApiClient();
        $loginRes = $api->post('/api/auth/login', [
            'email' => $email,
            'password' => $password,
        ]);

        if (!$loginRes->ok() || !isset($loginRes->data['token']) || !is_string($loginRes->data['token'])) {
            $error = $loginRes->error ?? 'Identifiants invalides.';
        } else {
            $token = $loginRes->data['token'];
            $meRes = $api->get('/api/admin/me', $token);
            if ($meRes->status === 403) {
                $error = 'Ce compte ne dispose pas des droits administrateur actifs.';
            } elseif (!$meRes->ok() || !is_array($meRes->data)) {
                $error = $meRes->error ?? 'Impossible de vérifier le rôle administrateur.';
            } else {
                Security::loginAdmin($token, $meRes->data);
                header('Location: /index.php', true, 303);
                exit;
            }
        }
    }
}
?>
<!DOCTYPE html>
<html lang="fr" data-theme="light" data-palette="lime-frost">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Connexion — Stride Quest Admin</title>
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="/assets/design-system.css">
  <link rel="stylesheet" href="/assets/dashboard.css">
</head>
<body>
  <main class="sq-login-shell">
    <section class="sq-login-card" aria-labelledby="login-heading">
      <div class="sq-brand">
        <span class="sq-brand-mark" aria-hidden="true">SQ</span>
        <div>
          <div id="login-heading">Stride Quest — Administration</div>
          <div class="sq-brand-tag">Accès interne restreint</div>
        </div>
      </div>

      <p class="sq-note">
        Authentification vérifiée côté serveur par l'API Fastify (JWT signé + rôle <code>admin</code> en base PostgreSQL).
      </p>

      <?php if ($error !== null): ?>
        <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($error) ?></div>
      <?php endif; ?>

      <form method="post" action="/login.php" class="sq-login-form">
        <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">

        <div class="sq-field">
          <label for="admin-email">Adresse e-mail</label>
          <input
            id="admin-email"
            name="email"
            type="email"
            class="sq-input"
            required
            autocomplete="username"
            value="<?= Security::e($email) ?>"
          >
        </div>

        <div class="sq-field">
          <label for="admin-password">Mot de passe</label>
          <input
            id="admin-password"
            name="password"
            type="password"
            class="sq-input"
            required
            autocomplete="current-password"
          >
        </div>

        <button type="submit" class="sq-btn sq-btn-primary sq-w-full">Se connecter</button>
      </form>
    </section>
  </main>
</body>
</html>
