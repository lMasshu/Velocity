<?php

declare(strict_types=1);

use StrideAdmin\Labels;
use StrideAdmin\Security;

/**
 * @var array<int, array<string, mixed>> $raids
 * @var array<int, array<string, mixed>> $auditLogs
 * @var string[] $errors
 */

$defaultExpires = gmdate('Y-m-d\TH:i', time() + 3 * 86400);
$presets = [
    ['label' => 'Paris', 'lat' => '48.8566', 'lon' => '2.3522', 'radius' => '5000'],
    ['label' => 'Lyon', 'lat' => '45.7640', 'lon' => '4.8357', 'radius' => '5000'],
    ['label' => 'Marseille', 'lat' => '43.2965', 'lon' => '5.3698', 'radius' => '5000'],
    ['label' => 'Bordeaux', 'lat' => '44.8378', 'lon' => '-0.5792', 'radius' => '5000'],
    ['label' => 'Lille', 'lat' => '50.6292', 'lon' => '3.0573', 'radius' => '4000'],
    ['label' => 'Cuignières', 'lat' => '49.4497', 'lon' => '2.4730', 'radius' => '10000'],
];
?>
<div class="sq-page-head">
  <div>
    <h1 class="sq-page-title">Configuration des défis collectifs</h1>
    <p class="sq-page-sub">
      Créez, planifiez et ajustez les défis collectifs en direct. Chaque modification notifie automatiquement les joueurs connectés (flux SSE).
    </p>
  </div>
</div>

<?php foreach ($errors as $err): ?>
  <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($err) ?></div>
<?php endforeach; ?>

<!-- 1. Création d'un raid -->
<?php if ($cycles !== []): ?>
  <section class="sq-panel" aria-labelledby="raid-cycles-heading">
    <h2 id="raid-cycles-heading">Prochains cycles de défis collectifs</h2>
    <p>Les réglages s’appliquent à l’ouverture du prochain cycle.</p>
    <?php foreach ($cycles as $cycle): ?>
      <details>
        <summary><?= Security::e($cycle['name']) ?></summary>
        <form method="post" enctype="multipart/form-data">
          <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
          <input type="hidden" name="action" value="update_raid_cycle">
          <input type="hidden" name="cycle_code" value="<?= Security::e($cycle['code']) ?>">
          <label>Objectif (points) <input type="number" name="max_health" min="1" max="2147483647" required value="<?= (int) $cycle['maxHealth'] ?>"></label>
          <label>Récompense en points de progression <input type="number" name="reward_xp" min="1" max="2147483647" required value="<?= (int) $cycle['rewardXp'] ?>"></label>
          <label>Nouvelle illustration <input type="file" name="boss_image" accept="image/jpeg,image/png,image/webp"></label>
          <button type="submit">Enregistrer pour le prochain cycle</button>
        </form>
      </details>
    <?php endforeach; ?>
  </section>
<?php endif; ?>

