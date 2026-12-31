import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { addMapping, GenMapping, toEncodedMap } from '@jridgewell/gen-mapping';
import JSON5 from 'json5';
import { defaultState, findDevice, openPackage, patchState, runScript, Session, sleep } from '../dist/index.js';
import { encodePng } from '../dist/png.js';
import { launch, project, ROOT, SHOWCASE, tempDir } from './helpers.mjs';

const PAGE = '.page { width: 100%; height: 100%; }';

const scenarios = {
  widgets: {}, storage: {}, lifecycle: {}, system: { deviceId: 'gt5-46' },
  sensors: { language: 'pl', state: { ...defaultState(), heartRate: 99, battery: 15, network: 'wifi' } },
};
for (const [name, options] of Object.entries(scenarios)) {
  test(`scenariusz ${name}`, { concurrency: true, timeout: 60_000 }, async (t) => {
    const { session, logs } = await launch(t, SHOWCASE, options);
    await runScript(session, JSON5.parse(readFileSync(path.join(ROOT, `tests/scripts/${name}.json5`), 'utf8')), tempDir(t), () => {});
    assert.deepEqual(logs.filter((l) => l.level === 'error').map((l) => l.text), name === 'system' ? ['Error: demo error\n    at (pages/system/system.js:31)'] : []);
    assert.ok(logs.some((l) => l.level === 'info' && l.text === 'showcase created'));
  });
}

test('koronka przewija listę, która ma fokus', async (t) => {
  const { session } = await launch(t, SHOWCASE);
  const before = (await session.find('Sensors')).rect[1];
  session.crown(-30);
  await sleep(500);
  assert.ok((await session.find('Sensors')).rect[1] < before - 20);
});

test('piksele: tło, prostokąt i zrzut ekranu', async (t) => {
  const { session } = await launch(t, project(tempDir(t), {
    hml: '<div class="p"><div class="b"></div></div>', css: '.p { width: 100%; height: 100%; background-color: #102030 } .b { width: 50px; height: 40px; background-color: #ff8000 }' }));
  await session.settle();
  const at = (x, y) => [...session.pixels.subarray((y * 408 + x) * 4, (y * 408 + x) * 4 + 3)];
  assert.deepEqual(at(200, 300), [0x30, 0x20, 0x10]);
  assert.deepEqual(at(49, 39), [0, 0x80, 0xff]);
  assert.deepEqual(at(50, 39), [0x30, 0x20, 0x10]);
  assert.equal(session.screenshot().readUInt32BE(16), 408);
});

