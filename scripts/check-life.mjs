import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: "export * from './src/life/model'; export * from './src/life/director'", resolveDir: process.cwd() },
  bundle: true, format: 'esm', write: false,
});
const { Mood, HistoryStore, choose, Director } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));

const mood = new Mood();
for (let i = 0; i < 1800; i += 15) mood.advance(i * 1000, true);
mood.advance(1980000);
assert.ok(Math.abs(mood.fatigue - .3) < 1e-8);
mood.fatigue = .8;
const now = 1980000;
assert.equal(mood.multiplier('一二', 'boba', 15, now), 2.5);
assert.ok(mood.multiplier('布布', 'tea', 8, now) > mood.multiplier('一二', 'tea', 8, now));
const finish = mood.start('tea', now);
assert.equal(mood.multiplier('一二', 'boba', 15, now), 2.5);
finish(now);
finish(now);
assert.ok(Math.abs(mood.fatigue - .72) < 1e-8);
assert.equal(mood.multiplier('一二', 'boba', 15, now), .875);
assert.equal(mood.multiplier('一二', 'boba', 15, now + 480000), 2.5);
const pool = ['tea', 'boba', 'headStack'].map(id => ({ action: { id, interruptible: id !== 'headStack' }, weight: 2 }));
assert.equal(choose([], .1, () => 1), undefined);
assert.equal(choose(pool, .5, () => NaN), pool[1]);
let locked = 0;
for (let i = 0; i < 3000; i++) if (choose(pool, i / 3000, () => .1) === pool[2]) locked++;
assert.ok(locked <= 1000);
assert.deepEqual(pool.map(x => x.weight), [2, 2, 2]);

let value = 'bad record';
const storage = { getItem: () => value, setItem: (_, text) => { value = text; }, removeItem: () => { value = null; } };
const history = new HistoryStore(storage);
history.sample('一二', 0);
history.sample('一二', 500);
history.sample('一二', 5000, true);
assert.equal(JSON.parse(value).一二.minutes, 1);
assert.equal(JSON.parse(value).一二.hours.reduce((a,b) => a+b), 1);
const restored = new HistoryStore(storage);
assert.ok(restored.affinity('一二') > 0);
assert.equal(restored.affinity('布布'), 0);
restored.forget();
assert.equal(value, null);

for (const who of ['一二', '布布']) {
  const life = new Director(() => {});
  life.configure({ characterLife: true, lifePair: true });
  life.touch(who, 1000, false, 1);
  assert.equal(life.moving, false);
  life.touch(who, 13000, false, 1);
  const response = life.frame(who, 13600, false);
  assert.ok(response.host.lid > .8);
  assert.equal(response.host.lean > 0, who === '一二');
  life.interrupt();
  assert.equal(life.moving, true);
  life.stop();
  life.touch(who, 14000, false, 1);
  assert.equal(life.moving, false);
  life.configure({ characterLife: false });
  assert.equal(life.weights(who, 15000), undefined);
  assert.equal(life.pair, false);
}
console.log('PASS character life: fatigue, preferences, recovery, weighted selection, history and reactions');

const sync = new Director(() => {});
sync.configure({ characterLife: true });
sync.touch('一二', 1000, false, 1);
sync.touch('一二', 2000, false, 1);
sync.interrupt();
assert.ok(sync.moving, 'a background key during release swallowed the response');
assert.ok(sync.frame('一二', 2600, true).host.lid > .7, 'typing hid the eye response');
sync.touch('一二', 3000, true, -1);
sync.touch('一二', 3500, true, -1);
assert.ok(sync.frame('一二', 4100, true).host.pout, 'pinch should retain the mouth while typing');
assert.ok(!sync.frame('一二', 4100, true).host.puff, 'typing must keep both paws available');
sync.stop();
sync.touch('一二', 5000, false, 1);
sync.touch('一二', 5500, false, 1);
assert.ok(sync.moving, 'pinch suppressed the next head rub');
sync.stop();
console.log('PASS keyboard and gesture overlap');

const rubs = new Director(() => {});
assert.equal(rubs.beginRub(0, 0, 336), undefined);
rubs.configure({ characterLife: true });
for (const width of [168, 336, 504]) {
  const stroke = rubs.beginRub(100, 100, width);
  stroke.move(101, 101);
  assert.equal(stroke.result(500), undefined);
  stroke.move(94, 100);
  assert.equal(stroke.result(89), undefined);
  assert.deepEqual(stroke.result(90), { direction: -1, returned: false });
  stroke.move(80, 100);
  assert.equal(stroke.result(120).returned, false);
  stroke.move(99, 100);
  assert.deepEqual(stroke.result(160), { direction: -1, returned: true });
}
console.log('PASS light strokes, return strokes and pointer jitter');

// Recreate the store on each launch. Monotonic timestamps restart, local dates advance.
const RealDate = Date;
let wallTime;
let writes = 0;
const disk = { ...storage, setItem(key, text) { writes++; storage.setItem(key, text); } };
try {
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [wallTime])); }
  };
  for (let day = 1; day <= 30; day++) {
    const session = new HistoryStore(disk);
    for (let m = 0; m < 480; m++) {
      wallTime = new RealDate(2027, 0, day, day <= 15 ? 6 : 15, m).getTime();
      session.sample('一二', m * 60000);
      session.sample('一二', m * 60000 + 250);
    }
    assert.equal(session.familiar('一二', day <= 15 ? 8 : 17), day >= 3 && (day <= 15 || day >= 19));
    assert.equal(session.familiar('布布', 8), false);
    assert.ok(value.length < 1024);
  }
  const final = new HistoryStore(disk);
  assert.equal(final.familiar('一二', 8), false);
  assert.equal(final.familiar('一二', 17), true);
  assert.equal(writes, 30 * 480);
  assert.equal(JSON.parse(value).一二.days, 30);
  final.forget();
  assert.equal(new HistoryStore(disk).affinity('一二'), 0);
} finally {
  globalThis.Date = RealDate;
}
const denied = () => { throw new Error('Storage denied'); };
const ephemeral = new HistoryStore({ getItem: denied, setItem: denied, removeItem: denied });
ephemeral.sample('布布', 0, true);
assert.ok(ephemeral.affinity('布布') > 0);
ephemeral.forget();
assert.equal(ephemeral.affinity('布布'), 0);
console.log('PASS 30 simulated days, shifted routine, bounded writes and storage denial');
