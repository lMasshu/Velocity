<?php

declare(strict_types=1);

use StrideAdmin\Security;

/**
 * @var string $pageTitle
 * @var string $activeTab
 * @var array{id: string, username: string, email: string} $admin
 * @var int|null $openReportsCount
 * @var array{type: string, message: string}|null $flash
 * @var string $contentHtml
 */
?>
<!DOCTYPE html>
<html lang="fr" data-theme="light" data-palette="lime-frost">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title><?= Security::e($pageTitle) ?> — Velocity Admin</title>
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="/assets/design-system.css">
  <link rel="stylesheet" href="/assets/dashboard.css">
</head>
<body>
  <header class="sq-topbar">
    <div class="sq-topbar-inner">
      <div class="sq-brand">
        <span class="sq-brand-mark" aria-hidden="true">SQ</span>
        <div>
          <div>Velocity</div>
          <div class="sq-brand-tag">Administration interne</div>
        </div>
      </div>

      <nav class="sq-tabs" aria-label="Sections du tableau de bord">
        <a class="sq-tab <?= $activeTab === 'performance' ? 'sq-tab-active' : '' ?>" href="/index.php?tab=performance">
          Performances &amp; Santé
        </a>
        <a class="sq-tab <?= $activeTab === 'raids' ? 'sq-tab-active' : '' ?>" href="/index.php?tab=raids">
          Défis collectifs
        </a>
        <a class="sq-tab <?= $activeTab === 'routes' ? 'sq-tab-active' : '' ?>" href="/index.php?tab=routes">
          Parcours partagés
        </a>
        <a class="sq-tab <?= $activeTab === 'moderation' ? 'sq-tab-active' : '' ?>" href="/index.php?tab=moderation">
          Comptes &amp; Signalements
          <?php if ($openReportsCount !== null && $openReportsCount > 0): ?>
            <span class="sq-tab-count sq-tabular"><?= Security::e((string) $openReportsCount) ?></span>
          <?php endif; ?>
        </a>
        <a class="sq-tab <?= $activeTab === 'privacy' ? 'sq-tab-active' : '' ?>" href="/privacy.php">
          Demandes RGPD
        </a>
      </nav>

      <div class="sq-controls">
        <label class="sq-admin-user" for="sq-palette-select">Palette</label>
        <select id="sq-palette-select" class="sq-select" aria-label="Palette de couleurs">
          <option value="lime-frost">Lime Frost</option>
          <option value="violet-bloom">Violet Bloom</option>
          <option value="scarlet-snow">Scarlet Snow</option>
        </select>

        <button id="sq-theme-toggle" type="button" class="sq-btn">Mode sombre</button>

        <span class="sq-admin-user"><?= Security::e($admin['username']) ?></span>

        <form method="post" action="/index.php">
          <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
          <input type="hidden" name="action" value="logout">
          <button type="submit" class="sq-btn sq-btn-sm">Déconnexion</button>
        </form>
      </div>
    </div>
  </header>

  <main class="sq-main">
    <?php if ($flash !== null): ?>
      <div class="sq-alert <?= $flash['type'] === 'error' ? 'sq-alert-error' : 'sq-alert-success' ?>" role="status">
        <?= Security::e($flash['message']) ?>
      </div>
    <?php endif; ?>

    <?= $contentHtml ?>
  </main>

  <script src="/assets/theme-controls.js" defer></script>
</body>
</html>
