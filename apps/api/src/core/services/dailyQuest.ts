import { randomUUID } from 'node:crypto';
import { MAX_SPEED_KMH, type Activity, type ActivityType } from '../entities/activity.js';

export type QuestPoint = [number, number];
export type QuestGoal =
  | { type: 'distance'; meters: number }
  | { type: 'swim'; meters: number }
  | { type: 'loop' | 'poi'; checkpoints: QuestPoint[] };

export interface QuestFix {
  coords: QuestPoint;
  accuracy: number;
  timestamp: number;
}

export interface DailyQuest {
  id: string;
  day: string;
  goal: QuestGoal;
  sport?: ActivityType;
  startedAt: number;
  expiresAt: number;
  status: 'active' | 'completed' | 'abandoned';
  difficulty?: 'easy' | 'medium' | 'hard';
  difficultyLabel?: string;
  rewardXp?: number;
  xpEarned?: number;
}

export interface DailyQuestRepository {
  get(playerId: string, day: string, id?: string): Promise<DailyQuest | null>;
  findSwimAttempt(playerId: string, day: string, startedAt: number, endedAt: number): Promise<DailyQuest | null>;
  start(playerId: string, quest: DailyQuest): Promise<boolean>;
  finish(playerId: string, quest: DailyQuest, status: 'completed' | 'abandoned', now: number): Promise<boolean>;
}

export function questDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function newDailyQuest(goal: QuestGoal, seconds: number, now: number, sport?: ActivityType): DailyQuest {
  return {
    id: randomUUID(),
    day: questDay(now),
    goal,
    ...(sport ? { sport } : {}),
    startedAt: now,
    expiresAt: Math.min(now + seconds * 1000, Date.parse(`${questDay(now)}T00:00:00Z`) + 86_400_000),
    status: 'active',
  };
}

function metersBetween(a: QuestPoint, b: QuestPoint): number {
  const radians = Math.PI / 180;
  const lat = Math.sin((b[1] - a[1]) * radians / 2);
  const lng = Math.sin((b[0] - a[0]) * radians / 2);
  const h = lat * lat + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * lng * lng;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function hasSeparatedLoopCheckpoints(checkpoints: QuestPoint[]): boolean {
  const finish = checkpoints.at(-1);
  return finish !== undefined &&
    checkpoints.slice(0, -1).some((point) => metersBetween(point, finish) > 100);
}

export function routedQuestMinimumDistance(origin: QuestPoint, checkpoints: QuestPoint[]): number {
  let distance = 0;
  let previous = origin;
  for (const checkpoint of checkpoints) {
    distance += metersBetween(previous, checkpoint);
    previous = checkpoint;
  }
  return distance;
}

export function verifiesQuest(quest: DailyQuest, fixes: QuestFix[], now: number): boolean {
  if (quest.goal.type === 'swim') return false;
  let nextCheckpoint = 0;
  let distance = 0;
  let previous: QuestFix | undefined;
  let lastAccurateTimestamp: number | undefined;
  let lastTimestamp = quest.startedAt;
  for (const fix of fixes) {
    if (fix.timestamp <= lastTimestamp || fix.timestamp >= quest.expiresAt || fix.timestamp > now) continue;
    lastTimestamp = fix.timestamp;
    if (quest.goal.type !== 'distance') {
      if (fix.accuracy <= 50 && metersBetween(fix.coords, quest.goal.checkpoints[nextCheckpoint]) <= 50) {
        nextCheckpoint += 1;
        if (nextCheckpoint === quest.goal.checkpoints.length) return true;
      }
      continue;
    }
    if (fix.accuracy > 25) continue;
    const gap = lastAccurateTimestamp !== undefined && fix.timestamp - lastAccurateTimestamp > 5000;
    lastAccurateTimestamp = fix.timestamp;
    if (!previous || gap) {
      previous = fix;
      continue;
    }
    const delta = metersBetween(previous.coords, fix.coords);
    const seconds = (fix.timestamp - previous.timestamp) / 1000;
    // Saut entre deux relevés : au moins 12 m/s (43 km/h), davantage pour les sports rapides.
    const maxMetersPerSecond = Math.max(12, MAX_SPEED_KMH[quest.sport ?? 'run'] / 3.6);
    if (delta / seconds > maxMetersPerSecond) {
      previous = undefined;
    } else if (delta >= Math.max(2, fix.accuracy * 0.4)) {
      distance += delta;
      previous = fix;
      if (distance >= quest.goal.meters) return true;
    }
  }
  return false;
}

export async function confirmImportedSwim(repo: DailyQuestRepository, activity: Activity, now: number): Promise<void> {
  if (activity.activityType !== 'swim' || !activity.external) return;
  const startedAt = activity.startedAt.getTime();
  const endedAt = activity.endedAt.getTime();
  if (endedAt > now) return;
  const quest = await repo.findSwimAttempt(activity.playerId, questDay(startedAt), startedAt, endedAt);
  if (quest?.goal.type === 'swim' && activity.distanceMeters >= quest.goal.meters) {
    await repo.finish(activity.playerId, quest, 'completed', now);
  }
}

export class MemoryDailyQuestRepository implements DailyQuestRepository {
  private readonly quests = new Map<string, DailyQuest>();
  private readonly history = new Map<string, DailyQuest>();

  constructor(private readonly credit?: (playerId: string, xp: number) => Promise<unknown>) {}
  async get(playerId: string, day: string, id?: string): Promise<DailyQuest | null> {
    const current = this.quests.get(`${playerId}:${day}`);
    return (id && current?.id !== id ? this.history.get(`${playerId}:${day}:${id}`) : current) ?? null;
  }

  async findSwimAttempt(playerId: string, day: string, startedAt: number, endedAt: number): Promise<DailyQuest | null> {
    const key = `${playerId}:${day}`;
    const current = this.quests.get(key);
    if (current?.status === 'completed') return null;
    return [current, ...[...this.history.entries()].filter(([id]) => id.startsWith(`${key}:`)).map(([, quest]) => quest)]
      .find((quest) => quest?.goal.type === 'swim' && quest.status === 'active' &&
        startedAt > quest.startedAt && endedAt <= quest.expiresAt) ?? null;
  }

  async start(playerId: string, quest: DailyQuest): Promise<boolean> {
    const key = `${playerId}:${quest.day}`;
    const current = this.quests.get(key);
    if (current?.status === 'completed' ||
        (current?.status === 'active' && current.expiresAt > quest.startedAt)) return false;
    if (current?.status === 'active') this.history.set(`${key}:${current.id}`, current);
    this.quests.set(key, quest);
    return true;
  }

  async finish(playerId: string, quest: DailyQuest, status: 'completed' | 'abandoned', _now: number): Promise<boolean> {
    const key = `${playerId}:${quest.day}`;
    const current = this.quests.get(key);
    const original = current?.id === quest.id ? current : this.history.get(`${key}:${quest.id}`);
    if (current?.status === 'completed' || original?.status !== 'active' ||
        (status === 'abandoned' && current?.id !== quest.id)) return false;
    const xpEarned = status === 'completed' ? original.rewardXp : undefined;
    this.quests.set(key, { ...original, status, ...(xpEarned === undefined ? {} : { xpEarned }) });
    if (xpEarned !== undefined && this.credit) {
      try {
        await this.credit(playerId, xpEarned);
      } catch (error) {
        if (current) this.quests.set(key, current);
        else this.quests.delete(key);
        throw error;
      }
    }
    return true;
  }
}
