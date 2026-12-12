<?php

declare(strict_types=1);

namespace StrideAdmin;

/**
 * Libellés français alignés avec mobile-ionic/src/services/reportReasons.ts et core/entities/activity.ts.
 */
final class Labels
{
    /** @var array<string, string> */
    public const REPORT_REASONS = [
        'harassment' => 'Harcèlement',
        'hate' => 'Propos haineux ou insultes',
        'inappropriate' => 'Photo ou pseudo inapproprié',
        'impersonation' => "Usurpation d'identité",
        'spam' => 'Spam ou arnaque',
        'cheating' => 'Triche (sorties falsifiées)',
        'other' => 'Autre',
    ];

    /** @var array<string, string> */
    public const REPORT_STATUSES = [
        'open' => 'Ouvert',
        'reviewed' => 'Examiné',
        'dismissed' => 'Classé sans suite',
    ];

    /** @var array<string, string> */
    public const ACCOUNT_STATUSES = [
        'active' => 'Actif',
        'suspended' => 'Suspendu',
        'banned' => 'Banni',
    ];

    /** @var array<string, string> */
    public const SPORTS = [
        'run' => 'Course à pied',
        'trail' => 'Trail',
        'ultra-trail' => 'Ultra-trail',
        'walk' => 'Marche',
        'nordic-walking' => 'Marche nordique',
        'hike' => 'Randonnée',
        'bike' => 'Vélo',
        'mtb' => 'VTT',
        'swim' => 'Natation',
        'cross-country-ski' => 'Ski de fond',
        'triathlon' => 'Triathlon',
        'duathlon' => 'Duathlon',
        'biathlon' => 'Biathlon',
        'orienteering' => "Course d'orientation",
    ];

    /** @var array<string, string> */
    public const SOURCES = [
        'app' => 'Application mobile',
        'health-connect' => 'Health Connect (Android)',
        'apple-health' => 'Apple Santé (iOS)',
    ];

    /** @var array<string, string> */
    public const RAID_STATUSES = [
        'active' => 'Actif',
        'completed' => 'Objectif atteint',
        'expired' => 'Expiré',
    ];

    /** @var array<string, string> */
    public const STRAVA_STATES = [
        'queued' => 'En file',
        'sending' => 'Envoi',
        'processing' => 'Traitement',
        'published' => 'Publié',
        'failed' => 'Échoué',
        'unknown' => 'Inconnu',
    ];

    /** @var array<string, string> */
    public const AUDIT_ACTIONS = [
        'report.status_updated' => 'Signalement mis à jour',
        'raid.created' => 'Défi collectif créé',
        'raid.updated' => 'Défi collectif modifié',
        'raid.image_updated' => 'Image du défi mise à jour',
        'raid.image_removed' => 'Image du défi supprimée',
        'route.removed' => 'Parcours retiré de la bibliothèque',
        'account.warned' => 'Compte averti',
        'account.suspended' => 'Compte suspendu',
        'account.banned' => 'Compte banni',
        'account.reactivated' => 'Compte réactivé',
    ];

    public static function reportReason(string $reason): string
    {
        return self::REPORT_REASONS[$reason] ?? $reason;
    }

    public static function reportStatus(string $status): string
    {
        return self::REPORT_STATUSES[$status] ?? $status;
    }

    public static function accountStatus(string $status): string
    {
        return self::ACCOUNT_STATUSES[$status] ?? $status;
    }

    public static function sport(?string $sport): string
    {
        if ($sport === null || $sport === '') {
            return '—';
        }
        return self::SPORTS[$sport] ?? $sport;
    }

    public static function source(?string $source): string
    {
        if ($source === null || $source === '') {
            return self::SOURCES['app'];
        }
        return self::SOURCES[$source] ?? $source;
    }

    public static function raidStatus(string $status): string
    {
        return self::RAID_STATUSES[$status] ?? $status;
    }

    public static function stravaState(string $state): string
    {
        return self::STRAVA_STATES[$state] ?? $state;
    }

    public static function auditAction(string $action): string
    {
        return self::AUDIT_ACTIONS[$action] ?? $action;
    }

    public static function formatNumber(int|float $value, int $decimals = 0): string
    {
        return number_format((float) $value, $decimals, ',', ' ');
    }

    public static function formatDate(?string $iso): string
    {
        if ($iso === null || $iso === '') {
            return '—';
        }
        $ts = strtotime($iso);
        if ($ts === false) {
            return $iso;
        }
        return gmdate('d/m/Y H:i', $ts) . ' UTC';
    }

    public static function formatDuration(int $seconds): string
    {
        if ($seconds <= 0) {
            return '—';
        }
        $totalMinutes = (int) round($seconds / 60);
        if ($totalMinutes < 60) {
            return $totalMinutes . ' min';
        }
        $hours = intdiv($totalMinutes, 60);
        $mins = $totalMinutes % 60;
        return sprintf('%d h %02d', $hours, $mins);
    }

    public static function formatPaceOrSpeed(int $distanceMeters, int $durationSeconds, string $sport): string
    {
        if ($distanceMeters <= 0 || $durationSeconds <= 0) {
            return '—';
        }
        $km = $distanceMeters / 1000.0;
        if (in_array($sport, ['bike', 'mtb'], true)) {
            $kmh = $km / ($durationSeconds / 3600.0);
            return self::formatNumber($kmh, 1) . ' km/h';
        }
        $secPerKm = (int) round($durationSeconds / $km);
        $mins = intdiv($secPerKm, 60);
        $secs = $secPerKm % 60;
        return sprintf("%d'%02d /km", $mins, $secs);
    }
}
