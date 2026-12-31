#!/usr/bin/env node
// Porównuje nasz kompilator z oficjalnym ace-loader.
//   node scripts/conformance.mjs <katalog ace-loader>   zapisuje wzorzec tests/fixtures/conformance/expected.json
// Wzorzec to wynik działania na naszych stronach. SDK nie wolno rozpowszechniać, więc nie ma go w repozytorium.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const FIXTURE = fileURLToPath(new URL('../tests/fixtures/conformance', import.meta.url));

/** Uruchamia skompilowaną stronę z atrapą silnika i zwraca drzewo widoków oraz style jako dane. */
export function evaluate(file) {
  let page;
  const sandbox = { ViewModel: function ViewModel(o) { page = o; return o; }, console, requireNative: () => ({}) };
  sandbox.global = sandbox;
  vm.runInNewContext(readFileSync(file, 'utf8'), sandbox, { filename: file });
  const data = typeof page.data === 'function' ? page.data() : page.data ?? {};
  const self = { ...page, ...data };
  const names = new Map(Object.entries(page).filter(([, v]) => typeof v === 'function').map(([k, v]) => [v, k]));
  const value = (v) => (typeof v === 'function' ? value(v.call(self)) : v === undefined ? null : v);
  const handlers = (o) => Object.fromEntries(Object.entries(o).map(([k, f]) => {
    if (names.has(f)) return [k, names.get(f)];
    // Uchwyt z argumentami: podglądamy, co wywoła.
    const calls = [];
    const spy = Object.fromEntries([...names.values()].map((n) => [n, (...a) => { calls.push([n, ...a.map((x) => (x === EVENT ? '$event' : x))]); }]));
    const saved = { ...self };
    Object.assign(self, spy);
    f.call(self, EVENT);
    Object.assign(self, saved);
    return [k, calls];
  }));
  const EVENT = {};
  const node = (tag, attrs, children) => {
    // Bez atrybutów dzieci są drugim argumentem.
    if (Array.isArray(attrs)) [attrs, children] = [null, attrs];
    const out = { tag };
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (k === 'attrs' || /style/i.test(k)) out[k] = Array.isArray(v) || typeof v !== 'object' ? value(v) : Object.fromEntries(Object.entries(v).map(([a, b]) => [a, value(b)]));
      else if (/^on|events$/i.test(k)) out[k] = handlers(v);
      else out[k] = value(v);
    }
    const list = (Array.isArray(children) ? children : typeof children === 'function' ? [children.call(self)] : []).flat(9).filter(Boolean);
    if (list.length) out.children = list;
    return out;
  };
  sandbox._c = self._c = node;
  sandbox._i = self._i = (condition, make) => { const on = value(condition); const made = value2(make); return { if: Boolean(on), then: made }; };
  sandbox._l = self._l = (list, make) => ({ for: value(list).map((item, i) => make.call(self, item, i)) });
  const value2 = (f) => (typeof f === 'function' ? f.call(self) : f);
  return JSON.parse(JSON.stringify({ styles: page.styleSheet ?? {}, tree: page.render ? page.render.call(self, self) : null }, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)));
}

export function pages() { return JSON.parse(readFileSync(path.join(FIXTURE, 'entry/src/main/config.json'), 'utf8')).module.js[0].pages; }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const loader = process.argv[2];
  if (!loader || !existsSync(path.join(loader, 'webpack.lite.config.js'))) { console.error('Usage: node scripts/conformance.mjs <SDK>/openharmony/js/build-tools/ace-loader'); process.exit(2); }
  const work = mkdtempSync(path.join(tmpdir(), 'hwemu-conformance-'));
  try {
    const src = path.join(work, 'p/entry/src/main/js/MainAbility'), build = path.join(work, 'build');
    cpSync(path.join(FIXTURE, 'entry/src/main/js/MainAbility'), src, { recursive: true });
    mkdirSync(build);
    const manifest = path.join(work, 'manifest.json');
    writeFileSync(manifest, JSON.stringify({ appID: 'io.github.hwemu.conformance', minPlatformVersion: 6, deviceType: ['liteWearable'], pages: pages() }));
    execFileSync(process.execPath, [path.join(loader, 'node_modules/webpack/bin/webpack.js'), '--config', path.join(loader, 'webpack.lite.config.js')], {
      cwd: loader, stdio: 'inherit',
      env: { ...process.env, aceModuleRoot: src, aceModuleBuild: build, aceManifestPath: manifest, cachePath: path.join(work, 'cache'), watchCSSFiles: path.join(work, 'css.json'), img2bin: 'false' },
    });
    const out = Object.fromEntries(pages().map((p) => [p, evaluate(path.join(build, `${p}.js`))]));
    writeFileSync(path.join(FIXTURE, 'expected.json'), `${JSON.stringify(out, null, 1)}\n`);
    console.log('expected.json saved');
  } finally { rmSync(work, { recursive: true, force: true }); }
}