<section class="sq-panel" aria-label="Créer un nouveau défi collectif">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Déployer un nouveau défi collectif</h2>
    <span class="sq-panel-sub">Zone circulaire PostGIS calculée depuis le centre + rayon</span>
  </div>

  <div class="sq-actions-row">
    <span class="sq-note">Préréglages rapides :</span>
    <?php foreach ($presets as $p): ?>
      <button
        type="button"
        class="sq-btn sq-btn-sm"
        data-raid-preset="1"
        data-lat="<?= Security::e($p['lat']) ?>"
        data-lon="<?= Security::e($p['lon']) ?>"
        data-radius="<?= Security::e($p['radius']) ?>"
      >
        <?= Security::e($p['label']) ?>
      </button>
    <?php endforeach; ?>
  </div>

  <form method="post" action="/index.php?tab=raids" enctype="multipart/form-data" class="sq-raid-form">
    <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
    <input type="hidden" name="action" value="create_raid">

    <div class="sq-form-grid">
      <div class="sq-field">
        <label for="raid-name">Nom du défi</label>
        <input id="raid-name" name="name" type="text" class="sq-input" required minlength="2" maxlength="120" placeholder="ex. Boucles du Parc Central">
      </div>

      <div class="sq-field">
        <label for="raid-hp">Objectif commun (points)</label>
        <input id="raid-hp" name="max_health" type="number" class="sq-input sq-tabular" required min="100" max="100000000" step="100" value="100000">
      </div>

      <div class="sq-field">
        <label for="raid-lat">Latitude (WGS84)</label>
        <input id="raid-lat" name="latitude" type="number" class="sq-input sq-tabular" required min="-90" max="90" step="0.0001" value="48.8566">
      </div>

      <div class="sq-field">
        <label for="raid-lon">Longitude (WGS84)</label>
        <input id="raid-lon" name="longitude" type="number" class="sq-input sq-tabular" required min="-180" max="180" step="0.0001" value="2.3522">
      </div>

      <div class="sq-field">
        <label for="raid-radius">Rayon de zone (mètres)</label>
        <input id="raid-radius" name="radius_meters" type="number" class="sq-input sq-tabular" required min="100" max="250000" step="100" value="5000">
      </div>

      <div class="sq-field">
        <label for="raid-elev">Multiplicateur dénivelé (D+)</label>
        <input id="raid-elev" name="elevation_multiplier" type="number" class="sq-input sq-tabular" required min="0" max="10" step="0.1" value="1.5">
      </div>

      <div class="sq-field">
        <label for="raid-run">Poids Course (run)</label>
        <input id="raid-run" name="run_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="1.0">
      </div>

      <div class="sq-field">
        <label for="raid-bike">Poids Vélo (bike)</label>
        <input id="raid-bike" name="bike_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="1.0">
      </div>

      <div class="sq-field">
        <label for="raid-swim">Poids Natation (swim)</label>
        <input id="raid-swim" name="swim_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="1.0">
      </div>

      <div class="sq-field">
        <label for="raid-opens">Ouverture UTC (vide = immédiat)</label>
        <input id="raid-opens" name="opens_at" type="datetime-local" class="sq-input sq-tabular">
      </div>

      <div class="sq-field">
        <label for="raid-expires">Expiration UTC (optionnel)</label>
        <input id="raid-expires" name="expires_at" type="datetime-local" class="sq-input sq-tabular" value="<?= Security::e($defaultExpires) ?>">
      </div>

      <div class="sq-field">
        <label for="raid-boss-image">Image du défi (PNG/JPG/WebP, 1 Mo max)</label>
        <input id="raid-boss-image" name="boss_image" type="file" class="sq-input" accept="image/png,image/jpeg,image/webp">
      </div>
    </div>

    <div id="raid-image-preview-wrap" class="sq-boss-preview is-hidden">
      <img id="raid-image-preview" class="sq-boss-thumb-lg" src="" alt="Aperçu de l’image du défi">
      <span id="raid-image-preview-meta" class="sq-note"></span>
    </div>

    <div class="sq-actions-row">
      <button type="submit" class="sq-btn sq-btn-primary">Créer et publier le défi collectif</button>
      <span class="sq-note">Barème live : 0,1 point/m ajusté par allure, endurance, D+ × multiplicateur et poids du sport.</span>
    </div>
  </form>
</section>

