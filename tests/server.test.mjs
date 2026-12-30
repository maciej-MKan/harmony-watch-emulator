import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { startServer } from '../dist/index.js';
import { project, tempDir } from './helpers.mjs';

const connect = (url, origin) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url.replace('http', 'ws'), { origin });
  const messages = [];
  ws.on('message', (d, binary) => { if (!binary) messages.push(JSON.parse(d)); });
  ws.on('open', () => resolve({ ws, messages, send: (m) => ws.send(JSON.stringify(m)),
    async until(match, ms = 5000) {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) { const m = messages.find(match); if (m) return m; }
      throw new Error(`no message: ${match}\n${JSON.stringify(messages.map((m) => ({ ...m, devices: undefined })).slice(-5))}`);
    } }));
  ws.on('error', reject);
});

test('serwer wymaga tokenu, Origin i Host', async (t) => {
  const server = await startServer({ dataDir: tempDir(t) });
  t.after(() => server.close());
  const { origin, port } = new URL(server.url);
  await assert.rejects(connect(`${origin}/`, origin));
  await assert.rejects(connect(server.url, 'http://evil.example'));
  await assert.rejects(connect(server.url, undefined));
  (await connect(server.url, origin)).ws.close();
  const status = await new Promise((r) => get({ host: '127.0.0.1', port, headers: { host: 'evil.example' } }, (res) => { res.resume(); r(res.statusCode); }));
  assert.equal(status, 403);
  assert.equal((await fetch(`${origin}/screenshot.png`)).status, 403);
  assert.equal((await fetch(`${origin}/upload?name=x`, { method: 'POST', body: 'x' })).status, 403);
  assert.equal((await fetch(`${origin}/%2e%2e/package.json`)).status, 404);
  assert.equal((await fetch(`${origin}/`)).status, 200);
});

test('zmiana źródeł przeładowuje aplikację, a błąd kompilacji daje się naprawić', { timeout: 30_000 }, async (t) => {
  const dir = project(tempDir(t), { hml: '<div><text>one</text></div>' });
  const server = await startServer({ dataDir: tempDir(t), app: dir });
  t.after(() => server.close());
  const c = await connect(server.url, new URL(server.url).origin);
  const visible = async (text) => {
    for (let i = 0; i < 60; i++) {
      c.send({ t: 'inspect' });
      await new Promise((r) => setTimeout(r, 80));
      if (JSON.stringify(c.messages.findLast((m) => m.t === 'inspect')?.tree ?? '').includes(`"${text}"`)) return;
    }
    throw new Error(`"${text}" is not visible`);
  };
  await visible('one');
  const page = path.join(dir, 'entry/src/main/js/MainAbility/pages/index/index.hml');
  writeFileSync(page, '<div><text>{{ a + }}</text></div>');
  await c.until((m) => m.t === 'status' && m.kind === 'error' && m.message === 'Compilation failed');
  writeFileSync(page, '<div><text>two</text></div>');
  await visible('two');
  assert.ok(existsSync(page) && readFileSync(page));
  c.send({ t: 'device', id: '__proto__' });
  await c.until((m) => m.t === 'log' && /Unknown device/.test(m.text));
  c.ws.close();
});
