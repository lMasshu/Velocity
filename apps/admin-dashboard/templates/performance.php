<?php

declare(strict_types=1);

use StrideAdmin\Labels;
use StrideAdmin\Security;
use StrideAdmin\SvgCharts;

/**
 * @var string $range
 * @var array<string, mixed>|null $overview
 * @var array<string, mixed>|null $rpg
 * @var array<string, mixed>|null $health
 * @var string[] $errors
 */
?>
<div class="sq-page-head">
  <div>
    <h1 class="sq-page-title">Performances &amp; Santé de l'application</h1>
    <p class="sq-page-sub">
      Vue consolidée via l'API interne
      <?php if ($health !== null && isset($health['checkedAt'])): ?>
        · relevé du <?= Security::e(Labels::formatDate((string) $health['checkedAt'])) ?>
      <?php endif; ?>
    </p>
  </div>

  <div class="sq-actions-row">
    <div class="sq-range-switch" role="group" aria-label="Période d'analyse">
      <?php foreach (['7d' => '7 jours', '30d' => '30 jours', '90d' => '90 jours'] as $key => $label): ?>
        <a
          class="sq-range-link <?= $range === $key ? 'is-active' : '' ?>"
          href="/index.php?tab=performance&amp;range=<?= Security::e($key) ?>"
        >
          <?= Security::e($label) ?>
        </a>
      <?php endforeach; ?>
    </div>
    <a class="sq-btn sq-btn-sm" href="/index.php?export=daily&amp;range=<?= Security::e($range) ?>">Exporter CSV</a>
  </div>
</div>

<?php foreach ($errors as $err): ?>
  <div class="sq-alert sq-alert-error" role="alert"><?= Security::e($err) ?></div>
<?php endforeach; ?>

