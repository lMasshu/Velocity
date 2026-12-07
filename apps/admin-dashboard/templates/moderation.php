<?php

declare(strict_types=1);

use StrideAdmin\Labels;
use StrideAdmin\Security;

/**
 * @var array<int, array<string, mixed>> $suspects
 * @var array<int, array<string, mixed>> $reports
 * @var array<int, array<string, mixed>> $accounts
 * @var array<int, array<string, mixed>> $auditLogs
 * @var string $reportStatusFilter
 * @var string $reportReasonFilter
 * @var string $accountQuery
 * @var string $accountStatusFilter
 * @var string[] $errors
 */
?>
<div class="sq-page-head">
  <div>
    <h1 class="sq-page-title">Gestion des comptes &amp; Signalements</h1>
    <p class="sq-page-sub">
      Radar comptes suspects, file des signalements, sanctions de comptes (avertir, suspendre, bannir, réactiver) et journal d'audit.
    </p>
  </div>
</div>

<?php foreach ($errors as $err): ?>
  <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($err) ?></div>
<?php endforeach; ?>

<!-- 1. Radar comptes suspects -->
<section class="sq-panel" aria-label="Radar comptes suspects">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Radar comptes suspects</h2>
    <span class="sq-panel-sub sq-tabular"><?= Security::e((string) count($suspects)) ?> compte(s) détecté(s)</span>
  </div>

  <?php if ($suspects === []): ?>
    <p class="sq-empty">Aucun compte suspect détecté selon les seuils actuels (zone grise vitesse, rafales AntiCheat, pics de points 24h, triche/blocages).</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Priorité</th>
            <th>Joueur</th>
            <th>Signaux détectés</th>
            <th>Indicateurs</th>
            <th>Sorties zone grise</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($suspects as $suspect): ?>
            <?php
              $isHigh = ($suspect['severity'] ?? 'medium') === 'high';
              $flags = is_array($suspect['flags'] ?? null) ? $suspect['flags'] : [];
              $acts = is_array($suspect['suspiciousActivities'] ?? null) ? $suspect['suspiciousActivities'] : [];
            ?>
            <tr>
              <td>
                <span class="sq-pill <?= $isHigh ? 'sq-pill-danger' : 'sq-pill-warn' ?>">
                  <?= $isHigh ? 'Élevée' : 'Moyenne' ?>
                </span>
              </td>
              <td>
                <strong><?= Security::e((string) ($suspect['username'] ?? '')) ?></strong>
                <div class="sq-note sq-tabular">
                  Niv. <?= Security::e((string) ($suspect['level'] ?? 1)) ?> ·
                  <?= Security::e(Labels::accountStatus((string) ($suspect['accountStatus'] ?? 'active'))) ?>
                </div>
                <div class="sq-note">
                  <a class="sq-accent-text" href="/index.php?tab=moderation&amp;q=<?= Security::e(rawurlencode((string) ($suspect['username'] ?? ''))) ?>#annuaire">Modérer ce compte →</a>
                </div>
              </td>
              <td>
                <ul class="sq-flags-list">
                  <?php foreach ($flags as $flag): ?>
                    <li><?= Security::e((string) $flag) ?></li>
                  <?php endforeach; ?>
                </ul>
              </td>
              <td class="sq-tabular">
                <div>Rejets 7j : <strong><?= Security::e((string) ($suspect['rejectionsLast7d'] ?? 0)) ?></strong></div>
                <div>Points 24h : <strong><?= Security::e(Labels::formatNumber((int) ($suspect['xpLast24h'] ?? 0))) ?></strong></div>
                <div>Triche : <strong><?= Security::e((string) ($suspect['cheatingReports'] ?? 0)) ?></strong> · Blocages : <strong><?= Security::e((string) ($suspect['blocksReceived'] ?? 0)) ?></strong></div>
              </td>
              <td>
                <?php if ($acts === []): ?>
                  <span class="sq-note">—</span>
                <?php else: ?>
                  <ul class="sq-flags-list">
                    <?php foreach (array_slice($acts, 0, 3) as $a): ?>
                      <li class="sq-tabular">
                        <?= Security::e(Labels::sport((string) ($a['activityType'] ?? ''))) ?> ·
                        <strong><?= Security::e(Labels::formatNumber((float) ($a['speedKmh'] ?? 0), 1)) ?> km/h</strong>
                        (<?= Security::e(Labels::formatNumber(((int) ($a['distanceMeters'] ?? 0)) / 1000, 1)) ?> km,
                        <?= Security::e(Labels::source(isset($a['externalSource']) ? (string) $a['externalSource'] : null)) ?>)
                      </li>
                    <?php endforeach; ?>
                  </ul>
                <?php endif; ?>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>

