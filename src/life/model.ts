import type { Character } from '../bearScene';
import type { RandomActionBinding } from '../characters/actions';

const minute = 60_000;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const drink = (id: string) => ['tea', 'boba', 'cola'].includes(id);
const preferences: Record<Character, Record<string, number>> = {
  一二: { boba: 1.5, tea: .9, cola: 1.1, cookie: 1.1, whistle: 1.2 },
  布布: { boba: .85, tea: 1.5, stretch: 1.2, whistle: .85 },
};

export class Mood {
  fatigue = 0;
  warmth = 0;
  private at = 0;
  private until = 0;
  private recent: { id: string; at: number; finished: boolean }[] = [];

  advance(now: number, input = false) {
    const active = Math.max(0, Math.min(now, this.until) - this.at);
    const elapsed = Math.max(0, now - this.at);
    this.fatigue = clamp(clamp(this.fatigue + active / (60 * minute)) - (elapsed - active) / (15 * minute));
    this.warmth = clamp(this.warmth - elapsed / (10 * minute));
    this.at = now;
    if (input) this.until = now + 15_000;
  }

  pause(now: number) {
    this.advance(now);
    this.until = now;
  }

  start(id: string, now: number) {
    this.advance(now);
    const entry = { id, at: now, finished: false };
    this.recent.unshift(entry);
    this.recent.length = Math.min(3, this.recent.length);
    return (end: number) => {
      if (entry.finished) return;
      this.advance(end);
      entry.finished = true;
      this.fatigue = clamp(this.fatigue - (drink(id) ? .08 : id === 'stretch' ? .15 : 0));
    };
  }

  multiplier(who: Character, id: string, hour: number, now: number, familiarHour = false) {
    let factor = preferences[who][id] ?? 1;
    const afternoon = hour >= 14 && hour < 18;
    if (id === 'tea' && hour >= 5 && hour < 10) factor *= 1.4;
    if (id === 'boba' && afternoon) factor *= 1.4;
    if (id === 'cola' && afternoon) factor *= 1.1;
    if (id === 'cookie' && hour >= 12 && hour < 14) factor *= 1.6;
    if (familiarHour && id === 'stretch') factor *= 1.15;
    if (id === 'cheekRub' && (hour < 5 || hour >= 23) && !familiarHour) factor *= 1.3;
    if (id === 'tea' || id === 'boba') factor *= 1 + .3 * this.fatigue;
    if (id === 'stretch') factor *= 1 + 1.4 * this.fatigue;
    if (id === 'cheekRub') factor *= 1 + .8 * this.fatigue;
    if (id === 'whistle') factor *= 1 + .5 * this.warmth;
    let penalty = 1;
    this.recent.forEach((entry, index) => {
      const age = (now - entry.at) / minute;
      if (id === entry.id && age < 30) penalty = Math.min(penalty, index === 0 && age < 10 ? .1 : .5);
      if (drink(id) && drink(entry.id) && entry.finished && age < 8) penalty = Math.min(penalty, .35);
    });
    return Math.max(.5, Math.min(2.5, factor)) * penalty;
  }
}

// Keep the share of uninterruptible actions at or below the original share.
export function choose(pool: readonly RandomActionBinding[], roll: number, factor: (id: string) => number) {
  const weights = pool.map(({ action, weight }) => action.interruptible === false ? weight : weight * factor(action.id));
  const sum = (values: number[]) => values.reduce((n, x) => n + x, 0);
  const base = pool.map(x => x.weight);
  if (weights.some(x => !Number.isFinite(x) || x <= 0)) weights.splice(0, weights.length, ...base);
  const total = sum(weights);
  const locked = sum(pool.map((x, i) => x.action.interruptible === false ? weights[i] : 0));
  if (total < sum(base) && locked && locked < total) {
    const ratio = (total - locked) / (sum(base) - locked);
    pool.forEach((x, i) => { if (x.action.interruptible === false) weights[i] *= ratio; });
  }
  let draw = roll * sum(weights);
  return pool.find((_, i) => (draw -= weights[i]) < 0) ?? pool.at(-1);
}

const key = 'pet-life-v1';
const fresh = () => ({ days: 0, day: '', minutes: 0, bond: 0, hours: Array<number>(24).fill(0) });
type History = ReturnType<typeof fresh>;

export class HistoryStore {
  private records = { 一二: fresh(), 布布: fresh() };
  private sampled = { 一二: -Infinity, 布布: -Infinity };

  constructor(private storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
    try {
      const data = JSON.parse(storage?.getItem(key) ?? 'null');
      for (const who of ['一二', '布布'] as const) {
        const r: History = data?.[who];
        if (r && typeof r.day === 'string' && Array.isArray(r.hours) && r.hours.length === 24 &&
          [r.days, r.minutes, r.bond, ...r.hours].every(v => Number.isFinite(v) && v >= 0)) {
          this.records[who] = { days: r.days, minutes: r.minutes, day: r.day, bond: r.bond, hours: r.hours };
        }
      }
    } catch { /* Invalid data or private browsing starts a fresh session. */ }
  }

  forget() {
    try { this.storage?.removeItem(key); } catch { /* Storage unavailable. */ }
    this.records = { 一二: fresh(), 布布: fresh() };
    this.sampled = { 一二: -Infinity, 布布: -Infinity };
  }

  sample(who: Character, now: number, touch = false) {
    const r = this.records[who];
    if (now - this.sampled[who] >= minute) {
      this.sampled[who] = now;
      const date = new Date();
      const day = date.toDateString();
      if (day !== r.day) {
        r.day = day;
        r.days++;
        r.hours = r.hours.map(n => n * .9);
      }
      r.minutes++;
      r.hours[date.getHours()]++;
    } else if (!touch) return;
    if (touch) r.bond = Math.min(100, r.bond + 1);
    try { this.storage?.setItem(key, JSON.stringify(this.records)); } catch { /* Session only. */ }
  }

  affinity(who: Character) {
    const r = this.records[who];
    return clamp((r.bond + r.days * 2 + r.minutes / 60) / 100);
  }

  familiar(who: Character, hour: number) {
    const r = this.records[who];
    return r.days >= 3 && r.hours[hour] >= Math.max(5, ...r.hours) * .6;
  }
}
