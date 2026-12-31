#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import JSON5 from 'json5';
import { DEVICES, findDevice } from './devices.js';
import { openPackage, type AppPackage } from './package.js';
import { runScript } from './script.js';
import { startServer } from './server.js';
import { Session, sleep } from './session.js';
import { defaultState, patchState } from './state.js';

const HELP = `Harmony Watch Emulator: runs HarmonyOS lite wearable (JS) apps on Linux

Usage:
  hwemu [app]                 open the GUI in a browser
  hwemu run <app> [options]   run without a window, print the app's console
  hwemu info <app>            show package details as JSON
  hwemu devices               list device profiles

<app> is a .hap, .app or .bin file, a DevEco Studio project, or a build output directory.

Options:
  -d, --device <id>        device profile or WxH[-round] (default fit3)
  -l, --language <tag>     system language, e.g. pl or en-US (default en)
      --heap <kB>          JavaScript heap limit, 0 = 512 kB
      --data <dir>         where app data is kept
      --snapshot           run .bc snapshots instead of .js when the package has them
      --maps <dir>         .js.map files for a minified package
      --port <n>           GUI port (default: random)
      --no-open            do not open the browser

Options for "run":
      --page <uri>         start page
      --state <json5>      initial watch state, e.g. '{battery:15,network:"none"}'
      --script <file>      run a JSON5 scenario; the exit code tells the result
      --screenshot <png>   save the screen before exiting
      --tree               print the view tree as JSON before exiting
      --time <ms>          exit after this time (default: when the app closes,
                           or once the screen settles with --screenshot/--tree)
  -v, --verbose            also print engine diagnostics
`;

async function main(): Promise<number> {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true, allowNegative: true,
    options: {
      device: { type: 'string', short: 'd', default: 'fit3' }, language: { type: 'string', short: 'l', default: 'en' },
      heap: { type: 'string', default: '0' }, data: { type: 'string' }, port: { type: 'string', default: '0' }, open: { type: 'boolean', default: true },
      snapshot: { type: 'boolean' }, maps: { type: 'string' },
      page: { type: 'string' }, state: { type: 'string' }, script: { type: 'string' }, screenshot: { type: 'string' }, tree: { type: 'boolean' },
      time: { type: 'string' }, verbose: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    },
  });
  if (o.help) { console.log(HELP); return 0; }
  if (o.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  const number = (name: 'heap' | 'port' | 'time') => {
    const n = Number(o[name] ?? 0);
    if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
    return n;
  };
  const [command, target] = positionals;

  if (command === 'devices') {
    for (const d of DEVICES) console.log(`${d.id.padEnd(10)} ${`${d.width}×${d.height}`.padEnd(9)} ${d.shape.padEnd(7)} ${d.name}`);
    return 0;
  }
  if (command === 'info') {
    const app = await openPackage(need(target));
    const { dispose, appPath: _path, icon: _icon, watchDir: _dir, ...info } = app;
    dispose();
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }
  if (command === 'run') {
    const app = await openPackage(need(target));
    try { return await headless(app); } finally { app.dispose(); }
  }

  const server = await startServer({ port: number('port'), device: o.device, language: o.language, heapKb: number('heap'), dataDir: o.data, snapshot: o.snapshot, maps: o.maps, app: command });
  console.log(`Harmony Watch Emulator: ${server.url}\nPress Ctrl+C to quit.`);
  if (o.open) spawn('xdg-open', [server.url], { stdio: 'ignore', detached: true }).on('error', () => { /* adres jest już wypisany */ }).unref();
  await new Promise<void>((r) => { process.once('SIGINT', r); process.once('SIGTERM', r); });
  await server.close();
  return 0;

  async function headless(app: AppPackage): Promise<number> {
    const session = new Session(app, {
      device: findDevice(o.device!), language: o.language, heapKb: number('heap'), dataDir: o.data, snapshot: o.snapshot, maps: o.maps, page: o.page,
      state: o.state ? patchState(defaultState(), JSON5.parse(o.state)) : undefined,
    });
    session.on('log', (l) => (l.level === 'error' || l.level === 'warn' ? console.error : console.log)(`[${l.level}] ${l.text}`));
    session.on('net', (n) => console.log(`[net] ${n.method} ${n.url} ${n.status ?? n.error} ${n.ms} ms`));
    session.on('notification', (n) => console.log(`[notification] ${n.title}: ${n.text}`));
    session.on('peer', (p) => { if (p.op === 'message') console.log(`[to phone] ${p.body}`); });
    if (o.verbose) session.on('engineLog', (l) => console.error(`[engine] ${l}`));
    const exited = new Promise<void>((r) => session.once('exit', () => r()));
    process.once('SIGINT', () => void session.stop());
    process.once('SIGTERM', () => void session.stop());
    let code = 0;
    if (o.script) {
      try {
        await runScript(session, JSON5.parse(readFileSync(o.script, 'utf8')), path.dirname(path.resolve(o.script)), (t) => console.log(`[script] ${t}`));
        console.log('[script] passed');
      } catch (e) {
        console.error(`[script] FAILED: ${(e as Error).message}`);
        code = 1;
      }
    } else if (o.time) await Promise.race([exited, sleep(number('time'))]);
    else if (o.screenshot || o.tree) await session.settle();
    else await exited;
    if (o.screenshot) writeFileSync(o.screenshot, session.screenshot());
    if (o.tree && !session.result) console.log(JSON.stringify(await session.tree(), null, 2));
    await session.stop();
    await exited;
    if (session.result!.reason === 'crashed' || session.result!.reason === 'fatal') { console.error(session.result!.message); return 2; }
    return code;
  }
}

function need(target: string | undefined): string {
  if (!target) throw new Error('Missing <app>. See hwemu --help');
  return target;
}

main().then((code) => process.exit(code), (e) => { console.error(`hwemu: ${(e as Error).message}`); process.exit(2); });
