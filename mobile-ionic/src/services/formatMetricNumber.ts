export function formatMetricNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
): string {
  return Number.isFinite(value)
    ? new Intl.NumberFormat("fr-FR", options).format(value)
    : "—";
}
