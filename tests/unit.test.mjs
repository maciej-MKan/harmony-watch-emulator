import assert from 'node:assert/strict';
import { createCipheriv, createHmac, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { CompileError, openPackage, readBin, writeBin } from '../dist/index.js';
import { compileHml } from '../dist/compiler/hml.js';
import { cipher } from '../dist/services/cipher.js';
import { Huks } from '../dist/services/ohos.js';
import { AppFiles, KeyValueStore } from '../dist/services/storage.js';
import { defaultState, patchState } from '../dist/state.js';
import { FrameReader } from '../dist/engine.js';
import { evaluate, FIXTURE, pages } from '../scripts/conformance.mjs';
import { project, SHOWCASE, tempDir } from './helpers.mjs';

const text = (s) => new TextEncoder().encode(s);
const files = [{ path: 'config.json', data: text('{"app":{"bundleName":"a.b"},"module":{"abilities":[{"srcPath":"M"}]}}') }, { path: 'assets/js/M/app.js', data: text('1') }];
const signature = Buffer.concat([Buffer.from([2, 0, 15, 240]), Buffer.alloc(300, 7), Buffer.from('hw signed app   1000')]);

test('BIN: zapis i odczyt, także z podpisem', () => {
  const bin = writeBin('a.b', files);
  assert.deepEqual(readBin(bin).files.map((f) => f.path), files.map((f) => f.path));
  assert.equal(readBin(Buffer.concat([bin, signature])).files.length, 2);
  assert.throws(() => readBin(bin.subarray(0, bin.length - 1)), /Damaged/);
  assert.throws(() => readBin(text('PK')), /Not a lite/);
});

test('HAP z podpisanym BIN w środku', async (t) => {
  const hap = path.join(tempDir(t), 'x.hap');
  writeFileSync(hap, zipSync({ 'signed.bin': Buffer.concat([writeBin('a.b', files), signature]) }));
  const app = await openPackage(hap);
  t.after(app.dispose);
  assert.equal(app.kind, 'hap');
  assert.ok(existsSync(path.join(app.appPath, 'app.js')));
});

test('paczki ze ścieżką poza katalog i aplikacje ArkTS są odrzucane', async (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, 'evil.bin'), writeBin('a.b', [...files, { path: 'x/../../evil', data: text('x') }]));
  await assert.rejects(openPackage(path.join(dir, 'evil.bin')), /Unsafe path/);
  writeFileSync(path.join(dir, 'arkts.hap'), zipSync({ 'module.json': text('{}'), 'ets/modules.abc': text('x') }));
  await assert.rejects(openPackage(path.join(dir, 'arkts.hap')), /ArkTS/);
});

test('HML: pętle, warunki, zdarzenia i style jak w oficjalnym kompilatorze', () => {
  const warnings = [];
  const code = compileHml(`<div class="a b" onclick="go" grab:touchmove="go">
    <text style="color: {{c}}; width: 20px">A {{ n }}</text>
    <text onclick="tap(3, n)">x</text>
    <text if="{{ok}}">1</text><text elif="{{n > 3}}">2</text><text else>3</text>
    <div for="{{(i, v) in list}}" tid="id"><text onclick="tap(v.n)">{{i}}{{n}}</text></div>
    <text value="{{ $t('strings.hi') }}"/>
  </div>`, (m) => warnings.push(m)).replace(/\s+/g, '');
  for (const part of ['staticClass:["a","b"]', 'onBubbleEvents:{"click":_vm.go}', 'catchBubbleEvents:{"touchmove":_vm.go}',
    '"value":function(){return""+"A"+(_vm.n)}', 'staticStyle:{"width":20},dynamicStyle:{"color":function(){return(_vm.c)}}',
    'function(evt){_vm.tap(3,_vm.n,evt)}', 'function(){return!(_vm.ok)&&!(_vm.n>3)}', 'function(v,i){return_c("div",{key:v.id}', 'function(evt){_vm.tap(v.n,evt)}',
    `"value":(_vm.$t('strings.hi'))`]) assert.ok(code.includes(part), `${part}\n${code}`);
  assert.deepEqual(warnings, []);
  assert.throws(() => compileHml('<text>{{ a + }}</text>', () => {}), /./);
});

test('CSS i błędy kompilacji trafiają na właściwy plik i wiersz', async (t) => {
  const dir = project(tempDir(t), {
    hml: '<div class="a"></div>', js: 'export default {\n  data: { a: 1,, }\n}',
    css: "@import '../../common/c.css';\n.a { margin: 1px 2px; color: red; animation-duration: 2s }\n.a:active { color: #0f0 }\ndiv { width: 1px }",
    files: { 'common/c.css': '#x { opacity: 0.5; background-color: #123 }' },
  });
  const error = await openPackage(dir).catch((e) => e);
  assert.ok(error instanceof CompileError);
  assert.deepEqual(error.diagnostics.filter((d) => d.level === 'error').map((d) => [d.file, d.line]), [['pages/index/index.js', 2]]);
  assert.ok(error.diagnostics.some((d) => d.level === 'warn' && d.line === 4));

  project(dir, { hml: '<div class="a"></div>' });
  const app = await openPackage(dir);
  t.after(app.dispose);
  const out = readFileSync(path.join(app.appPath, 'pages/index/index.js'), 'utf8').replace(/\s+/g, '');
  for (const part of ['"marginTop":1,"marginRight":2,"marginBottom":1,"marginLeft":2,"color":16711680,"animationDuration":"2s","color:active":65280', '"x":{"opacity":0.5,"backgroundColor":1122867}']) assert.ok(out.includes(part), out);
});

