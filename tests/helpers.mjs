import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDevice, openPackage, Session } from '../dist/index.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const SHOWCASE = path.join(ROOT, 'examples/showcase');

export function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hwemu-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Jednostronicowy projekt z podanym HML, CSS i JS. */
export function project(dir, { hml, css, js = 'export default {}', files = {}, page = 'pages/index/index' }) {
  const main = path.join(dir, 'entry/src/main'), src = path.join(main, 'js/MainAbility');
  const write = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
  write(path.join(main, 'config.json'), JSON.stringify({
    app: { bundleName: 'test.app', version: { code: 1, name: '1.0' }, apiVersion: { compatible: 6, target: 6 } },
    module: { deviceType: ['liteWearable'], abilities: [{ srcPath: 'MainAbility', label: 'Test' }], js: [{ name: '.MainAbility', pages: [page] }] },
  }));
  write(path.join(src, 'app.js'), 'export default { onCreate() {} }');
  write(path.join(src, `${page}.hml`), hml);
  if (css) write(path.join(src, `${page}.css`), css);
  write(path.join(src, `${page}.js`), js);
  for (const [name, text] of Object.entries(files)) write(path.join(src, name), text);
  return dir;
}

/** Uruchamia aplikację i sprząta po teście. */
export async function launch(t, source, options = {}) {
  const app = await openPackage(source);
  const session = new Session(app, { device: findDevice(options.deviceId ?? 'fit3'), dataDir: tempDir(t), ...options });
  const logs = [];
  session.on('log', (l) => logs.push(l));
  t.after(async () => { await session.stop(); app.dispose(); });
  return { app, session, logs };
}
