import type { Character } from '../bearScene';
import type { PetPreferences } from '../desktopApi';
import type { RandomActionBinding } from '../characters/actions';
import { choose, HistoryStore, Mood } from './model';

export interface Expression {
  lid?: number;
  tilt?: number;
  lean?: number;
  dip?: number;
  ear?: number;
  look?: number;
  puff?: number;
  pout?: number;
}
export const partner = (who: Character) => who === '一二' ? '布布' : '一二';
type Beat = 'blink' | 'look' | 'nap' | 'touch' | 'pinch' | 'welcome' | 'glance';
const envelope = (p: number) => Math.sin(Math.PI / 2 * Math.max(0, Math.min(1, p * 4, (1 - p) * 3))) ** 2;
const moods = () => ({ 一二: new Mood(), 布布: new Mood() });

// Sample each pointer movement before the renderer coalesces it into the next frame.
// Measure the return along the outward stroke so a long straight drag only counts once.
class HeadStroke {
  private peak = 0;
  private dx = 0;
  private dy = 0;
  private returned = false;

  constructor(private x: number, private y: number, private threshold: number) {}

  move(x: number, y: number) {
    const dx = x - this.x;
    const dy = y - this.y;
    const distance = Math.hypot(dx, dy);
    if (this.peak >= this.threshold * 2 &&
        (this.dx - dx) * this.dx + (this.dy - dy) * this.dy >= this.peak * this.threshold * 2) {
      this.returned = true;
    }
    if (distance > this.peak) {
      this.peak = distance;
      this.dx = dx;
      this.dy = dy;
    }
  }

  result(duration: number) {
    if (duration < 90 || this.peak < this.threshold) return;
    return { direction: Math.sign(this.dx) || 1, returned: this.returned };
  }
}

export class Director {
  enabled = false;
  pair = false;
  moods = moods();
  history?: HistoryStore;
  private beat?: { kind: Beat; at: number; length: number; direction: number };
  private lastTouch?: { at: number; pinch: boolean };
  private cooldown = { touch: 0, pinch: 0 };
  private lastInput = -1;
  private nextGlance = 0;
  private welcomeUntil = 0;
  private nextPair = 0;
  private timer?: number;
  private finish?: (now: number) => void;

  constructor(private wake: () => void) {}

  configure(prefs: PetPreferences) {
    if (this.enabled === !!prefs.characterLife && this.pair === !!(prefs.characterLife && prefs.lifePair)
      && Boolean(this.history) === !!prefs.lifeMemory) return;
    this.enabled = !!prefs.characterLife;
    this.pair = this.enabled && !!prefs.lifePair;
    if (prefs.lifeMemory && !this.history) {
      try { this.history = new HistoryStore(localStorage); } catch { this.history = new HistoryStore(); }
    } else if (!prefs.lifeMemory) {
      this.history?.forget();
      this.history = undefined;
    }
    if (!this.enabled) this.moods = moods();
    this.pause();
  }

  pause() {
    this.stop();
    this.lastTouch = undefined;
    this.lastInput = -1;
    this.cooldown = { touch: 0, pinch: 0 };
    this.welcomeUntil = 0;
    this.nextGlance = 0;
    this.finish = undefined;
    for (const mood of Object.values(this.moods)) mood.pause(performance.now());
  }