test('nazwa i wersja aplikacji pochodzą z config.json i zasobów', async (t) => {
  const app = await openPackage(SHOWCASE);
  t.after(app.dispose);
  assert.deepEqual([app.appName, app.bundleName, app.versionName, app.pages.length], ['Showcase', 'io.github.hwemu.showcase', '1.0.0', 5]);
});

test('pamięć trwała przestrzega limitów zegarka i przeżywa restart', (t) => {
  const dir = tempDir(t), store = new KeyValueStore(dir);
  store.set('k', 'v');
  store.set('__proto__', 'x');
  assert.equal(new KeyValueStore(dir).get('k'), 'v');
  assert.equal(store.get('none', 'd'), 'd');
  for (const args of [['', 'x'], ['a'.repeat(33), 'x'], ['a', 'x'.repeat(129)], ['a', 5]]) assert.throws(() => store.set(...args), { code: 202 });
});

test('pliki aplikacji nie wychodzą poza jej katalog', (t) => {
  const dir = tempDir(t), app = new AppFiles(path.join(dir, 'files'));
  writeFileSync(path.join(dir, 'secret'), 'x');
  symlinkSync(path.join(dir, 'secret'), path.join(dir, 'files/link'));
  for (const uri of ['internal://app/../secret', '/etc/passwd', 'internal://application', 'internal://app/a/../../secret']) {
    assert.throws(() => app.call('readText', { uri }), { code: 202 });
  }
  assert.throws(() => app.call('readText', { uri: 'internal://app/link' }), { code: 300 });
  app.call('writeText', { uri: 'internal://app/d/f', text: 'ab' });
  app.call('writeText', { uri: 'internal://app/d/f', text: 'cd', append: true });
  assert.deepEqual(app.call('readText', { uri: 'internal://app/d/f' }), { text: 'abcd' });
  assert.throws(() => app.call('rmdir', { uri: 'internal://app/d' }), { code: 300 });
  app.call('rmdir', { uri: 'internal://app/d', recursive: true });
  assert.throws(() => app.call('get', { uri: 'internal://app/d' }), { code: 301 });
  mkdirSync(path.join(dir, 'files/big'));
  app.call('writeText', { uri: 'internal://app/long', text: 'x'.repeat(5000) });
  assert.equal(app.call('readText', { uri: 'internal://app/long' }).text.length, 4096);
  assert.throws(() => app.call('readText', { uri: 'internal://app/long', length: 5000 }), { code: 302 });
});

test('stan zegarka odrzuca nieznane pola i złe typy', () => {
  assert.equal(patchState(defaultState(), { location: { latitude: 1 } }).location.longitude, 21.0122);
  for (const bad of [{ nope: 1 }, { battery: 'x' }, { battery: NaN }, { network: '9g' }, { location: { x: 1 } }, null]) assert.throws(() => patchState(defaultState(), bad));
});

test('ramki protokołu składają się z dowolnie pociętych fragmentów', () => {
  const got = [], reader = new FrameReader((type, p) => got.push([type, p.toString()]));
  const frame = (type, s) => { const h = Buffer.alloc(5); h.writeUInt32LE(s.length); h[4] = type; return Buffer.concat([h, Buffer.from(s)]); };
  const all = Buffer.concat([frame(1, 'abc'), frame(2, ''), frame(1, 'defgh')]);
  for (let i = 0; i < all.length; i += 3) reader.push(all.subarray(i, i + 3));
  assert.deepEqual(got, [[1, 'abc'], [2, ''], [1, 'defgh']]);
});

