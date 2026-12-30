import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KEYS, sleep, type Session } from './session.js';

/** Kroki scenariusza JSON5, np. [{ tap: "Start" }, { expect: "Gotowe" }, { screenshot: "a.png" }]. */
export type Step = Record<string, any>;

export async function runScript(session: Session, steps: Step[], baseDir: string, note: (text: string) => void): Promise<void> {
  if (!Array.isArray(steps)) throw new Error('A script must be an array of steps');
  for (const [i, step] of steps.entries()) {
    const keys = Object.keys(step);
    if (keys.length !== 1) throw new Error(`Step ${i + 1}: expected exactly one action, got ${keys.join(', ') || 'none'}`);
    const action = keys[0], v = step[action];
    if (session.result && action !== 'expectExit') throw new Error(`Step ${i + 1} (${action}): the app is not running: ${session.result.message}`);
    try {
      switch (action) {
        case 'tap': if (typeof v === 'string') await session.tapOn(v); else await session.tap(v[0], v[1]); break;
        case 'longPress': if (typeof v === 'string') await session.tapOn(v, 900); else await session.tap(v[0], v[1], 900); break;
        case 'swipe': {
          const { width: w, height: h } = session.device;
          const named: Record<string, number[]> = { left: [w * 0.85, h / 2, w * 0.15, h / 2], right: [w * 0.15, h / 2, w * 0.85, h / 2],
            up: [w / 2, h * 0.8, w / 2, h * 0.2], down: [w / 2, h * 0.2, w / 2, h * 0.8] };
          const p = typeof v === 'string' ? named[v] : v;
          if (!p) throw new Error(`unknown direction "${v}"`);
          await session.swipe(p[0], p[1], p[2], p[3], p[4]);
          break;
        }
        case 'crown': session.crown(v); break;
        case 'key': {
          const code = KEYS[v as keyof typeof KEYS] ?? v;
          if (typeof code !== 'number') throw new Error(`unknown key "${v}"`);
          session.key(code, true); await sleep(60); session.key(code, false);
          break;
        }
        case 'back': session.back(); break;
        case 'hide': session.hide(); break;
        case 'show': session.show(); break;
        case 'state': session.setState(v); break;
        case 'phone': session.sendFromPhone(typeof v === 'string' ? v : JSON.stringify(v)); break;
        case 'wait': if (typeof v === 'string') await session.find(v); else await sleep(v); break;
        case 'settle': await session.settle(); break;
        case 'expect': await session.find(v, 3000); break;
        case 'expectNot': {
          await session.settle();
          if (await session.find(v, 0).catch(() => null)) throw new Error(`"${v}" is visible`);
          break;
        }
        case 'expectExit': {
          for (let t = 0; t < 60 && !session.result; t++) await sleep(50);
          if (session.result?.reason !== 'terminated') throw new Error('the app is still running or ended differently');
          break;
        }
        case 'screenshot': {
          await session.settle();
          const file = path.resolve(baseDir, v);
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, session.screenshot());
          note(`screenshot ${file}`);
          break;
        }
        default: throw new Error('unknown action');
      }
    } catch (e) {
      throw new Error(`Step ${i + 1} (${action}): ${(e as Error).message}`);
    }
  }
}
