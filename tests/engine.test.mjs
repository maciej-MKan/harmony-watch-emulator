import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { addMapping, GenMapping, toEncodedMap } from '@jridgewell/gen-mapping';
import JSON5 from 'json5';
import { WebSocketServer } from 'ws';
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
        o.success = (r) => { vm.r = r.code + ' ' + r.data.v + ' ' + r.headers['x-b']; }; o.fail = (d, c) => { vm.r = 'fail ' + c; }; o.complete = () => { vm.r += ' end'; }; fetch.fetch(o); }; }`.replace('(function () { return this; })()', "Function('return this')()"),
  }));
  await session.find('-');
  const go = (o) => session.eval(`go(${JSON.stringify(o)})`);
  await go({ url, method: 'POST', data: { a: 'ą b' }, header: { 'x-a': '1' }, responseType: 'json' });
  await session.find('201 żółć 2 end');
  assert.deepEqual(seen, [['POST', '/p', '1', 'a=%C4%85+b']]);
  session.setState({ fetchGapMs: 5000 });
  await go({ url });
  await session.find('fail -9');
  session.setState({ fetchGapMs: 0, network: 'none' });
  await go({ url });
  await session.find('fail -6');
  await go({ url: 'file:///etc/passwd' });
  await session.find('fail -1');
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

test('@ohos: http, webSocket, cryptoFramework, huks i screenLock', async (t) => {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; }).on('end', () => {
      if (req.url === '/bin') { res.setHeader('content-type', 'application/octet-stream'); res.end(Buffer.from([1, 254])); return; }
      res.statusCode = 201;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ m: req.method, body, type: req.headers['content-type'] }));
    });
  });
  const ws = new WebSocketServer({ server });
  ws.on('connection', (s) => s.on('message', (d, binary) => s.send(d, { binary })));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { ws.close(); server.closeAllConnections(); server.close(); });
  const spare = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => spare.on('listening', r));
  const closed = spare.address().port;
  await new Promise((r) => spare.close(r));
  const base = `127.0.0.1:${server.address().port}`;
  const { session } = await launch(t, project(tempDir(t), { css: PAGE, hml: '<div class="page"><text id="r">{{r}}</text></div>',
    js: `import http from '@ohos.net.http'; import webSocket from '@ohos.net.webSocket'; import crypto from '@ohos.security.cryptoFramework';
      import huks from '@ohos.security.huks'; import lock from '@ohos.screenLock';
      const bytes = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
      export default { data: { r: 'start' }, onInit() {
        const out = [], page = this, T = huks.HuksTag;
        const aes = (purpose) => [{ tag: T.HUKS_TAG_ALGORITHM, value: 20 }, { tag: T.HUKS_TAG_KEY_SIZE, value: 128 }, { tag: T.HUKS_TAG_PURPOSE, value: purpose },
          { tag: T.HUKS_TAG_PADDING, value: 5 }, { tag: T.HUKS_TAG_BLOCK_MODE, value: 2 }, { tag: T.HUKS_TAG_IV, value: bytes('0123456789abcdef') }];
        const step = (name) => (v) => { out.push(name + ':' + v); };
        http.createHttp().request('http://${base}/a', { method: http.RequestMethod.POST, extraData: { a: 1 }, expectDataType: http.HttpDataType.OBJECT })
          .then((r) => step('http')([r.responseCode, r.result.m, r.result.body, r.result.type].join()))
          .then(() => http.createHttp().request('http://${base}/bin')).then((r) => step('bin')(new Uint8Array(r.result)[1]))
          .then(() => http.createHttp().request('http://127.0.0.1:${closed}/')).then(step('never'), (e) => step('err')(e.code))
          .then(() => new Promise((done) => {
            const s = webSocket.createWebSocket();
            s.on('open', () => s.send('ping'));
            s.on('message', (e, d) => { step('ws')(d); s.close(); });
            s.on('close', (e, d) => { step('closed')(d.code); done(); });
            s.connect('ws://${base}/');
          }))
          .then(() => { const md = crypto.createMd('SHA256'); md.updateSync({ data: bytes('abc') }); step('sha')(md.digestSync().data[0] + '/' + md.getMdLength()); })
          .then(() => crypto.createRandom().generateRandom(5)).then((b) => step('rnd')(b.data.length))
          .then(() => { try { crypto.createMd('X'); } catch (e) { step('md')(e.code); } })
          .then(() => huks.generateKeyItem('k', { properties: aes(3) }))
          .then(() => huks.initSession('k', { properties: aes(1) })).then((s) => huks.finishSession(s.handle, { properties: aes(1), inData: bytes('secret') }))
          .then((r) => huks.initSession('k', { properties: aes(2) }).then((s) => huks.finishSession(s.handle, { properties: aes(2), inData: r.outData })))
          .then((r) => step('huks')(String.fromCharCode.apply(null, r.outData)))
          .then(() => new Promise((done) => huks.initSession('none', { properties: aes(1) }, (e) => { step('huksErr')(e.code); done(); })))
          .then(() => lock.isScreenLocked()).then(step('lock'))
          .then(() => { page.r = out.join(' '); }, (e) => { page.r = 'FAIL ' + e + ' after ' + out.join(' '); });
      } };` }));
  let text = 'start';
  for (let i = 0; i < 60 && text === 'start'; i++) { await sleep(50); text = (await session.find('#r')).text; }
  assert.equal(text, 'http:201,POST,{"a":1},application/json bin:254 err:2300007 ws:ping closed:1000 sha:186/32 rnd:5 md:801 huks:secret huksErr:12000011 lock:false');
});

/** Zakres kolumn, w których prostokąt ekranu ma jasne piksele. */
function inked({ pixels, device }, [x, y, w, h]) {
  let from = -1, to = -1;
  for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) if (pixels[(j * device.width + i) * 4] > 128) { if (from < 0) from = i; to = i; break; }
  return [from, to];
}

test('pismo od prawej do lewej: kolejność, łączenie liter i tekst w inspektorze', async (t) => {
  const { session } = await launch(t, project(tempDir(t), { css: `${PAGE} .page { flex-direction: column } .t { font-size: 38px; width: 400px; height: 60px }`,
    hml: '<div class="page"><text class="t">שלום</text><text class="t">م م م</text><text class="t">ممم</text><text class="t">بِسْمِ</text><text class="t">بسم</text></div>' }));
  await session.find('שלום');
  await session.settle();
  const widths = [];
  for (const text of ['م م م', 'ممم', 'بِسْمِ', 'بسم']) {
    const [a, b] = inked(session, (await session.find(text)).rect);
    assert.ok(b > a, text);
    widths.push(b - a);
  }
  assert.ok(widths[1] < widths[0], `litery się nie łączą: ${widths}`);
  assert.ok(Math.abs(widths[2] - widths[3]) <= 3, `wokalizacja zmienia szerokość: ${widths}`);
});

test('svg: kształty, zmiana danych i tekst', async (t) => {
  const { session } = await launch(t, project(tempDir(t), { css: `${PAGE} .s { width: 200px; height: 200px }`,
    hml: `<div class="page" onclick="go"><svg class="s" width="200" height="200"><rect x="10" y="10" width="50" height="50" fill="{{c}}"/>
      <path d="M100 100 L150 100 L150 150 L100 150 Z" fill="#0000ff"></path></svg></div>`,
    js: "export default { data: { c: '#ff0000' }, go() { this.c = '#00ff00'; } }" }));
  await session.settle();
  const at = (x, y) => [...session.pixels.subarray((y * 408 + x) * 4, (y * 408 + x) * 4 + 3)];
  assert.deepEqual([at(30, 30), at(125, 125), at(80, 80)], [[0, 0, 255], [255, 0, 0], [0, 0, 0]]);
  await session.tap(300, 300);
  await session.settle();
  assert.deepEqual(at(30, 30), [0, 255, 0]);
});
