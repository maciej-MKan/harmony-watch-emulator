import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { CompileError } from './compiler/index.js';
import { DEVICES, findDevice, type DeviceProfile } from './devices.js';
import { openPackage, type AppPackage } from './package.js';
import { Session } from './session.js';
import { defaultState, patchState, type WatchState } from './state.js';

export interface ServerOptions {
  port?: number; device?: string; language?: string; heapKb?: number; dataDir?: string; snapshot?: boolean; maps?: string; app?: string;
}
export interface ServerHandle { url: string; open(source: string): Promise<void>; close(): Promise<void> }

const UI = fileURLToPath(new URL('../ui/', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const LOG_LIMIT = 2000;

/** Serwer GUI: tylko 127.0.0.1, dostęp wymaga losowego tokenu, a WebSocket także zgodnego Origin. */
export async function startServer(options: ServerOptions = {}): Promise<ServerHandle> {
  const token = randomBytes(24).toString('base64url');
  const authorized = (req: IncomingMessage) => {
    const given = Buffer.from(new URL(req.url ?? '/', 'http://x').searchParams.get('token') ?? '');
    const want = Buffer.from(token);
    return given.length === want.length && timingSafeEqual(given, want);
  };
  let device: DeviceProfile = findDevice(options.device ?? 'fit3');
  let language = options.language ?? 'en';
  let heapKb = options.heapKb ?? 0;
  let state: WatchState = defaultState();
  let source: string | null = null, app: AppPackage | null = null, session: Session | null = null;
  let watcher: FSWatcher | null = null, watchTimer: NodeJS.Timeout | undefined;
  let status: { kind: 'idle' | 'loading' | 'running' | 'ended' | 'error'; message: string } = { kind: 'idle', message: '' };
  const history: object[] = [];
  const clients = new Set<WebSocket>();

  const broadcast = (m: object) => { const s = JSON.stringify(m); for (const c of clients) c.send(s); };
  const record = (m: object) => {
    const entry = { ...m, time: Date.now() };
    history.push(entry);
    if (history.length > LOG_LIMIT) history.shift();
    broadcast(entry);
  };
  const setStatus = (kind: typeof status.kind, message = '') => { status = { kind, message }; broadcast({ t: 'status', ...status }); };
  const setup = () => ({
    t: 'setup', device, devices: DEVICES, language, heapKb, state, status, source,
    app: app && { bundleName: app.bundleName, name: app.appName, version: app.versionName, api: app.targetApi, kind: app.kind,
      permissions: app.permissions, pages: app.pages, watching: !!app.watchDir,
      icon: app.icon ? `data:image/png;base64,${readFileSync(app.icon).toString('base64')}` : null },
  });
  const sendFrame = (to: Iterable<WebSocket>, f: { x: number; y: number; w: number; h: number; data: Buffer }) => {
    const head = Buffer.alloc(8);
    [f.x, f.y, f.w, f.h].forEach((v, i) => head.writeUInt16LE(v, i * 2));
    const packet = Buffer.concat([head, f.data]);
    // Klient, który nie nadąża, dostanie pełny obraz po opróżnieniu kolejki.
    for (const c of to) if (c.bufferedAmount < 8 * 1024 * 1024) c.send(packet); else lagging.add(c);
  };
  const lagging = new Set<WebSocket>();
  const flushLagging = setInterval(() => {
    for (const c of lagging) {
      if (c.readyState !== WebSocket.OPEN) lagging.delete(c);
      else if (session && c.bufferedAmount === 0) { lagging.delete(c); sendFrame([c], full(session)); }
    }
  }, 100);
  const full = (s: Session) => ({ x: 0, y: 0, w: s.device.width, h: s.device.height, data: s.pixels });

  // Operacje na aplikacji idą po kolei, bo każda zamyka poprzednią sesję.
  let queue: Promise<void> = Promise.resolve();
  const serial = (work: () => Promise<void>) => (queue = queue.then(work).catch((e) => {
    if (e instanceof CompileError) for (const d of e.diagnostics) record({ t: 'log', level: d.level, text: `${d.file}${d.line ? `:${d.line}` : ''}: ${d.message}` });
    else record({ t: 'log', level: 'error', text: (e as Error).message });
    setStatus('error', e instanceof CompileError ? 'Compilation failed' : (e as Error).message);
  }));

  const stopSession = async () => { const old = session; session = null; await old?.stop(); };

  const run = async () => {
    await stopSession();
    if (!app) return;
    const s = new Session(app, { device, language, heapKb, dataDir: options.dataDir, snapshot: options.snapshot, maps: options.maps, state });
    session = s;
    const mine = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { if (session === s) fn(...a); };
    s.on('frame', mine((f) => sendFrame(clients, f)));
    s.on('log', mine((l) => record({ t: 'log', ...l })));
    s.on('engineLog', mine((text: string) => record({ t: 'log', level: 'engine', text })));
    s.on('net', mine((n) => record({ t: 'net', ...n })));
    s.on('peer', mine((p) => record({ t: 'peer', ...p })));
    s.on('notification', mine((n) => record({ t: 'notification', ...n })));
    s.on('vibrate', mine((mode) => record({ t: 'vibrate', mode })));
    s.on('screen', mine((on) => record({ t: 'screen', on })));
    s.on('state', mine((next: WatchState) => { state = next; broadcast({ t: 'state', state }); }));
    s.on('exit', mine((r) => { session = null; setStatus(r.reason === 'crashed' || r.reason === 'fatal' ? 'error' : 'ended', r.message); }));
    setStatus('running');
    broadcast(setup());
  };

  const rebuild = (dir: string) => {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => void serial(async () => {
      if (source !== dir) return;
      const next = await openPackage(dir);
      app?.dispose();
      app = next;
      record({ t: 'log', level: 'system', text: 'Sources changed, app reloaded' });
      await run();
    }), 200);
  };

  const open = (file: string) => serial(async () => {
    setStatus('loading', path.basename(file));
    const next = await openPackage(file).catch((e) => {
      // Projekt z błędem kompilacji też śledzimy, żeby poprawka od razu go uruchomiła.
      if (e instanceof CompileError) { source = path.resolve(file); follow(source, source); }
      throw e;
    });
    await stopSession();
    app?.dispose();
    app = next;
    source = next.source;
    follow(next.watchDir, next.source);
    await run();
  });

  const follow = (dir: string | null, project: string) => {
    watcher?.close();
    watcher = null;
    if (!dir) return;
    watcher = watch(dir, { recursive: true }, (_, name) => {
      if (!name || !/(^|\/)(node_modules|build|\.git|\.hvigor)\//.test(name)) rebuild(project);
    });
    watcher.on('error', () => { /* skasowany katalog: zostaje ostatnia działająca wersja */ });
  };

  const commands: Record<string, (m: any, ws: WebSocket) => unknown> = {
    touch: (m) => session?.touch(m.x, m.y, m.down === true),
    crown: (m) => session?.crown(m.delta),
    key: (m) => session?.key(m.code, m.down === true),
    back: () => session?.back(),
    hide: () => session?.hide(),
    show: () => session?.show(),
    open: (m) => open(String(m.path)),
    restart: () => serial(run),
    stop: () => serial(stopSession).then(() => setStatus('ended', 'Stopped')),
    device: (m) => { device = findDevice(String(m.id)); return serial(run).then(() => broadcast(setup())); },
    language: (m) => { if (!/^[a-z]{2,3}([-_][A-Z]{2})?$/.test(m.value)) return; language = m.value; return serial(run).then(() => broadcast(setup())); },
    heap: (m) => { heapKb = Math.min(512, Math.max(0, Number(m.kb) || 0)); return serial(run).then(() => broadcast(setup())); },
    state: (m) => {
      if (session) session.setState(m.patch);
      else { state = patchState(state, m.patch); broadcast({ t: 'state', state }); }
    },
    phone: (m) => { if (session) { session.sendFromPhone(String(m.text)); record({ t: 'peer', op: 'fromPhone', body: String(m.text) }); } },
    clearData: () => serial(async () => { session?.clearData(); await run(); }),
    clearLog: () => { history.length = 0; },
    inspect: async (_, ws) => {
      if (!session) return;
      const [tree, heap] = await Promise.all([session.tree(), session.heap()]);
      ws.send(JSON.stringify({ t: 'inspect', tree, heap, storage: session.storage.all() }));
    },
    eval: async (m) => {
      if (!session) return;
      record({ t: 'log', level: 'input', text: String(m.code) });
      record({ t: 'log', level: 'output', text: await session.eval(String(m.code)) });
    },
  };

  // Plik z przeglądarki nie ma ścieżki, więc zapisujemy jego kopię.
  let uploads: string | null = null;
  const receive = async (req: IncomingMessage, name: string): Promise<string> => {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > 128 * 1024 * 1024) throw new Error('The file is too large');
      chunks.push(chunk);
    }
    uploads ??= mkdtempSync(path.join(tmpdir(), 'hwemu-upload-'));
    const file = path.join(uploads, name.startsWith('.') ? 'app.hap' : name);
    writeFileSync(file, Buffer.concat(chunks));
    return file;
  };

  const http = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const deny = (code: number) => { res.writeHead(code).end(); };
    if (!hostOk(req)) return deny(403);
    if (url.pathname === '/screenshot.png') {
      if (!authorized(req)) return deny(403);
      if (!session) return deny(404);
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(session.screenshot());
      return;
    }
    if (url.pathname === '/upload' && req.method === 'POST') {
      if (!authorized(req) || req.headers.origin !== `http://127.0.0.1:${port}`) return deny(403);
      receive(req, path.basename(url.searchParams.get('name') ?? 'app.hap')).then(
        (saved) => { res.writeHead(204).end(); void open(saved); }, (e) => { res.writeHead(400).end((e as Error).message); });
      return;
    }
    const file = path.join(UI, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
    if (req.method !== 'GET' || !file.startsWith(UI)) return deny(404);
    try {
      const body = readFileSync(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store',
        'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'" }).end(body);
    } catch { deny(404); }
  });
  let port = 0;
  // Sprawdzenie Host chroni przed DNS rebinding.
  const hostOk = (req: IncomingMessage) => req.headers.host === `127.0.0.1:${port}`;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  http.on('upgrade', (req, socket, head) => {
    if (!hostOk(req) || req.headers.origin !== `http://127.0.0.1:${port}` || !authorized(req)) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      ws.on('close', () => clients.delete(ws));
      ws.on('error', () => ws.terminate());
      ws.on('message', async (raw) => {
        try {
          const m = JSON.parse(String(raw));
          if (Object.hasOwn(commands, m.t)) await commands[m.t](m, ws);
        } catch (e) {
          record({ t: 'log', level: 'error', text: (e as Error).message });
        }
      });
      ws.send(JSON.stringify(setup()));
      ws.send(JSON.stringify({ t: 'history', entries: history }));
      if (session) sendFrame([ws], full(session));
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  port = (http.address() as { port: number }).port;
  if (options.app) void open(options.app);
  return {
    url: `http://127.0.0.1:${port}/?token=${token}`,
    open,
    close: async () => {
      clearInterval(flushLagging);
      clearTimeout(watchTimer);
      watcher?.close();
      await queue;
      await stopSession();
      app?.dispose();
      if (uploads) rmSync(uploads, { recursive: true, force: true });
      for (const c of clients) c.terminate();
      await new Promise((r) => { http.close(r); http.closeAllConnections(); });
    },
  };
}
