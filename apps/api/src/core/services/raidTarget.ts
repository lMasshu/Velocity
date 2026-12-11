export interface RaidPortionRange {
  raidId: string;
  from: number;
  to: number;
}

export interface RaidZoneInterval extends RaidPortionRange {
  distanceStartSq: number;
  distanceEndSq: number;
}

export function combineRaidScopes(regional: RaidZoneInterval[], national: RaidZoneInterval[]) {
  const targets = [...selectRaidPortions(regional), ...selectRaidPortions(national)];
  const bounds = [...new Set(targets.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  return bounds.slice(1).flatMap((to, index) => {
    const from = bounds[index];
    const raidIds = targets.filter((target) => target.from <= from && target.to >= to)
      .map(({ raidId }) => raidId);
    return raidIds.length ? [{ from, to, raidIds }] : [];
  });
}

export function selectRaidPortions(intervals: RaidZoneInterval[]): RaidPortionRange[] {
  const cuts = new Set(intervals.flatMap(({ from, to }) => [from, to]));
  for (const [index, a] of intervals.entries()) {
    for (const b of intervals.slice(index + 1)) {
      const start = a.distanceStartSq - b.distanceStartSq;
      const end = a.distanceEndSq - b.distanceEndSq;
      const crossing = start / (start - end);
      if (crossing > Math.max(a.from, b.from) && crossing < Math.min(a.to, b.to)) {
        cuts.add(crossing);
      }
    }
  }

  const result: RaidPortionRange[] = [];
  const bounds = [...cuts].sort((a, b) => a - b);
  for (let index = 1; index < bounds.length; index++) {
    const from = bounds[index - 1];
    const to = bounds[index];
    const middle = (from + to) / 2;
    let raidId: string | undefined;
    let nearest = Infinity;
    for (const interval of intervals) {
      if (middle < interval.from || middle > interval.to) continue;
      // The quadratic term is common to all centres and cancels in comparisons.
      const distance = interval.distanceStartSq * (1 - middle) + interval.distanceEndSq * middle;
      if (distance < nearest || (distance === nearest && raidId && interval.raidId < raidId)) {
        raidId = interval.raidId;
        nearest = distance;
      }
    }
    if (!raidId) continue;
    const previous = result.at(-1);
    if (previous?.raidId === raidId && previous.to === from) previous.to = to;
    else result.push({ raidId, from, to });
  }
  return result;
}