  stop() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.beat = undefined;
  }

  start(who: Character, id: string, now: number, remember: boolean) {
    this.stop();
    this.finish = this.enabled && remember ? this.moods[who].start(id, now) : undefined;
  }

  end(now?: number) {
    if (now !== undefined) this.finish?.(now);
    this.finish = undefined;
  }

  weights(who: Character, now: number) {
    if (!this.enabled) return;
    const mood = this.moods[who];
    mood.advance(now);
    const hour = new Date().getHours();
    const familiar = this.history?.familiar(who, hour);
    return (pool: readonly RandomActionBinding[], roll: number) =>
      choose(pool, roll, id => mood.multiplier(who, id, hour, now, familiar));
  }

  input(who: Character, now: number) {
    if (this.lastInput >= 0 && now - this.lastInput > 15 * 60_000) {
      this.welcomeUntil = now + 3000;
      this.wake();
    }
    // Bucket bursts of pointer events without resampling time or writing on each movement.
    if (this.lastInput >= 0 && now - this.lastInput < 250) return;
    this.lastInput = now;
    this.moods[who].advance(now, true);
    this.history?.sample(who, now);
    if (this.pair) {
      const other = partner(who);
      if (this.beat?.kind !== 'nap') this.moods[other].advance(now, true);
      this.history?.sample(other, now);
    }
  }

  beginRub(x: number, y: number, width: number) {
    if (this.enabled) return new HeadStroke(x, y, Math.max(3, Math.min(6, width * .009)));
  }

  touch(who: Character, now: number, pinch: boolean, direction: number, returned = false) {
    const mood = this.moods[who];
    mood.advance(now);
    mood.warmth = Math.max(0, Math.min(1, mood.warmth + (pinch ? -.2 : .4)));
    const kind = pinch ? 'pinch' : 'touch';
    if (now < this.cooldown[kind]) return;
    if ((!pinch && returned) || (this.lastTouch?.pinch === pinch && now - this.lastTouch.at <= 12_000)) {
      if (!pinch) this.history?.sample(who, now, true);
      this.lastTouch = undefined;
      this.play(kind, now + 300, (who === '一二' ? 1050 : 850) + (pinch ? 0 : 300), direction);
    } else this.lastTouch = { at: now, pinch };
  }

  private play(kind: Beat, at: number, length: number, direction = 1) {
    this.stop();
    this.beat = { kind, at, length, direction };
  }

  canGlance(now: number) {
    return !this.beat && now >= this.nextGlance;
  }

  hover(now: number, direction: number) {
    this.nextGlance = now + 5000;
    this.play('glance', now, 650, direction);
    this.wake();
  }

  get sleepingSince() { return this.beat?.kind === 'nap' ? this.beat.at : undefined; }

  interrupt() {
    this.welcomeUntil = 0;
    // Keyboard and mouse input own the paws, but do not cancel facial feedback.
    if (this.beat?.kind === 'welcome' || this.beat?.kind === 'glance') this.stop();
  }

  get moving() { return !!this.beat; }

  frame(who: Character, now: number, busy: boolean, mouseMoving = false) {
    if (this.welcomeUntil > now && !busy && !this.beat) {
      this.welcomeUntil = 0;
      this.play('welcome', now, 920);
    }
    if (this.beat && now >= this.beat.at + this.beat.length) this.beat = undefined;
    if (!this.beat && this.timer === undefined) {
      this.timer = window.setTimeout(() => {
        this.timer = undefined;
        const t = performance.now();
        const guest = this.moods[partner(who)];
        guest.advance(t);
        const hour = new Date().getHours();
        const tired = (hour >= 23 || hour < 5) && !this.history?.familiar(partner(who), hour);
        if (this.pair && t >= this.nextPair) {
          const nap = t - this.lastInput > 2000 && (tired || guest.fatigue > .6 || Math.random() < .3);
          this.play(nap ? 'nap' : 'look', t, nap ? 6200 : 1600);
          this.nextPair = t + 45_000;
        } else this.play('blink', t, 380);
        this.wake();
      }, 5000 + Math.random() * 6000);
    }
    const beat = this.beat;
    if (!beat || now < beat.at) return;
    const host: Expression = {};
    const guest: Expression = {};
    const p = (now - beat.at) / beat.length;
    const a = envelope(p);
    const affinity = this.history?.affinity(who) ?? 0;
    if (beat.kind === 'blink') {
      host.lid = envelope(p * 1.8);
      guest.lid = envelope((p - .4) * 1.8);
      if (!busy) {
        this.moods[who].advance(now);
        host.ear = 2 * a;
        host.dip = this.moods[who].fatigue * 5 * a;
      }
    } else {
      if ((beat.kind === 'touch' || beat.kind === 'pinch') && a > .1) {
        this.cooldown[beat.kind] = beat.at + 2000;
      }
      switch (beat.kind) {
        case 'look':
          if (!busy) {
            host.look = 8 * a;
            host.tilt = 4 * a;
          }
          guest.look = -7 * envelope((p - .15) / .85);
          guest.tilt = guest.look * .6;
          break;
        case 'glance':
          if (busy) break;
          host.look = beat.direction * a * 6;
          host.tilt = host.look * .7;
          break;
        case 'pinch':
          host.pout = a;
          if (busy || mouseMoving) break;
          host.puff = a;
          host.lean = -beat.direction * 4 * a;
          break;
        case 'welcome':
          if (busy) break;
          host.dip = -Math.abs(Math.sin(p * Math.PI * 2)) * a * (5 + affinity * 5);
          host.ear = 4 * a;
          break;
        case 'touch':
          host.lid = (.65 + .3 * this.moods[who].warmth) * a;
          if (busy) break;
          host.lean = who === '一二' ? beat.direction * (7 + 3 * affinity) * a : 0;
          host.tilt = host.lean * .7;
          host.dip = who === '布布' ? 6 * a : -2 * a;
      }
    }
    return { host, guest };
  }
}
