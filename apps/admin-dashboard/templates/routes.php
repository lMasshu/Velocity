<?php

declare(strict_types=1);

use StrideAdmin\Labels;
use StrideAdmin\Security;
use StrideAdmin\SvgCharts;

/**
 * @var array<int, array<string, mixed>> $publishedRoutes
 * @var array<int, array<string, mixed>> $communityRoutes
 * @var array<string, mixed>|null $selectedRoute
 * @var string[] $errors
 */
$communityRoutes = is_array($communityRoutes ?? null) ? $communityRoutes : [];
$selectedRoute = is_array($selectedRoute ?? null) ? $selectedRoute : null;
?>
<div class="sq-page-head">
  <div>
    <h1 class="sq-page-title">Parcours partagés &amp; communautaires</h1>
    <p class="sq-page-sub">
      Consultez le tracé public, les métriques et la fréquentation des parcours publiés par les joueurs ou créés par la communauté (3+ joueurs).
      Le départ privé d'un auteur n'est jamais exposé.
    </p>
  </div>
</div>

<?php foreach ($errors as $err): ?>
  <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($err) ?></div>
<?php endforeach; ?>

<?php if ($selectedRoute !== null): ?>
  <?php
    $selId = (string) ($selectedRoute['id'] ?? '');
    $selKind = (string) ($selectedRoute['kind'] ?? 'published');
    $selName = isset($selectedRoute['name']) && is_string($selectedRoute['name']) && trim($selectedRoute['name']) !== ''
        ? $selectedRoute['name']
        : 'Parcours communautaire #' . substr($selId, 0, 8);
    $selSport = (string) ($selectedRoute['activityType'] ?? '');
    $selDist = (int) ($selectedRoute['distanceMeters'] ?? 0);
    $selElev = (int) ($selectedRoute['elevationGainMeters'] ?? 0);
    $selDur = (int) ($selectedRoute['medianDurationSeconds'] ?? 0);
    $selLoop = ($selectedRoute['isLoop'] ?? false) === true;
    $selPlayers = (int) ($selectedRoute['playerCount'] ?? 0);
    $selCompletions = (int) ($selectedRoute['completionCount'] ?? 0);
    $selCompletions30d = (int) ($selectedRoute['completions30d'] ?? 0);
    $selShown = ($selectedRoute['shown'] ?? false) === true;
    $selMask = isset($selectedRoute['publicMaskMeters']) && $selectedRoute['publicMaskMeters'] !== null
        ? (int) $selectedRoute['publicMaskMeters']
        : null;
    $selStart = is_array($selectedRoute['publicStart'] ?? null) ? $selectedRoute['publicStart'] : null;
    $selSegments = is_array($selectedRoute['publicTrackSegments'] ?? null) ? $selectedRoute['publicTrackSegments'] : [];
    $selPublisher = is_array($selectedRoute['publisher'] ?? null) ? $selectedRoute['publisher'] : null;
    $selRestricted = $selPublisher !== null && (($selPublisher['restricted'] ?? false) === true);
  ?>
  <section class="sq-panel sq-route-detail" aria-label="Détail du parcours sélectionné" id="detail-parcours">
    <div class="sq-panel-head">
      <div>
        <h2 class="sq-panel-title"><?= Security::e($selName) ?></h2>
        <span class="sq-panel-sub">
          <?= $selKind === 'published' ? 'Publié par un joueur' : 'Parcours communautaire (3+ joueurs)' ?>
          · <?= Security::e(Labels::sport($selSport)) ?>
          · <?= $selLoop ? 'Boucle' : 'Aller simple' ?>
        </span>
      </div>
      <div class="sq-actions-row">
        <?php if ($selRestricted): ?>
          <span class="sq-pill sq-pill-warn">Masqué (auteur sanctionné)</span>
        <?php elseif ($selShown): ?>
          <span class="sq-pill sq-pill-ok">Visible dans la bibliothèque</span>
        <?php else: ?>
          <span class="sq-pill sq-pill-warn">Masqué (&lt; 200 m visibles)</span>
        <?php endif; ?>
        <a class="sq-btn sq-btn-sm" href="/index.php?tab=routes">Fermer</a>
      </div>
    </div>

    <div class="sq-grid-2">
      <div class="sq-route-trace-box">
        <?= SvgCharts::routeTrace($selSegments, $selLoop) ?>
        <div class="sq-route-legend">
          <div class="sq-route-legend-items">
            <span><span class="sq-route-dot sq-route-dot-start" aria-hidden="true"></span>Début public</span>
            <span><span class="sq-route-dot sq-route-dot-end" aria-hidden="true"></span>Fin publique</span>
            <span class="sq-tabular"><?= Security::e((string) count($selSegments)) ?> segment<?= count($selSegments) > 1 ? 's' : '' ?></span>
          </div>
          <?php if ($selStart !== null && isset($selStart['lat'], $selStart['lng'])): ?>
            <?php
              $latStr = number_format((float) $selStart['lat'], 5, '.', '');
              $lngStr = number_format((float) $selStart['lng'], 5, '.', '');
              $osmUrl = 'https://www.openstreetmap.org/?mlat=' . rawurlencode($latStr) . '&mlon=' . rawurlencode($lngStr) . '#map=14/' . rawurlencode($latStr) . '/' . rawurlencode($lngStr);
            ?>
            <a class="sq-accent-text sq-tabular" href="<?= Security::e($osmUrl) ?>" target="_blank" rel="noopener noreferrer">
              <?= Security::e($latStr . ', ' . $lngStr) ?> · OpenStreetMap ↗
            </a>
          <?php endif; ?>
        </div>
      </div>

      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Distance &amp; D+</dt>
          <dd class="sq-metric-value">
            <?= Security::e(Labels::formatNumber($selDist / 1000, 2)) ?> km
            <span class="sq-panel-sub">· <?= Security::e(Labels::formatNumber($selElev)) ?> m D+</span>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Durée médiane &amp; allure</dt>
          <dd class="sq-metric-value">
            <?= Security::e(Labels::formatDuration($selDur)) ?>
            <span class="sq-panel-sub">· <?= Security::e(Labels::formatPaceOrSpeed($selDist, $selDur, $selSport)) ?></span>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Fréquentation</dt>
          <dd class="sq-metric-value sq-gold-text">
            <?= Security::e(Labels::formatNumber($selCompletions)) ?> passages
            <span class="sq-panel-sub">· <?= Security::e(Labels::formatNumber($selPlayers)) ?> joueurs · <?= Security::e(Labels::formatNumber($selCompletions30d)) ?> sur 30j</span>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Masquage appliqué</dt>
          <dd class="sq-metric-value">
            <?php if ($selMask === null): ?>
              —
            <?php elseif ($selMask === 0): ?>
              0 m (tracé entier)
            <?php else: ?>
              <?= Security::e(Labels::formatNumber($selMask)) ?> m
            <?php endif; ?>
          </dd>
        </div>
        <?php if ($selPublisher !== null): ?>
          <div class="sq-kv-item">
            <dt>Auteur</dt>
            <dd>
              <a class="sq-accent-text" href="/index.php?tab=moderation&amp;q=<?= Security::e(rawurlencode((string) ($selPublisher['username'] ?? ''))) ?>#annuaire">
                <strong><?= Security::e((string) ($selPublisher['username'] ?? '')) ?></strong>
              </a>
              <span class="sq-panel-sub">
                (<?= Security::e(Labels::accountStatus((string) ($selPublisher['accountStatus'] ?? 'active'))) ?>
                · <?= Security::e(Labels::formatNumber((int) ($selPublisher['publishedRoutesCount'] ?? 1))) ?> publié<?= ((int) ($selPublisher['publishedRoutesCount'] ?? 1)) > 1 ? 's' : '' ?>)
              </span>
            </dd>
          </div>
        <?php endif; ?>
        <div class="sq-kv-item">
          <dt><?= $selKind === 'published' ? 'Publié le' : 'Créé le' ?></dt>
          <dd class="sq-tabular">
            <?= Security::e(Labels::formatDate((string) ($selKind === 'published' ? ($selectedRoute['publishedAt'] ?? '') : ($selectedRoute['createdAt'] ?? '')))) ?>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Identifiant</dt>
          <dd class="sq-mono"><?= Security::e($selId) ?></dd>
        </div>
      </dl>
    </div>

    <?php if ($selKind === 'published'): ?>
      <div class="sq-actions-row">
        <details>
          <summary class="sq-btn sq-btn-sm sq-btn-danger">Retirer ce parcours de la bibliothèque…</summary>
          <form method="post" action="/index.php?tab=routes" class="sq-mod-subform">
            <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
            <input type="hidden" name="action" value="remove_route">
            <input type="hidden" name="route_id" value="<?= Security::e($selId) ?>">
            <input type="hidden" name="route_name" value="<?= Security::e($selName) ?>">
            <button type="submit" class="sq-btn sq-btn-sm sq-btn-danger">Confirmer le retrait définitif</button>
          </form>
        </details>
      </div>
    <?php endif; ?>
  </section>
