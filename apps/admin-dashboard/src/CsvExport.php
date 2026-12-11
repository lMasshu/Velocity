<?php

declare(strict_types=1);

namespace StrideAdmin;

/**
 * Export CSV protégé contre l'injection de formules tableur (=, +, -, @, TAB, CR).
 */
final class CsvExport
{
    /**
     * @param string[] $headers
     * @param array<int, array<int, string|int|float|null>> $rows
     */
    public static function send(string $filename, array $headers, array $rows): never
    {
        $safeName = preg_replace('/[^A-Za-z0-9._-]/', '_', $filename) ?: 'export.csv';
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $safeName . '"');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');

        // BOM UTF-8 pour ouverture directe propre dans Excel / LibreOffice
        echo "\xEF\xBB\xBF";
        $out = fopen('php://output', 'wb');
        if ($out !== false) {
            fputcsv($out, array_map([self::class, 'sanitizeCell'], $headers), ';');
            foreach ($rows as $row) {
                fputcsv($out, array_map([self::class, 'sanitizeCell'], $row), ';');
            }
            fclose($out);
        }
        exit;
    }

    public static function sanitizeCell(string|int|float|null $value): string
    {
        $str = (string) ($value ?? '');
        if ($str !== '' && in_array($str[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
            return "'" . $str;
        }
        return $str;
    }
}
