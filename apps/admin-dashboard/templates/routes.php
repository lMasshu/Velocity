<?php

declare(strict_types=1);

use StrideAdmin\Labels;
use StrideAdmin\Security;

/**
 * @var array<int, array<string, mixed>> $publishedRoutes
 * @var string[] $errors
 */
?>
<div class="sq-page-head">
  <div>
    <h1 class="sq-page-title">Parcours partagés par les joueurs</h1>
    <p class="sq-page-sub">
      Sorties publiées dans la bibliothèque par leur auteur. Les joueurs n'en voient ni l'auteur ni le départ :
      retirez ici un nom ou un tracé inapproprié. Le retrait est définitif et inscrit au journal d'audit.
    </p>
  </div>
</div>

<?php foreach ($errors as $err): ?>
  <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($err) ?></div>
<?php endforeach; ?>

<section class="sq-panel" aria-label="Parcours publiés">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Parcours publiés</h2>
    <span class="sq-panel-sub">Les 100 plus récents</span>
  </div>
  <?php if ($publishedRoutes === []): ?>
    <p class="sq-empty">Aucun parcours publié par un joueur.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Publié le</th>
            <th>Nom</th>
            <th>Sport</th>
            <th>Distance</th>
            <th>Auteur</th>
            <th>Visibilité</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($publishedRoutes as $route): ?>
            <?php
              $routeId = (string) ($route['id'] ?? '');
              $routeName = (string) ($route['name'] ?? '');
              $publisher = is_array($route['publisher'] ?? null) ? $route['publisher'] : [];
              $publisherStatus = (string) ($publisher['accountStatus'] ?? 'active');
              $restricted = ($publisher['restricted'] ?? false) === true;
              $shown = ($route['shown'] ?? false) === true;
            ?>
            <tr>
              <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($route['publishedAt'] ?? ''))) ?></td>
              <td><strong><?= Security::e($routeName) ?></strong></td>
              <td><?= Security::e(Labels::sport((string) ($route['activityType'] ?? ''))) ?></td>
              <td class="sq-tabular"><?= Security::e(Labels::formatNumber(((int) ($route['distanceMeters'] ?? 0)) / 1000, 1)) ?> km</td>
              <td>
                <?= Security::e((string) ($publisher['username'] ?? '')) ?>
                <?php if ($restricted): ?>
                  <span class="sq-pill sq-pill-danger"><?= Security::e(Labels::accountStatus($publisherStatus)) ?></span>
                <?php endif; ?>
              </td>
              <td>
                <?php if ($restricted): ?>
                  <span class="sq-pill sq-pill-warn">Masqué (auteur sanctionné)</span>
                <?php elseif ($shown): ?>
                  <span class="sq-pill sq-pill-ok">Visible</span>
                <?php else: ?>
                  <span class="sq-pill sq-pill-warn">Masqué (tracé trop court avec le réglage de l'auteur)</span>
                <?php endif; ?>
              </td>
              <td>
                <details>
                  <summary class="sq-btn sq-btn-sm">Retirer…</summary>
                  <form method="post" action="/index.php?tab=routes" class="sq-mod-subform">
                    <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                    <input type="hidden" name="action" value="remove_route">
                    <input type="hidden" name="route_id" value="<?= Security::e($routeId) ?>">
                    <input type="hidden" name="route_name" value="<?= Security::e($routeName) ?>">
                    <button type="submit" class="sq-btn sq-btn-sm sq-btn-danger">Confirmer le retrait</button>
                  </form>
                </details>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>