<?php endif; ?>

<section class="sq-panel" aria-label="Parcours publiés">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Parcours publiés par les joueurs</h2>
    <span class="sq-panel-sub">Les 100 plus récents · modération des noms et tracés</span>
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
            <th>Distance &amp; D+</th>
            <th>Auteur</th>
            <th>Visibilité</th>
            <th>Actions</th>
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
              $isLoop = ($route['isLoop'] ?? false) === true;
              $elev = (int) ($route['elevationGainMeters'] ?? 0);
            ?>
            <tr>
              <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($route['publishedAt'] ?? ''))) ?></td>
              <td>
                <strong><?= Security::e($routeName) ?></strong>
                <div class="sq-panel-sub"><?= $isLoop ? 'Boucle' : 'Aller simple' ?></div>
              </td>
              <td><?= Security::e(Labels::sport((string) ($route['activityType'] ?? ''))) ?></td>
              <td class="sq-tabular">
                <?= Security::e(Labels::formatNumber(((int) ($route['distanceMeters'] ?? 0)) / 1000, 1)) ?> km
                <div class="sq-panel-sub"><?= Security::e(Labels::formatNumber($elev)) ?> m D+</div>
              </td>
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
                  <span class="sq-pill sq-pill-warn">Masqué (&lt; 200 m visibles)</span>
                <?php endif; ?>
              </td>
              <td>
                <div class="sq-actions-row">
                  <a class="sq-btn sq-btn-sm" href="/index.php?tab=routes&amp;route=<?= Security::e(rawurlencode($routeId)) ?>#detail-parcours">Détails</a>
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
                </div>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>

