// node scripts/measure-life.mjs <baseline dist/frontend> <current dist/frontend> [rounds] [pre-optimization dist/frontend]
// node scripts/measure-life.mjs --soak <current dist/frontend>
import { runRound, startStaticServer } from './measure-resource-baseline.mjs';
import { findBrowserBinary } from './headless-chrome.mjs';
import path from 'node:path';

function desktop(mode) {
  Math.random = () => .55;
  Date.prototype.getHours = () => 2;
  const pair = mode === 'pair' || mode === 'before';
  let paints = 0;
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (...args) {
    if (this.canvas.id === 'bear-scene' && args[2] === 600 && args[3] >= 500) paints++;
    return clear.apply(this, args);
  };
  window.drainPaints = () => {
    const count = paints;
    paints = 0;
    return count;
  };
  const handlers = {};
  window.__TAURI__ = {
    window: { getCurrentWindow: () => ({ listen: async (name, fn) => { handlers[name] = fn; } }) },
    core: { async invoke(command) {
      if (command === 'get_pet_settings') return {
        inputEnabled: true, sceneTop: 50, lowPowerMode: false,
        preferences: { powerSaving: false, character: '一二', opacity: 100, scale: 100, keyProjection: false,
          devicesFacePet: false, characterLife: pair || mode === 'solo', lifePair: pair, lifeMemory: false },
      };
      if (command === 'ai_status') return {
        revision: 0, preferences: { codex: false, claude: false },
        codex: { active: 0, pending: 0 }, claude: { active: 0, pending: 0 },
      };
    } },
  };
  window.verifyLife = () => !!handlers['pet-input'] &&
    !!document.querySelector('#key-projections').style.transform === pair;
}

async function observe({ evalJson, sampleSnapshot, coldStart, userAgent }) {
  const start = Date.now();
  const record = sample => console.log(JSON.stringify({ at: new Date(), ...sample }));
  record({ userAgent, ...coldStart });
  for (let minute = 1; minute <= 480; minute++) {
    await new Promise(resolve => setTimeout(resolve, 60000));
    if (minute % 10 === 0) {
      await evalJson('window.__a2.setHidden(true)');
      await new Promise(resolve => setTimeout(resolve, 1000));
      await evalJson('window.__a2.setHidden(false)');
    }
    await evalJson("window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }))");
    await new Promise(resolve => setTimeout(resolve, 100));
    await evalJson("window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }))");
    await new Promise(resolve => setTimeout(resolve, 1200));
    record({ minute, ...await sampleSnapshot() });
    if (Date.now() - start >= 8 * 60 * 60 * 1000) break;
  }
}

const [, , base, current, rounds = '3', before] = process.argv;
if (!base || !current) throw new Error('Expected baseline and current production build directories');
const browser = findBrowserBinary();
const modes = ['main', 'off', 'solo', 'pair'];
if (base === '--soak') {
  const { server, url } = await startStaticServer(path.resolve(current));
  try {
    await runRound(browser, url, { observe }, 0, '(' + desktop.toString() + ')("pair")');
  } finally {
    server.close();
  }
} else {
  await compare();
}

async function compare() {
  if (before) modes.push('before');
  if (!Number.isSafeInteger(+rounds) || +rounds <= 0) throw new Error('Expected a positive integer for rounds');
  for (let round = 0; round < Number(rounds); round++) {
    for (const mode of modes) {
      const { server, url } = await startStaticServer(path.resolve(mode === 'main' ? base : mode === 'before' ? before : current));
      try {
        const phases = await runRound(browser, url, { sitMs: 12000, typingMs: 7000 }, round,
          '(' + desktop.toString() + ')(' + JSON.stringify(mode) + ')');
        if (mode === 'solo' && !phases.sit.paints) throw new Error('Missing idle animation');
        if (phases.hidden.paints) throw new Error('Paint while hidden');
        if ((mode === 'pair' || mode === 'before') && phases.sit.paints < 50) throw new Error('Missing nap');
        console.log(JSON.stringify({ round, mode, ...phases }));
      } finally {
        server.close();
      }
    }
    modes.push(modes.shift());
  }
}
