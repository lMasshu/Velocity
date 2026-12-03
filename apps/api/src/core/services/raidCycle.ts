export type RaidCycleScope = 'regional' | 'national';

const parisDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const parisOffset = new Intl.DateTimeFormat('en', {
  timeZone: 'Europe/Paris',
  timeZoneName: 'shortOffset',
});

function parisMidnight(calendarDate: Date): Date {
  // The preceding UTC evening is on the same side of any Paris DST change as local midnight.
  const evening = new Date(calendarDate.getTime() - 3 * 60 * 60 * 1000);
  const offset = parisOffset.formatToParts(evening).find(({ type }) => type === 'timeZoneName')?.value;
  const hours = Number(offset?.slice(3));
  return new Date(calendarDate.getTime() - hours * 60 * 60 * 1000);
}

export function raidCycleAt(at: Date, scope: RaidCycleScope) {
  const parts = parisDate.formatToParts(at);
  const year = Number(parts.find(({ type }) => type === 'year')?.value);
  const month = Number(parts.find(({ type }) => type === 'month')?.value) - 1;
  const day = Number(parts.find(({ type }) => type === 'day')?.value);
  const opening = new Date(Date.UTC(year, month, scope === 'national' ? 1 : day));
  if (scope === 'regional') opening.setUTCDate(day - (opening.getUTCDay() + 6) % 7);
  const closing = new Date(opening);
  if (scope === 'national') closing.setUTCMonth(closing.getUTCMonth() + 1);
  else closing.setUTCDate(closing.getUTCDate() + 7);
  return { opensAt: parisMidnight(opening), closesAt: parisMidnight(closing) };
}