<section class="sq-panel" aria-label="Parcours communautaires">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Parcours communautaires (3+ joueurs)</h2>
    <span class="sq-panel-sub">Détectés automatiquement à partir des sorties répétées · triés par passages</span>
  </div>
  <?php if ($communityRoutes === []): ?>
    <p class="sq-empty">Aucun parcours communautaire (au moins 3 joueurs distincts) pour le moment.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Parcours</th>
            <th>Sport</th>
            <th>Distance &amp; D+</th>
            <th>Durée médiane</th>
            <th>Fréquentation</th>
            <th>Visibilité</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($communityRoutes as $route): ?>
            <?php
              $routeId = (string) ($route['id'] ?? '');
              $routeName = isset($route['name']) && is_string($route['name']) && trim($route['name']) !== ''
                  ? $route['name']
                  : 'Parcours #' . substr($routeId, 0, 8);
              $shown = ($route['shown'] ?? false) === true;
              $isLoop = ($route['isLoop'] ?? false) === true;
              $elev = (int) ($route['elevationGainMeters'] ?? 0);
              $dur = (int) ($route['medianDurationSeconds'] ?? 0);
            ?>
            <tr>
              <td>
                <strong><?= Security::e($routeName) ?></strong>
                <div class="sq-panel-sub"><?= $isLoop ? 'Boucle' : 'Aller simple' ?> · créé le <?= Security::e(Labels::formatDate((string) ($route['createdAt'] ?? ''))) ?></div>
              </td>
              <td><?= Security::e(Labels::sport((string) ($route['activityType'] ?? ''))) ?></td>
              <td class="sq-tabular">
                <?= Security::e(Labels::formatNumber(((int) ($route['distanceMeters'] ?? 0)) / 1000, 1)) ?> km
                <div class="sq-panel-sub"><?= Security::e(Labels::formatNumber($elev)) ?> m D+</div>
              </td>
              <td class="sq-tabular"><?= Security::e(Labels::formatDuration($dur)) ?></td>
              <td class="sq-tabular">
                <strong><?= Security::e(Labels::formatNumber((int) ($route['completionCount'] ?? 0))) ?></strong> passages
                <div class="sq-panel-sub"><?= Security::e(Labels::formatNumber((int) ($route['playerCount'] ?? 0))) ?> joueurs</div>
              </td>
              <td>
                <?php if ($shown): ?>
                  <span class="sq-pill sq-pill-ok">Visible</span>
                <?php else: ?>
                  <span class="sq-pill sq-pill-warn">Masqué (&lt; 200 m visibles)</span>
                <?php endif; ?>
              </td>
              <td>
                <a class="sq-btn sq-btn-sm" href="/index.php?tab=routes&amp;route=<?= Security::e(rawurlencode($routeId)) ?>#detail-parcours">Détails</a>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>