test('Less i Sass: zmienne, zagnieżdżanie, import i miejsca ostrzeżeń', async (t) => {
  for (const [ext, vars, page] of [
    ['less', '@c: #123456;', "@import '../../common/vars.less';\n.a {\n  color: @c;\n  width: (10px + 5);\n  &:active { color: red }\n  border: 1px;\n}"],
    ['scss', '$c: #123456;', "@import '../../common/vars';\n.a {\n  color: $c;\n  width: 10px + 5;\n  &:active { color: red }\n  border: 1px;\n}"],
  ]) {
    const dir = project(tempDir(t), { hml: '<div class="a"></div>', files: { [`common/vars.${ext}`]: vars, [`pages/index/index.${ext}`]: page } });
    const app = await openPackage(dir);
    t.after(app.dispose);
    const out = readFileSync(path.join(app.appPath, 'pages/index/index.js'), 'utf8').replace(/\s+/g, '');
    assert.ok(out.includes('"color":1193046,"width":15,'), out);
    assert.ok(out.includes('"color:active":16711680'));
    assert.deepEqual(app.diagnostics.map((d) => [d.file, d.line]), [[`pages/index/index.${ext}`, 6]]);
  }
  const broken = await openPackage(project(tempDir(t), { hml: '<div></div>', files: { 'pages/index/index.scss': '.a {\n  color: $brak;\n}' } })).catch((e) => e);
  assert.deepEqual(broken.diagnostics.map((d) => [d.file, d.line]), [['pages/index/index.scss', 2]]);
  const plugin = await openPackage(project(tempDir(t), { hml: '<div></div>', files: { 'pages/index/index.less': '@plugin "./evil";\n.a { width: 1px }', 'pages/index/evil.js': 'throw new Error("wykonano")' } })).catch((e) => e);
  assert.ok(plugin instanceof CompileError && !/wykonano/.test(plugin.message), String(plugin.message));
});

test('szyfrowanie: AES i RSA zgodne z node:crypto', () => {
  const key = Buffer.from('0123456789abcdef').toString('base64');
  const sealed = cipher('aes', { action: 'encrypt', text: 'zażółć', key }).text;
  const reference = createCipheriv('aes-128-cbc', '0123456789abcdef', '0123456789abcdef');
  assert.equal(sealed, Buffer.concat([reference.update('zażółć', 'utf8'), reference.final()]).toString('base64'));
  assert.equal(cipher('aes', { action: 'decrypt', text: sealed, key }).text, 'zażółć');
  const pair = generateKeyPairSync('rsa', { modulusLength: 1024, publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'der' } });
  const rsa = cipher('rsa', { action: 'encrypt', text: 'x'.repeat(62), key: pair.publicKey.toString('base64') }).text;
  assert.equal(cipher('rsa', { action: 'decrypt', text: rsa, key: pair.privateKey.toString('base64') }).text, 'x'.repeat(62));
  assert.throws(() => cipher('rsa', { action: 'encrypt', text: 'x'.repeat(63), key: pair.publicKey.toString('base64') }), (e) => e.code === 200);
  assert.throws(() => cipher('aes', { action: 'x', text: 'a', key }), (e) => e.code === 202);
});

test('kompilator daje to samo co oficjalny ace-loader', async (t) => {
  const app = await openPackage(FIXTURE);
  t.after(app.dispose);
  const expected = JSON.parse(readFileSync(path.join(FIXTURE, 'expected.json'), 'utf8'));
  for (const page of pages()) assert.deepEqual(evaluate(path.join(app.appPath, `${page}.js`)), expected[page], page);
});

test('huks: GCM dokleja znacznik, HMAC i trwałość kluczy', (t) => {
  const dir = tempDir(t), u = 2 << 28, b = 5 << 28, call = (h, m, key, properties, text = '') => h.call(m, { key, properties, hex: Buffer.from(text, 'latin1').toString('hex') });
  const gcm = (purpose, extra = []) => [{ tag: u | 1, value: 20 }, { tag: u | 2, value: purpose }, { tag: u | 3, value: 256 }, { tag: u | 6, value: 32 }, { tag: b | 9, value: { hex: '00'.repeat(12) } }, ...extra];
  call(new Huks(dir), 'generate', 'k', gcm(3));
  const h = new Huks(dir);
  const sealed = call(h, 'finish', call(h, 'init', 'k', gcm(1)).handle, [], 'abc').hex;
  assert.equal(sealed.length, (3 + 16) * 2);
  const open = (tag) => call(h, 'finish', call(h, 'init', 'k', gcm(2, [{ tag: b | 10009, value: { hex: tag } }])).handle, [], Buffer.from(sealed.slice(0, 6), 'hex').toString('latin1')).hex;
  assert.equal(open(sealed.slice(6)), '616263');
  assert.throws(() => open('00'.repeat(16)), (e) => e.code === 12000006);
  const mac = [{ tag: u | 1, value: 50 }, { tag: u | 2, value: 128 }, { tag: u | 3, value: 256 }, { tag: u | 4, value: 12 }];
  call(h, 'import', 'm', mac, 'k'.repeat(32));
  assert.equal(call(h, 'finish', call(h, 'init', 'm', mac).handle, [], 'x').hex, createHmac('sha256', 'k'.repeat(32)).update('x').digest('hex'));
  assert.throws(() => call(h, 'init', 'm', gcm(1)), (e) => e.code === 12000003);
});

test('video i camera dają ostrzeżenie', async (t) => {
  const app = await openPackage(project(tempDir(t), { hml: '<div>\n<video src="a.mp4"></video><camera></camera></div>' }));
  t.after(app.dispose);
  assert.deepEqual(app.diagnostics.map((d) => [d.line, d.message.split('>')[0]]), [[2, '<video'], [2, '<camera']]);
});