<?php if ($overview !== null): ?>
  <?php
    $kpis = $overview['kpis'] ?? [];
    $auth = $overview['authBreakdown'] ?? [];
    $social = $overview['social'] ?? [];
    $teamsAndDuels = is_array($overview['teamsAndDuels'] ?? null) ? $overview['teamsAndDuels'] : [];
    $routeLibrary = is_array($overview['routeLibrary'] ?? null) ? $overview['routeLibrary'] : [];
    $daily = is_array($overview['dailySeries'] ?? null) ? $overview['dailySeries'] : [];
    $sports = is_array($overview['sportsBreakdown'] ?? null) ? $overview['sportsBreakdown'] : [];
    $sources = is_array($overview['sourcesBreakdown'] ?? null) ? $overview['sourcesBreakdown'] : [];
    $simulatedInRange = (int) ($kpis['simulatedActivitiesInRange'] ?? 0);

    $activitySeries = array_map(
        static fn(array $row): array => ['day' => (string) $row['day'], 'value' => (int) ($row['activities'] ?? 0)],
        $daily
    );
    $signupSeries = array_map(
        static fn(array $row): array => ['day' => (string) $row['day'], 'value' => (int) ($row['newPlayers'] ?? 0)],
        $daily
    );
  ?>

  <section class="sq-kpi-strip" aria-label="Indicateurs clés">
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Joueurs inscrits</span>
      <span class="sq-metric-value sq-kpi-number"><?= Security::e(Labels::formatNumber((int) ($kpis['totalPlayers'] ?? 0))) ?></span>
      <span class="sq-kpi-meta sq-accent-text sq-tabular">+<?= Security::e(Labels::formatNumber((int) ($kpis['newPlayersInRange'] ?? 0))) ?> sur <?= Security::e($range) ?></span>
    </div>
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Actifs (DAU / WAU / MAU)</span>
      <span class="sq-metric-value sq-kpi-number">
        <?= Security::e(Labels::formatNumber((int) ($kpis['dau'] ?? 0))) ?> /
        <?= Security::e(Labels::formatNumber((int) ($kpis['wau'] ?? 0))) ?> /
        <?= Security::e(Labels::formatNumber((int) ($kpis['mau'] ?? 0))) ?>
      </span>
      <span class="sq-kpi-meta">Joueurs ayant couru (1j / 7j / 30j)</span>
    </div>
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Sorties (<?= Security::e($range) ?>)</span>
      <span class="sq-metric-value sq-kpi-number"><?= Security::e(Labels::formatNumber((int) ($kpis['activitiesInRange'] ?? 0))) ?></span>
      <span class="sq-kpi-meta sq-tabular">
        <?= Security::e(Labels::formatNumber((float) ($kpis['durationHoursInRange'] ?? 0), 1)) ?> h cumulées
        <?php if ($simulatedInRange > 0): ?>
          · dont <?= Security::e(Labels::formatNumber($simulatedInRange)) ?> simulée<?= $simulatedInRange > 1 ? 's' : '' ?>
        <?php endif; ?>
      </span>
    </div>
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Distance &amp; D+</span>
      <span class="sq-metric-value sq-kpi-number"><?= Security::e(Labels::formatNumber((float) ($kpis['distanceKmInRange'] ?? 0), 1)) ?> km</span>
      <span class="sq-kpi-meta sq-tabular"><?= Security::e(Labels::formatNumber((int) ($kpis['elevationMetersInRange'] ?? 0))) ?> m D+</span>
    </div>
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Points de progression distribués</span>
      <span class="sq-metric-value sq-kpi-number sq-gold-text"><?= Security::e(Labels::formatNumber((int) ($kpis['xpEarnedInRange'] ?? 0))) ?></span>
      <span class="sq-kpi-meta">Sorties sur <?= Security::e($range) ?></span>
    </div>
    <div class="sq-kpi-cell">
      <span class="sq-kpi-label">Signalements ouverts</span>
      <span class="sq-metric-value sq-kpi-number <?= ((int) ($kpis['openReports'] ?? 0)) > 0 ? 'sq-danger-text' : '' ?>">
        <?= Security::e(Labels::formatNumber((int) ($kpis['openReports'] ?? 0))) ?>
      </span>
      <span class="sq-kpi-meta"><a class="sq-accent-text" href="/index.php?tab=moderation">Ouvrir la modération →</a></span>
    </div>
  </section>

  <section class="sq-grid-2" aria-label="Évolution quotidienne">
    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Sorties quotidiennes</h2>
        <span class="sq-panel-sub">Fenêtre <?= Security::e($range) ?> (UTC)</span>
      </div>
      <?= SvgCharts::dailyBars($activitySeries, 'Sorties quotidiennes', 'sorties', 'sq-chart-bar-accent') ?>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Nouvelles inscriptions</h2>
        <span class="sq-panel-sub">Fenêtre <?= Security::e($range) ?> (UTC)</span>
      </div>
      <?= SvgCharts::dailyBars($signupSeries, 'Inscriptions quotidiennes', 'joueurs', 'sq-chart-bar-gold') ?>
    </article>
  </section>

  <section class="sq-grid-3" aria-label="Sports, sources et comptes">
    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Répartition par sport</h2>
        <span class="sq-panel-sub"><?= Security::e($range) ?></span>
      </div>
      <?php
        $sportItems = array_map(
            static fn(array $s): array => [
                'label' => Labels::sport((string) ($s['sport'] ?? '')),
                'value' => (int) ($s['activities'] ?? 0),
                'sublabel' => Labels::formatNumber((float) ($s['distanceKm'] ?? 0), 1) . ' km',
            ],
            $sports
        );
      ?>
      <?= SvgCharts::horizontalBars($sportItems, 'sq-progress-green') ?>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Sources d'enregistrement</h2>
        <span class="sq-panel-sub">App vs montres</span>
      </div>
      <?php
        $sourceItems = array_map(
            static fn(array $s): array => [
                'label' => Labels::source((string) ($s['source'] ?? 'app')),
                'value' => (int) ($s['activities'] ?? 0),
                'sublabel' => 'sorties',
            ],
            $sources
        );
      ?>
      <?= SvgCharts::horizontalBars($sourceItems, 'sq-progress-gold') ?>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Authentification &amp; Profils</h2>
        <span class="sq-panel-sub">Total comptes</span>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Mot de passe seul</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($auth['passwordOnly'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Google seul</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($auth['googleOnly'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Liés (Mdp + Google)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($auth['both'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Clés d'accès (passkeys)</dt>
          <dd class="sq-metric-value sq-accent-text"><?= Security::e(Labels::formatNumber((int) ($auth['passkeyAccounts'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Comptes privés</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($auth['privateAccounts'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Coach IA activé</dt>
          <dd class="sq-metric-value sq-accent-text"><?= Security::e(Labels::formatNumber((int) ($auth['coachEnabled'] ?? 0))) ?></dd>
        </div>
      </dl>
    </article>
  </section>

  <section class="sq-grid-2" aria-label="Engagement communautaire, équipes et parcours">
    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Communauté, Équipes &amp; Duels</h2>
        <span class="sq-panel-sub">Activité sur <?= Security::e($range) ?></span>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Équipes actives</dt>
          <dd class="sq-metric-value">
            <?= Security::e(Labels::formatNumber((int) ($teamsAndDuels['activeTeams'] ?? 0))) ?>
            <span class="sq-panel-sub">(<?= Security::e(Labels::formatNumber((int) ($teamsAndDuels['teamMembers'] ?? 0))) ?> membres)</span>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Duels en cours / terminés (<?= Security::e($range) ?>)</dt>
          <dd class="sq-metric-value sq-accent-text">
            <?= Security::e(Labels::formatNumber((int) ($teamsAndDuels['activeDuels'] ?? 0))) ?>
            / <?= Security::e(Labels::formatNumber((int) ($teamsAndDuels['closedDuelsInRange'] ?? 0))) ?>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Messages privés / groupes</dt>
          <dd class="sq-metric-value">
            <?= Security::e(Labels::formatNumber((int) ($social['messagesInRange'] ?? 0))) ?>
            / <?= Security::e(Labels::formatNumber((int) ($social['groupMessagesInRange'] ?? 0))) ?>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Nouveaux suivis</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($social['followsInRange'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Bilans hebdo Coach IA</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($social['coachReportsInRange'] ?? 0))) ?></dd>
        </div>
      </dl>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Bibliothèque de parcours</h2>
        <a class="sq-accent-text sq-panel-sub" href="/index.php?tab=routes">Modérer les parcours partagés →</a>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Passages rattachés (<?= Security::e($range) ?>)</dt>
          <dd class="sq-metric-value sq-gold-text"><?= Security::e(Labels::formatNumber((int) ($routeLibrary['completionsInRange'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Parcours communautaires (3+ joueurs)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($routeLibrary['communityRoutes'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Parcours publiés par les joueurs</dt>
          <dd class="sq-metric-value sq-accent-text"><?= Security::e(Labels::formatNumber((int) ($routeLibrary['publishedRoutes'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Parcours importés (OSM)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($routeLibrary['importedRoutes'] ?? 0))) ?></dd>
        </div>
      </dl>
    </article>
  </section>
<?php endif; ?>

<?php if ($rpg !== null): ?>
  <?php
    $levels = is_array($rpg['levelDistribution'] ?? null) ? $rpg['levelDistribution'] : [];
    $quests = is_array($rpg['dailyQuests'] ?? null) ? $rpg['dailyQuests'] : [];
    $raids = is_array($rpg['raids'] ?? null) ? $rpg['raids'] : [];
    $achievements = is_array($rpg['topAchievements'] ?? null) ? $rpg['topAchievements'] : [];
    $attempts7d = (int) ($quests['attempts7d'] ?? 0);
    $completed7d = (int) ($quests['completed7d'] ?? 0);
    $questRate = $attempts7d > 0 ? round(($completed7d / $attempts7d) * 100, 1) : 0.0;
  ?>
  <section class="sq-grid-2" aria-label="Progression, défis du jour et trophées">
    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Distribution des niveaux</h2>
        <span class="sq-panel-sub">Progression globale</span>
      </div>
      <?php
        $levelItems = array_map(
            static fn(array $row): array => [
                'label' => (string) ($row['bucket'] ?? ''),
                'value' => (int) ($row['players'] ?? 0),
                'sublabel' => 'joueurs',
            ],
            $levels
        );
      ?>
      <?= SvgCharts::horizontalBars($levelItems, 'sq-progress-gold') ?>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Défis du jour &amp; Top trophées</h2>
        <span class="sq-panel-sub">Défis du jour sur 7 jours</span>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Tentatives (7j)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber($attempts7d)) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Joueurs uniques (7j)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($quests['uniquePlayers7d'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Réussites (7j)</dt>
          <dd class="sq-metric-value sq-accent-text"><?= Security::e(Labels::formatNumber($completed7d)) ?> (<?= Security::e(Labels::formatNumber($questRate, 1)) ?>%)</dd>
        </div>
      </dl>

      <?php if ($achievements === []): ?>
        <p class="sq-empty">Aucun trophée réclamé pour le moment.</p>
      <?php else: ?>
        <div class="sq-table-wrap">
          <table class="sq-table">
            <thead>
              <tr>
                <th>Trophée</th>
                <th>Réclamations</th>
                <th>Points distribués</th>
              </tr>
            </thead>
            <tbody>
              <?php foreach ($achievements as $ach): ?>
                <tr>
                  <td class="sq-mono"><?= Security::e((string) ($ach['achievementId'] ?? '')) ?></td>
                  <td class="sq-tabular"><?= Security::e(Labels::formatNumber((int) ($ach['claims'] ?? 0))) ?></td>
                  <td class="sq-tabular sq-gold-text"><?= Security::e(Labels::formatNumber((int) ($ach['totalXp'] ?? 0))) ?> points</td>
                </tr>
              <?php endforeach; ?>
            </tbody>
          </table>
        </div>
      <?php endif; ?>
    </article>
  </section>

  <section class="sq-panel" aria-label="Défis collectifs">
    <div class="sq-panel-head">
      <h2 class="sq-panel-title">Défis collectifs en cours &amp; récents</h2>
      <a class="sq-accent-text sq-panel-sub" href="/index.php?tab=raids">Configurer les défis collectifs →</a>
    </div>
    <?php if ($raids === []): ?>
      <p class="sq-empty">Aucun défi collectif enregistré.</p>
    <?php else: ?>
      <div class="sq-table-wrap">
        <table class="sq-table">
          <thead>
            <tr>
              <th>Défi</th>
              <th>Statut</th>
              <th>Points restants</th>
              <th>Participants</th>
              <th>Points appliqués</th>
              <th>Expiration</th>
            </tr>
          </thead>
          <tbody>
            <?php foreach ($raids as $raid): ?>
              <?php
                $curHp = (int) ($raid['currentHealth'] ?? 0);
                $maxHp = max(1, (int) ($raid['maxHealth'] ?? 1));
                $hpPct = (int) round(($curHp / $maxHp) * 100);
                $status = (string) ($raid['status'] ?? '');
                $pillClass = $status === 'active' ? 'sq-pill-danger' : ($status === 'completed' ? 'sq-pill-ok' : '');
              ?>
              <tr>
                <td><strong><?= Security::e((string) ($raid['name'] ?? '')) ?></strong></td>
                <td><span class="sq-pill <?= Security::e($pillClass) ?>"><?= Security::e(Labels::raidStatus($status)) ?></span></td>
                <td>
                  <div class="sq-tabular"><?= Security::e(Labels::formatNumber($curHp)) ?> / <?= Security::e(Labels::formatNumber($maxHp)) ?> points restants</div>
                  <div class="sq-progress">
                    <svg class="sq-bar-svg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                      <rect class="sq-progress-raid" x="0" y="0" width="<?= max(0, min(100, $hpPct)) ?>" height="8" rx="4" />
                    </svg>
                  </div>
                </td>
                <td class="sq-tabular"><?= Security::e(Labels::formatNumber((int) ($raid['participants'] ?? 0))) ?></td>
                <td class="sq-tabular"><?= Security::e(Labels::formatNumber((int) ($raid['totalDamage'] ?? 0))) ?></td>
                <td class="sq-tabular"><?= Security::e(Labels::formatDate(isset($raid['expiresAt']) ? (string) $raid['expiresAt'] : null)) ?></td>
              </tr>
            <?php endforeach; ?>
          </tbody>
        </table>
      </div>
    <?php endif; ?>
  </section>
<?php endif; ?>

<?php if ($health !== null): ?>
  <?php
    $db = is_array($health['database'] ?? null) ? $health['database'] : [];
    $raidJobs = is_array($health['raidJobs'] ?? null) ? $health['raidJobs'] : [];
    $strava = is_array($health['strava'] ?? null) ? $health['strava'] : [];
    $rej = is_array($health['activityRejections'] ?? null) ? $health['activityRejections'] : [];
    $push = is_array($health['androidPush'] ?? null) ? $health['androidPush'] : [];
    $stravaStates = is_array($strava['exportsByState'] ?? null) ? $strava['exportsByState'] : [];
    $raidErrors = is_array($raidJobs['lastErrors'] ?? null) ? $raidJobs['lastErrors'] : [];
    $recentRej = is_array($rej['recent'] ?? null) ? $rej['recent'] : [];
    $retriedPush = (int) ($push['retriedDeliveries'] ?? 0);
  ?>
  <section class="sq-grid-2" aria-label="Santé technique">
    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Santé PostgreSQL, Files (RabbitMQ / FCM) &amp; Strava</h2>
        <span class="sq-pill <?= !empty($db['ok']) ? 'sq-pill-ok' : 'sq-pill-danger' ?>">
          <?= !empty($db['ok']) ? 'PostgreSQL OK' : 'PostgreSQL KO' ?>
        </span>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Latence PostgreSQL</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((float) ($db['latencyMs'] ?? 0), 1)) ?> ms</dd>
        </div>
        <div class="sq-kv-item">
          <dt>raid_jobs en attente / échec</dt>
          <dd class="sq-metric-value <?= ((int) ($raidJobs['failed'] ?? 0)) > 0 ? 'sq-danger-text' : '' ?>">
            <?= Security::e(Labels::formatNumber((int) ($raidJobs['pending'] ?? 0))) ?>
            / <?= Security::e(Labels::formatNumber((int) ($raidJobs['failed'] ?? 0))) ?>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Push Android (appareils actifs)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($push['activeInstallations'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>File push en attente / reprise</dt>
          <dd class="sq-metric-value <?= $retriedPush > 0 ? 'sq-danger-text' : '' ?>">
            <?= Security::e(Labels::formatNumber((int) ($push['pendingDeliveries'] ?? 0))) ?>
            / <?= Security::e(Labels::formatNumber($retriedPush)) ?>
          </dd>
        </div>
        <div class="sq-kv-item">
          <dt>Comptes Strava liés</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($strava['connectedPlayers'] ?? 0))) ?></dd>
        </div>
      </dl>

      <?php if ($stravaStates !== []): ?>
        <div>
          <p class="sq-note">États <code>strava_exports</code> :</p>
          <div class="sq-actions-row">
            <?php foreach ($stravaStates as $st => $cnt): ?>
              <span class="sq-pill <?= $st === 'failed' ? 'sq-pill-danger' : ($st === 'published' ? 'sq-pill-ok' : '') ?>">
                <?= Security::e(Labels::stravaState((string) $st)) ?> : <?= Security::e(Labels::formatNumber((int) $cnt)) ?>
              </span>
            <?php endforeach; ?>
          </div>
        </div>
      <?php endif; ?>

      <?php if ($raidErrors !== []): ?>
        <div class="sq-table-wrap">
          <table class="sq-table">
            <thead>
              <tr>
                <th>Lot</th>
                <th>Essais</th>
                <th>Dernière erreur</th>
                <th>Reçu le</th>
              </tr>
            </thead>
            <tbody>
              <?php foreach ($raidErrors as $errRow): ?>
                <tr>
                  <td class="sq-mono"><?= Security::e(substr((string) ($errRow['id'] ?? ''), 0, 8)) ?></td>
                  <td class="sq-tabular"><?= Security::e((string) ($errRow['failedAttempts'] ?? 0)) ?></td>
                  <td><?= Security::e((string) ($errRow['lastError'] ?? '')) ?></td>
                  <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($errRow['receivedAt'] ?? ''))) ?></td>
                </tr>
              <?php endforeach; ?>
            </tbody>
          </table>
        </div>
      <?php endif; ?>
    </article>

    <article class="sq-panel">
      <div class="sq-panel-head">
        <h2 class="sq-panel-title">Rejets AntiCheatService</h2>
        <span class="sq-panel-sub">Suivi triche &amp; faux positifs GPS</span>
      </div>
      <dl class="sq-kv-list">
        <div class="sq-kv-item">
          <dt>Rejets (24h)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($rej['last24h'] ?? 0))) ?></dd>
        </div>
        <div class="sq-kv-item">
          <dt>Rejets (7 jours)</dt>
          <dd class="sq-metric-value"><?= Security::e(Labels::formatNumber((int) ($rej['last7d'] ?? 0))) ?></dd>
        </div>
      </dl>

      <?php if ($recentRej === []): ?>
        <p class="sq-empty">Aucun rejet AntiCheat récent.</p>
      <?php else: ?>
        <div class="sq-table-wrap">
          <table class="sq-table">
            <thead>
              <tr>
                <th>Joueur</th>
                <th>Sport</th>
                <th>Vitesse</th>
                <th>Motif</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              <?php foreach ($recentRej as $item): ?>
                <tr>
                  <td><strong><?= Security::e((string) ($item['username'] ?? '')) ?></strong></td>
                  <td><?= Security::e(Labels::sport((string) ($item['activityType'] ?? ''))) ?></td>
                  <td class="sq-tabular">
                    <?= isset($item['speedKmh']) && $item['speedKmh'] !== null
                        ? Security::e(Labels::formatNumber((float) $item['speedKmh'], 1)) . ' km/h'
                        : '—' ?>
                  </td>
                  <td><?= Security::e((string) ($item['reason'] ?? '')) ?></td>
                  <td class="sq-tabular"><?= Security::e(Labels::formatDate((string) ($item['createdAt'] ?? ''))) ?></td>
                </tr>
              <?php endforeach; ?>
            </tbody>
          </table>
        </div>
      <?php endif; ?>
    </article>
  </section>
<?php endif; ?>