test('fetch: parametry, błędy, brak sieci i wymagana przerwa', async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => { seen.push([req.method, req.url, req.headers['x-a'], body]); res.writeHead(201, { 'x-b': '2' }).end('{"v":"żółć"}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/p`;
  const { session } = await launch(t, project(tempDir(t), {
    css: PAGE, hml: '<div class="page"><text>{{r}}</text></div>',
    js: `import fetch from '@system.fetch';
      export default { data: { r: '-' }, onInit() { globalThis_go(this); } };
      function globalThis_go(vm) { (function () { return this; })().go = (o) => {
        o.success = (r) => { vm.r = r.code + ' ' + r.data.v + ' ' + r.headers['x-b']; }; o.fail = (d, c) => { vm.r = 'fail ' + c; }; fetch.fetch(o); }; }`.replace('(function () { return this; })()', "Function('return this')()"),
  }));
  await session.find('-');
  const go = (o) => session.eval(`go(${JSON.stringify(o)})`);
  await go({ url, method: 'POST', data: { a: 'ą b' }, header: { 'x-a': '1' }, responseType: 'json' });
  await session.find('201 żółć 2');
  assert.deepEqual(seen, [['POST', '/p', '1', 'a=%C4%85+b']]);
  session.setState({ fetchGapMs: 5000 });
  await go({ url });
  await session.find('fail -9');
  session.setState({ fetchGapMs: 0, network: 'none' });
  await go({ url });
  await session.find('fail -1');
  await go({ url: 'file:///etc/passwd' });
  await session.find('fail 202');
});

test('wyczerpanie pamięci JS i błąd w kodzie są zgłaszane', async (t) => {
  const { session } = await launch(t, project(tempDir(t), {
    css: PAGE, hml: '<div class="page"><text onclick="fill">go</text></div>', js: 'export default { fill() { var a = []; for (;;) a.push("item " + a.length); } }' }), { heapKb: 64 });
  const exit = new Promise((r) => session.once('exit', r));
  await session.tapOn('go');
  assert.equal((await exit).reason, 'fatal');
});

test('wyrażenia regularne dają ostrzeżenie, bo zegarek ich nie obsługuje', async (t) => {
  const { app, logs } = await launch(t, project(tempDir(t), { css: PAGE, hml: '<div class="page"><text>x</text></div>', js: 'export default { data: {},\n onInit() { this.a = /x/.test("x"); } }' }));
  assert.equal(app.diagnostics[0].line, 2);
  await sleep(300);
  assert.ok(logs.some((l) => l.level === 'error' && /Regexp is not supported/.test(l.text)));
});

test('ułamki dziesiętne są wczytywane z dokładnością do ostatniego bitu', async (t) => {
  const { session } = await launch(t, project(tempDir(t), { hml: '<div></div>' }));
  const wrong = [];
  for (let i = 1; i <= 300; i++) {
    const x = Math.abs(Math.sin(i)) * 10 ** (i % 9 - 4);
    // Ta sama liczba złożona z małych liczb całkowitych, których wczytanie nie wymaga zaokrągleń.
    let e = 0, m = x;
    while (!Number.isInteger(m)) { m *= 2; e++; }
    const lo = m % 2 ** 27, hi = (m - lo) / 2 ** 27;
    if (await session.eval(`String(Number('${x}') === (${hi} * 134217728 + ${lo}) / Math.pow(2, ${e}))`) !== 'true') wrong.push(x);
  }
  assert.deepEqual(wrong, []);
});

test('Bluetooth, zapytania o media i szyfrowanie w aplikacji', async (t) => {
  const { session } = await launch(t, project(tempDir(t), { css: PAGE, hml: '<div class="page"><text>{{r}}</text></div>',
    js: `import ble from '@system.bluetooth'; import media from '@system.mediaquery'; import cipher from '@system.cipher';
      export default { data: { r: '-' }, onInit() {
        const m = ['screen and (min-width: 400)', '(width > 408)', '(100 <= width <= 500)', '(round-screen: true)', 'not (device-type: phone)', '(height < 100), (aspect-ratio <= 1)'].map((q) => +media.matchMedia(q).matches).join('');
        cipher.aes({ action: 'encrypt', text: 'a', key: 'MDEyMzQ1Njc4OWFiY2RlZg==', success: (c) => {
          ble.subscribeBLEFound({ success: (d) => { this.r = m + ' ' + c.text.length + ' ' + d.devices[0].addr; } });
          ble.startBLEScan({ interval: 100 });
        } });
      } };` }), { state: patchState(defaultState(), { bleDevices: [{ addr: 'AA:BB' }] }) });
  await session.find('101011 24 AA:BB');
});

test('błąd w zminifikowanej paczce wskazuje źródło z mapy', async (t) => {
  const dir = tempDir(t), source = "export default { data: {},\n  onInit() {\n    let a = null;\n    this.b = 1;\n    a.boom();\n  } }";
  const app = await openPackage(project(dir, { css: PAGE, hml: '<div class="page"></div>', js: source }));
  // Tak wygląda kod z DevEco: jeden wiersz i osobna mapa.
  const code = 'new ViewModel({styleSheet:{},render:function(vm){var _c=vm._c||_c;return _c("div",{})},onInit:function(){var a=null;this.b=1;a.boom();}});';
  const file = path.join(app.appPath, 'pages/index/index.js');
  rmSync(`${file}.lines`);
  writeFileSync(file, code);
  const map = new GenMapping({ file: 'index.js' });
  for (const [text, line] of [['var a', 3], ['this.b', 4], ['a.boom', 5]]) {
    addMapping(map, { generated: { line: 1, column: code.indexOf(text) }, source: 'entry/src/main/js/MainAbility/pages/index/index.js?entry', original: { line, column: 4 } });
  }
  writeFileSync(`${file}.map`, JSON.stringify(toEncodedMap(map)));
  const session = new Session(app, { device: findDevice('fit3'), dataDir: tempDir(t) });
  t.after(async () => { await session.stop(); app.dispose(); });
  const logs = [];
  session.on('log', (l) => logs.push(l.text));
  await sleep(700);
  assert.ok(logs.some((l) => /TypeError/.test(l) && l.includes('(pages/index/index.js:5)')), logs.join('\n'));
});

test('migawki .bc działają na życzenie i wtedy, gdy paczka nie ma .js', async (t) => {
  for (const snapshot of [true, false]) {
    const { session } = await launch(t, path.join(ROOT, 'tests/fixtures/snapshot'), { snapshot });
    await session.tapOn('snapshot');
    await session.find('tapped');
  }
});

test('obrazek PNG z projektu jest rysowany', async (t) => {
  const dir = project(tempDir(t), { css: `${PAGE} .i { width: 20px; height: 20px }`, hml: '<div class="page"><image class="i" src="/common/a.png"></image></div>' });
  mkdirSync(path.join(dir, 'entry/src/main/js/MainAbility/common'));
  writeFileSync(path.join(dir, 'entry/src/main/js/MainAbility/common/a.png'), encodePng(Buffer.alloc(20 * 20 * 4, Buffer.from([10, 200, 30, 255])), 20, 20));
  const { session } = await launch(t, dir);
  await session.settle();
  assert.deepEqual([...session.pixels.subarray((10 * 408 + 10) * 4, (10 * 408 + 10) * 4 + 3)], [10, 200, 30]);
});