<!-- 2. Raids existants -->
<section class="sq-panel" aria-label="Défis collectifs configurés">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Défis collectifs existants</h2>
    <span class="sq-panel-sub sq-tabular"><?= Security::e((string) count($raids)) ?> défi(s) collectif(s)</span>
  </div>

  <?php if ($raids === []): ?>
    <p class="sq-empty">Aucun défi collectif configuré pour l'instant.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Défi &amp; zone</th>
            <th>Statut</th>
            <th>Points restants</th>
            <th>Pondérations</th>
            <th>Engagement</th>
            <th>Fenêtre UTC</th>
            <th>Gestion</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($raids as $raid): ?>
            <?php
              $raidId = (string) ($raid['id'] ?? '');
              $curHp = (int) ($raid['currentHealth'] ?? 0);
              $maxHp = max(1, (int) ($raid['maxHealth'] ?? 1));
              $hpPct = (int) round(($curHp / $maxHp) * 100);
              $status = (string) ($raid['status'] ?? 'active');
              $opensAt = (string) ($raid['opensAt'] ?? '');
              $isScheduled = $status === 'active' && $opensAt !== '' && strtotime($opensAt) > time();
              $pillClass = $isScheduled
                  ? 'sq-pill-warn'
                  : ($status === 'active' ? 'sq-pill-danger' : ($status === 'completed' ? 'sq-pill-ok' : ''));
              $statusLabel = $isScheduled ? 'Planifié' : Labels::raidStatus($status);
              $expiresLocal = !empty($raid['expiresAt']) ? gmdate('Y-m-d\TH:i', (int) strtotime((string) $raid['expiresAt'])) : '';
              $hasImage = !empty($raid['imageUrl']);
              $imgVersion = $hasImage ? md5((string) $raid['imageUrl']) : '';
              $bossInitials = strtoupper(mb_substr(trim((string) ($raid['name'] ?? 'R')), 0, 2));
            ?>
            <tr>
              <td>
                <div class="sq-boss-cell">
                  <?php if ($hasImage): ?>
                    <img
                      class="sq-boss-thumb"
                      src="/raid-image.php?id=<?= Security::e($raidId) ?>&amp;v=<?= Security::e($imgVersion) ?>"
                      alt="Illustration <?= Security::e((string) ($raid['name'] ?? '')) ?>"
                    >
                  <?php else: ?>
                    <span class="sq-boss-thumb-placeholder" aria-hidden="true"><?= Security::e($bossInitials) ?></span>
                  <?php endif; ?>
                  <div>
                    <strong><?= Security::e((string) ($raid['name'] ?? '')) ?></strong>
                    <div class="sq-note sq-tabular">
                      <?= Security::e(Labels::formatNumber((float) ($raid['latitude'] ?? 0), 4)) ?>,
                      <?= Security::e(Labels::formatNumber((float) ($raid['longitude'] ?? 0), 4)) ?> ·
                      <?php if (!empty($raid['hasTerritory'])): ?>
                        Territoire GeoJSON
                      <?php else: ?>
                        Rayon <?= Security::e(Labels::formatNumber(((int) ($raid['radiusMeters'] ?? 0)) / 1000, 1)) ?> km
                      <?php endif; ?>
                    </div>
                  </div>
                </div>
              </td>
              <td><span class="sq-pill <?= Security::e($pillClass) ?>"><?= Security::e($statusLabel) ?></span></td>
              <td>
                <div class="sq-tabular"><?= Security::e(Labels::formatNumber($curHp)) ?> / <?= Security::e(Labels::formatNumber($maxHp)) ?> points restants</div>
                <div class="sq-progress">
                  <svg class="sq-bar-svg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                    <rect class="sq-progress-raid" x="0" y="0" width="<?= max(0, min(100, $hpPct)) ?>" height="8" rx="4" />
                  </svg>
                </div>
              </td>
              <td class="sq-tabular sq-note">
                Run ×<?= Security::e(Labels::formatNumber((float) ($raid['runWeight'] ?? 1), 1)) ?> ·
                Vélo ×<?= Security::e(Labels::formatNumber((float) ($raid['bikeWeight'] ?? 1), 1)) ?> ·
                Nat. ×<?= Security::e(Labels::formatNumber((float) ($raid['swimWeight'] ?? 1), 1)) ?>
                <div>D+ ×<?= Security::e(Labels::formatNumber((float) ($raid['elevationMultiplier'] ?? 1.5), 1)) ?></div>
              </td>
              <td class="sq-tabular">
                <div><strong><?= Security::e(Labels::formatNumber((int) ($raid['participants'] ?? 0))) ?></strong> joueur(s)</div>
                <div class="sq-note"><?= Security::e(Labels::formatNumber((int) ($raid['totalDamage'] ?? 0))) ?> points appliqués</div>
              </td>
              <td class="sq-tabular sq-note">
                <div>Début : <?= Security::e(Labels::formatDate($opensAt)) ?></div>
                <div>Fin : <?= Security::e(Labels::formatDate(isset($raid['expiresAt']) ? (string) $raid['expiresAt'] : null)) ?></div>
              </td>
              <td>
                <div class="sq-actions-row">
                  <?php if ($status === 'active'): ?>
                    <form method="post" action="/index.php?tab=raids">
                      <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                      <input type="hidden" name="action" value="set_raid_status">
                      <input type="hidden" name="raid_id" value="<?= Security::e($raidId) ?>">
                      <button type="submit" name="status" value="expired" class="sq-btn sq-btn-sm">Clôturer</button>
                      <button type="submit" name="status" value="completed" class="sq-btn sq-btn-sm">Objectif atteint</button>
                    </form>
                  <?php else: ?>
                    <form method="post" action="/index.php?tab=raids">
                      <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                      <input type="hidden" name="action" value="set_raid_status">
                      <input type="hidden" name="raid_id" value="<?= Security::e($raidId) ?>">
                      <button type="submit" name="status" value="active" class="sq-btn sq-btn-sm sq-btn-primary">Réactiver</button>
                    </form>
                  <?php endif; ?>
                </div>

                <details class="sq-details">
                  <summary class="sq-details-summary">Configurer</summary>
                  <form method="post" action="/index.php?tab=raids" class="sq-edit-raid-form">
                    <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                    <input type="hidden" name="action" value="update_raid">
                    <input type="hidden" name="raid_id" value="<?= Security::e($raidId) ?>">

                    <div class="sq-field">
                      <label>Nom</label>
                      <input name="name" type="text" class="sq-input" required maxlength="120" value="<?= Security::e((string) ($raid['name'] ?? '')) ?>">
                    </div>
                    <div class="sq-edit-row">
                      <div class="sq-field">
                        <label>Objectif (points)</label>
                        <input name="max_health" type="number" class="sq-input sq-tabular" required min="100" max="100000000" value="<?= Security::e((string) $maxHp) ?>">
                      </div>
                      <div class="sq-field">
                        <label>Points restants</label>
                        <input name="current_health" type="number" class="sq-input sq-tabular" required min="0" max="100000000" value="<?= Security::e((string) $curHp) ?>">
                      </div>
                    </div>
                    <div class="sq-edit-row">
                      <div class="sq-field">
                        <label>Rayon (m)</label>
                        <input name="radius_meters" type="number" class="sq-input sq-tabular" required min="100" max="250000" value="<?= Security::e((string) ($raid['radiusMeters'] ?? 5000)) ?>">
                      </div>
                      <div class="sq-field">
                        <label>D+ mult.</label>
                        <input name="elevation_multiplier" type="number" class="sq-input sq-tabular" required min="0" max="10" step="0.1" value="<?= Security::e((string) ($raid['elevationMultiplier'] ?? 1.5)) ?>">
                      </div>
                    </div>
                    <div class="sq-edit-row">
                      <div class="sq-field">
                        <label>Run</label>
                        <input name="run_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="<?= Security::e((string) ($raid['runWeight'] ?? 1)) ?>">
                      </div>
                      <div class="sq-field">
                        <label>Vélo</label>
                        <input name="bike_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="<?= Security::e((string) ($raid['bikeWeight'] ?? 1)) ?>">
                      </div>
                      <div class="sq-field">
                        <label>Nat.</label>
                        <input name="swim_weight" type="number" class="sq-input sq-tabular" required min="0.1" max="10" step="0.1" value="<?= Security::e((string) ($raid['swimWeight'] ?? 1)) ?>">
                      </div>
                    </div>
                    <div class="sq-field">
                      <label>Expiration UTC</label>
                      <input name="expires_at" type="datetime-local" class="sq-input sq-tabular" value="<?= Security::e($expiresLocal) ?>">
                    </div>
                    <button type="submit" class="sq-btn sq-btn-sm sq-btn-primary">Enregistrer</button>
                  </form>

                  <form method="post" action="/index.php?tab=raids" enctype="multipart/form-data" class="sq-edit-raid-form">
                    <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                    <input type="hidden" name="action" value="upload_raid_image">
                    <input type="hidden" name="raid_id" value="<?= Security::e($raidId) ?>">
                    <div class="sq-field">
                      <label>Image du défi (PNG/JPG/WebP, 1 Mo)</label>
                      <input name="boss_image" type="file" class="sq-input" accept="image/png,image/jpeg,image/webp" required>
                    </div>
                    <div class="sq-actions-row">
                      <button type="submit" class="sq-btn sq-btn-sm sq-btn-primary">
                        <?= $hasImage ? 'Remplacer l’image' : 'Ajouter une image' ?>
                      </button>
                    </div>
                  </form>

                  <?php if ($hasImage): ?>
                    <form method="post" action="/index.php?tab=raids" class="sq-inline-form">
                      <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                      <input type="hidden" name="action" value="delete_raid_image">
                      <input type="hidden" name="raid_id" value="<?= Security::e($raidId) ?>">
                      <button type="submit" class="sq-btn sq-btn-sm">Supprimer l’image</button>
                    </form>
                  <?php endif; ?>
                </details>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>

<?php if ($auditLogs !== []): ?>
  <section class="sq-panel" aria-label="Journal d'audit des défis collectifs">
    <div class="sq-panel-head">
      <h2 class="sq-panel-title">Dernières actions administrateur</h2>
      <span class="sq-panel-sub">Journal immuable <code>admin_audit_logs</code></span>
    </div>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Admin</th>
            <th>Action</th>
            <th>Cible</th>
            <th>Détails</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($auditLogs as $log): ?>
            <tr>
              <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($log['createdAt'] ?? ''))) ?></td>
              <td><strong><?= Security::e((string) ($log['adminUsername'] ?? '')) ?></strong></td>
              <td><span class="sq-pill"><?= Security::e(Labels::auditAction((string) ($log['action'] ?? ''))) ?></span></td>
              <td class="sq-mono"><?= Security::e((string) ($log['targetType'] ?? '')) ?> #<?= Security::e(substr((string) ($log['targetId'] ?? ''), 0, 8)) ?></td>
              <td class="sq-note"><?= Security::e(json_encode($log['details'] ?? [], JSON_UNESCAPED_UNICODE) ?: '{}') ?></td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  </section>
<?php endif; ?>

<script src="/assets/raid-presets.js" defer></script>
