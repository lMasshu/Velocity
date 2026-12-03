<?php

declare(strict_types=1);

namespace StrideAdmin;

/**
 * Graphiques SVG natifs rendus côté serveur (zéro CDN, zéro dépendance JS).
 */
final class SvgCharts
{
    /**
     * Histogramme vertical quotidien.
     *
     * @param array<int, array{day: string, value: int|float}> $points
     */
    public static function dailyBars(
        array $points,
        string $title,
        string $unit,
        string $barClass = 'sq-chart-bar-accent',
    ): string {
        if ($points === []) {
            return '<p class="sq-empty">Aucune donnée sur la période.</p>';
        }

        $width = 620;
        $height = 176;
        $padLeft = 36;
        $padRight = 10;
        $padTop = 16;
        $padBottom = 28;
        $plotW = $width - $padLeft - $padRight;
        $plotH = $height - $padTop - $padBottom;

        $maxVal = 0.0;
        foreach ($points as $p) {
            $val = (float) $p['value'];
            if ($val > $maxVal) {
                $maxVal = $val;
            }
        }
        $scaleMax = $maxVal > 0 ? $maxVal : 1.0;

        $count = count($points);
        $slotW = $plotW / max(1, $count);
        $barW = max(2.0, min(22.0, $slotW * 0.72));

        $svg = '<svg class="sq-chart-svg" viewBox="0 0 ' . $width . ' ' . $height . '" role="img" aria-label="' . Security::e($title) . '">';
        $svg .= '<title>' . Security::e($title) . '</title>';

        // Lignes de grille (0 %, 50 %, 100 %)
        foreach ([0.0, 0.5, 1.0] as $ratio) {
            $y = $padTop + $plotH * (1.0 - $ratio);
            $labelVal = (int) round($scaleMax * $ratio);
            $svg .= sprintf(
                '<line class="sq-chart-grid" x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" />',
                $padLeft,
                $y,
                $width - $padRight,
                $y
            );
            $svg .= sprintf(
                '<text class="sq-chart-axis" x="%.1f" y="%.1f" text-anchor="end">%s</text>',
                $padLeft - 6,
                $y + 4,
                Security::e((string) $labelVal)
            );
        }

        $labelStep = max(1, (int) ceil($count / 6));
        foreach ($points as $idx => $pt) {
            $val = (float) $pt['value'];
            $barH = $val > 0 ? max(2.0, ($val / $scaleMax) * $plotH) : 0.0;
            $x = $padLeft + $idx * $slotW + ($slotW - $barW) / 2.0;
            $y = $padTop + $plotH - $barH;
            $dayShort = substr($pt['day'], 5);
            $tooltip = $pt['day'] . ' : ' . Labels::formatNumber($val) . ' ' . $unit;

            if ($barH > 0) {
                $svg .= sprintf(
                    '<rect class="%s" x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="2"><title>%s</title></rect>',
                    Security::e($barClass),
                    $x,
                    $y,
                    $barW,
                    $barH,
                    Security::e($tooltip)
                );
            }

            if ($idx === 0 || $idx === $count - 1 || $idx % $labelStep === 0) {
                $svg .= sprintf(
                    '<text class="sq-chart-axis" x="%.1f" y="%.1f" text-anchor="middle">%s</text>',
                    $x + $barW / 2.0,
                    $height - 8,
                    Security::e($dayShort)
                );
            }
        }

        $svg .= '</svg>';
        return $svg;
    }

    /**
     * Barres horizontales de répartition.
     *
     * @param array<int, array{label: string, value: int|float, sublabel?: string}> $items
     */
    public static function horizontalBars(array $items, string $barClass = 'sq-progress-green'): string
    {
        if ($items === []) {
            return '<p class="sq-empty">Aucune donnée disponible.</p>';
        }

        $max = 0.0;
        foreach ($items as $item) {
            if ((float) $item['value'] > $max) {
                $max = (float) $item['value'];
            }
        }
        $scaleMax = $max > 0 ? $max : 1.0;

        $html = '<ul class="sq-dist-list">';
        foreach ($items as $item) {
            $val = (float) $item['value'];
            $pct = (int) round(($val / $scaleMax) * 100);
            $sub = isset($item['sublabel']) && $item['sublabel'] !== '' ? ' · ' . $item['sublabel'] : '';
            $html .= '<li class="sq-dist-item">';
            $html .= '<div class="sq-dist-head">';
            $html .= '<span class="sq-dist-label">' . Security::e($item['label']) . '</span>';
            $html .= '<span class="sq-dist-val sq-tabular">' . Security::e(Labels::formatNumber($val) . $sub) . '</span>';
            $html .= '</div>';
            $html .= '<div class="sq-progress"><svg class="sq-bar-svg" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">';
            $html .= sprintf(
                '<rect class="%s" x="0" y="0" width="%d" height="8" rx="4" />',
                Security::e($barClass),
                max(0, min(100, $pct))
            );
            $html .= '</svg></div>';
            $html .= '</li>';
        }
        $html .= '</ul>';
        return $html;
    }
}