<!-- 2. File des signalements -->
<section class="sq-panel" aria-label="File des signalements">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">File des signalements</h2>
    <div class="sq-actions-row">
      <span class="sq-panel-sub sq-tabular"><?= Security::e((string) count($reports)) ?> signalement(s) affiché(s)</span>
      <a class="sq-btn sq-btn-sm" href="/index.php?export=reports&amp;report_status=<?= Security::e($reportStatusFilter) ?>&amp;report_reason=<?= Security::e($reportReasonFilter) ?>">Exporter CSV</a>
    </div>
  </div>

  <form method="get" action="/index.php" class="sq-filter-bar">
    <input type="hidden" name="tab" value="moderation">
    <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
    <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">

    <label for="f-report-status" class="sq-note">Statut</label>
    <select id="f-report-status" name="report_status" class="sq-select">
      <option value="" <?= $reportStatusFilter === '' ? 'selected' : '' ?>>Tous les statuts</option>
      <?php foreach (Labels::REPORT_STATUSES as $stKey => $stLabel): ?>
        <option value="<?= Security::e($stKey) ?>" <?= $reportStatusFilter === $stKey ? 'selected' : '' ?>>
          <?= Security::e($stLabel) ?>
        </option>
      <?php endforeach; ?>
    </select>

    <label for="f-report-reason" class="sq-note">Motif</label>
    <select id="f-report-reason" name="report_reason" class="sq-select">
      <option value="" <?= $reportReasonFilter === '' ? 'selected' : '' ?>>Tous les motifs</option>
      <?php foreach (Labels::REPORT_REASONS as $rKey => $rLabel): ?>
        <option value="<?= Security::e($rKey) ?>" <?= $reportReasonFilter === $rKey ? 'selected' : '' ?>>
          <?= Security::e($rLabel) ?>
        </option>
      <?php endforeach; ?>
    </select>

    <button type="submit" class="sq-btn">Filtrer</button>
  </form>

  <?php if ($reports === []): ?>
    <p class="sq-empty">Aucun signalement ne correspond aux filtres sélectionnés.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Statut</th>
            <th>Motif &amp; précisions</th>
            <th>Compte signalé</th>
            <th>Signalé par</th>
            <th>Traitement (journalisé)</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($reports as $rep): ?>
            <?php
              $repId = (string) ($rep['id'] ?? '');
              $st = (string) ($rep['status'] ?? 'open');
              $pillClass = $st === 'open' ? 'sq-pill-danger' : ($st === 'reviewed' ? 'sq-pill-ok' : '');
              $reported = is_array($rep['reported'] ?? null) ? $rep['reported'] : [];
              $reporter = is_array($rep['reporter'] ?? null) ? $rep['reporter'] : [];
            ?>
            <tr>
              <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($rep['createdAt'] ?? ''))) ?></td>
              <td><span class="sq-pill <?= Security::e($pillClass) ?>"><?= Security::e(Labels::reportStatus($st)) ?></span></td>
              <td>
                <strong><?= Security::e(Labels::reportReason((string) ($rep['reason'] ?? ''))) ?></strong>
                <?php if (isset($rep['message']) && is_string($rep['message']) && trim($rep['message']) !== ''): ?>
                  <div class="sq-note"><?= Security::e($rep['message']) ?></div>
                <?php endif; ?>
              </td>
              <td>
                <strong><?= Security::e((string) ($reported['username'] ?? '')) ?></strong>
                <div class="sq-note sq-tabular">
                  Niv. <?= Security::e((string) ($reported['level'] ?? 1)) ?> ·
                  <?= Security::e((string) ($reported['openReportsCount'] ?? 0)) ?> ouvert(s) ·
                  <?= Security::e((string) ($reported['blocksReceivedCount'] ?? 0)) ?> blocage(s)
                </div>
              </td>
              <td><?= Security::e((string) ($reporter['username'] ?? '')) ?></td>
              <td>
                <form method="post" action="/index.php?tab=moderation" class="sq-inline-form">
                  <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                  <input type="hidden" name="action" value="update_report">
                  <input type="hidden" name="report_id" value="<?= Security::e($repId) ?>">
                  <input type="hidden" name="report_status_filter" value="<?= Security::e($reportStatusFilter) ?>">
                  <input type="hidden" name="report_reason_filter" value="<?= Security::e($reportReasonFilter) ?>">
                  <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
                  <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">
                  <input
                    type="text"
                    name="note"
                    class="sq-input"
                    maxlength="500"
                    placeholder="Note d'audit (optionnelle)"
                    aria-label="Note d'audit pour le signalement"
                  >
                  <button type="submit" name="new_status" value="reviewed" class="sq-btn sq-btn-sm sq-btn-primary">
                    Examiné
                  </button>
                  <button type="submit" name="new_status" value="dismissed" class="sq-btn sq-btn-sm">
                    Classer
                  </button>
                  <?php if ($st !== 'open'): ?>
                    <button type="submit" name="new_status" value="open" class="sq-btn sq-btn-sm">
                      Rouvrir
                    </button>
                  <?php endif; ?>
                </form>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>

<!-- 3. Annuaire des comptes -->
<section id="annuaire" class="sq-panel" aria-label="Annuaire des comptes">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Annuaire des comptes</h2>
    <div class="sq-actions-row">
      <span class="sq-panel-sub">Toute sanction est journalisée et coupe immédiatement l'accès API pour les comptes suspendus ou bannis.</span>
      <a class="sq-btn sq-btn-sm" href="/index.php?export=accounts&amp;q=<?= Security::e($accountQuery) ?>&amp;account_status=<?= Security::e($accountStatusFilter) ?>">Exporter CSV</a>
    </div>
  </div>

  <form method="get" action="/index.php" class="sq-filter-bar">
    <input type="hidden" name="tab" value="moderation">
    <input type="hidden" name="report_status" value="<?= Security::e($reportStatusFilter) ?>">
    <input type="hidden" name="report_reason" value="<?= Security::e($reportReasonFilter) ?>">

    <input
      type="search"
      name="q"
      class="sq-input"
      maxlength="80"
      value="<?= Security::e($accountQuery) ?>"
      placeholder="Rechercher un pseudo ou e-mail…"
      aria-label="Rechercher un compte par pseudo ou e-mail"
    >

    <select name="account_status" class="sq-select" aria-label="Statut du compte">
      <option value="" <?= $accountStatusFilter === '' ? 'selected' : '' ?>>Tous les statuts</option>
      <?php foreach (Labels::ACCOUNT_STATUSES as $stKey => $stLabel): ?>
        <option value="<?= Security::e($stKey) ?>" <?= $accountStatusFilter === $stKey ? 'selected' : '' ?>>
          <?= Security::e($stLabel) ?>
        </option>
      <?php endforeach; ?>
    </select>

    <button type="submit" class="sq-btn">Rechercher</button>
  </form>

  <?php if ($accounts === []): ?>
    <p class="sq-empty">Aucun compte trouvé.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Joueur</th>
            <th>Rôle &amp; Statut</th>
            <th>Progression</th>
            <th>Sorties</th>
            <th>Modération</th>
            <th>Inscription</th>
            <th>Actions de modération</th>
          </tr>
        </thead>
        <tbody>
          <?php foreach ($accounts as $acc): ?>
            <?php
              $accId = (string) ($acc['id'] ?? '');
              $accStatus = (string) ($acc['accountStatus'] ?? 'active');
              $isAdminAcc = ($acc['role'] ?? 'player') === 'admin';
              $statusPill = $accStatus === 'active' ? 'sq-pill-ok' : ($accStatus === 'suspended' ? 'sq-pill-warn' : 'sq-pill-danger');
            ?>
            <tr>
              <td>
                <strong><?= Security::e((string) ($acc['username'] ?? '')) ?></strong>
                <div class="sq-note"><?= Security::e((string) ($acc['email'] ?? '')) ?></div>
              </td>
              <td>
                <span class="sq-pill <?= Security::e($statusPill) ?>"><?= Security::e(Labels::accountStatus($accStatus)) ?></span>
                <?php if ($isAdminAcc): ?>
                  <span class="sq-pill sq-pill-warn">Admin</span>
                <?php endif; ?>
                <div class="sq-note">
                  <?= ($acc['accountVisibility'] ?? 'public') === 'private' ? 'Privé' : 'Public' ?>
                  <?php if (!empty($acc['practicedSport'])): ?>
                    · <?= Security::e(Labels::sport((string) $acc['practicedSport'])) ?>
                  <?php endif; ?>
                </div>
                <?php if ($accStatus === 'suspended' && !empty($acc['suspendedUntil'])): ?>
                  <div class="sq-note sq-tabular">Fin : <?= Security::e(Labels::formatDate((string) $acc['suspendedUntil'])) ?></div>
                <?php endif; ?>
              </td>
              <td class="sq-tabular">
                <strong>Niv. <?= Security::e((string) ($acc['level'] ?? 1)) ?></strong>
                <div class="sq-note sq-gold-text"><?= Security::e(Labels::formatNumber((int) ($acc['experience'] ?? 0))) ?> points</div>
              </td>
              <td class="sq-tabular"><?= Security::e(Labels::formatNumber((int) ($acc['activitiesCount'] ?? 0))) ?></td>
              <td class="sq-tabular">
                <div>
                  <?= Security::e((string) ($acc['openReportsCount'] ?? 0)) ?> sig. ·
                  <?= Security::e((string) ($acc['blocksReceivedCount'] ?? 0)) ?> bloc. ·
                  <strong><?= Security::e((string) ($acc['warningsCount'] ?? 0)) ?></strong> avert.
                </div>
                <?php if (!empty($acc['moderationNote'])): ?>
                  <div class="sq-note">Note : <?= Security::e((string) $acc['moderationNote']) ?></div>
                <?php endif; ?>
              </td>
              <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($acc['createdAt'] ?? ''))) ?></td>
              <td>
                <?php if ($isAdminAcc && $accStatus === 'active'): ?>
                  <span class="sq-note">Compte admin protégé</span>
                <?php else: ?>
                  <?php if ($accStatus !== 'active'): ?>
                    <form method="post" action="/index.php?tab=moderation" class="sq-inline-form">
                      <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                      <input type="hidden" name="action" value="moderate_account">
                      <input type="hidden" name="account_id" value="<?= Security::e($accId) ?>">
                      <input type="hidden" name="mod_action" value="reactivate">
                      <input type="hidden" name="report_status_filter" value="<?= Security::e($reportStatusFilter) ?>">
                      <input type="hidden" name="report_reason_filter" value="<?= Security::e($reportReasonFilter) ?>">
                      <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
                      <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">
                      <button type="submit" class="sq-btn sq-btn-sm sq-btn-primary">Réactiver</button>
                    </form>
                  <?php endif; ?>

                  <?php if (!$isAdminAcc): ?>
                    <details class="sq-details">
                      <summary class="sq-details-summary">Sanctionner</summary>
                      <div class="sq-edit-raid-form">
                        <form method="post" action="/index.php?tab=moderation" class="sq-mod-subform">
                          <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                          <input type="hidden" name="action" value="moderate_account">
                          <input type="hidden" name="account_id" value="<?= Security::e($accId) ?>">
                          <input type="hidden" name="mod_action" value="warn">
                          <input type="hidden" name="report_status_filter" value="<?= Security::e($reportStatusFilter) ?>">
                          <input type="hidden" name="report_reason_filter" value="<?= Security::e($reportReasonFilter) ?>">
                          <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
                          <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">
                          <input type="text" name="reason" class="sq-input" required minlength="3" maxlength="1000" placeholder="Motif d'avertissement…">
                          <button type="submit" class="sq-btn sq-btn-sm sq-btn-warn">Avertir</button>
                        </form>

                        <form method="post" action="/index.php?tab=moderation" class="sq-mod-subform">
                          <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                          <input type="hidden" name="action" value="moderate_account">
                          <input type="hidden" name="account_id" value="<?= Security::e($accId) ?>">
                          <input type="hidden" name="mod_action" value="suspend">
                          <input type="hidden" name="report_status_filter" value="<?= Security::e($reportStatusFilter) ?>">
                          <input type="hidden" name="report_reason_filter" value="<?= Security::e($reportReasonFilter) ?>">
                          <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
                          <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">
                          <select name="duration_hours" class="sq-select" aria-label="Durée de suspension">
                            <option value="24">24 heures</option>
                            <option value="72">3 jours</option>
                            <option value="168" selected>7 jours</option>
                            <option value="336">14 jours</option>
                            <option value="720">30 jours</option>
                          </select>
                          <input type="text" name="reason" class="sq-input" required minlength="3" maxlength="1000" placeholder="Motif de suspension…">
                          <button type="submit" class="sq-btn sq-btn-sm sq-btn-warn">Suspendre</button>
                        </form>

                        <form method="post" action="/index.php?tab=moderation" class="sq-mod-subform">
                          <input type="hidden" name="csrf_token" value="<?= Security::e(Security::csrfToken()) ?>">
                          <input type="hidden" name="action" value="moderate_account">
                          <input type="hidden" name="account_id" value="<?= Security::e($accId) ?>">
                          <input type="hidden" name="mod_action" value="ban">
                          <input type="hidden" name="report_status_filter" value="<?= Security::e($reportStatusFilter) ?>">
                          <input type="hidden" name="report_reason_filter" value="<?= Security::e($reportReasonFilter) ?>">
                          <input type="hidden" name="q" value="<?= Security::e($accountQuery) ?>">
                          <input type="hidden" name="account_status" value="<?= Security::e($accountStatusFilter) ?>">
                          <input type="text" name="reason" class="sq-input" required minlength="3" maxlength="1000" placeholder="Motif de bannissement définitif…">
                          <button type="submit" class="sq-btn sq-btn-sm sq-btn-danger">Bannir</button>
                        </form>
                      </div>
                    </details>
                  <?php endif; ?>
                <?php endif; ?>
              </td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
  <?php endif; ?>
</section>

<!-- 4. Journal d'audit administrateur -->
<section class="sq-panel" aria-label="Journal d'audit administrateur">
  <div class="sq-panel-head">
    <h2 class="sq-panel-title">Journal d'audit administrateur</h2>
    <span class="sq-panel-sub">Historique immuable des actions de modération et de configuration</span>
  </div>
  <?php if ($auditLogs === []): ?>
    <p class="sq-empty">Aucune action enregistrée dans le journal d'audit.</p>
  <?php else: ?>
    <div class="sq-table-wrap">
      <table class="sq-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Administrateur</th>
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
  <?php endif; ?>
</section>
