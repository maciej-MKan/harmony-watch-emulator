import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type { DeviceProfile } from './devices.js';
import { Engine, engineDir, type Message } from './engine.js';
import type { AppPackage } from './package.js';
import { encodePng } from './png.js';
import { Network, type NetLog } from './services/network.js';
import { cipher } from './services/cipher.js';
import { CryptoFramework, Huks, WebSockets } from './services/ohos.js';
import { AppFiles, invalid, KeyValueStore, ServiceError } from './services/storage.js';
import { defaultState, patchState, type WatchState } from './state.js';

export interface SessionOptions {
  device: DeviceProfile;
  language?: string;
  region?: string;
  heapKb?: number;
  dataDir?: string;
  page?: string;
  state?: WatchState;
  /** Uruchamia skompilowane migawki .bc zamiast .js, jak zegarek. */
  snapshot?: boolean;
  /** Katalog z plikami .js.map w układzie paczki, gdy nie ma ich w niej samej. */
  maps?: string;
}
export interface ViewNode {
  type: string; id?: string; text?: string; value?: number;
  rect: [number, number, number, number]; visible: boolean; touchable: boolean; children?: ViewNode[];
}
export type Level = 'debug' | 'info' | 'warn' | 'error' | 'log' | 'system';
export type LaunchResult = { reason: 'terminated' | 'stopped' | 'crashed' | 'fatal'; message: string };

const LEVELS: Record<string, Level> = { debug: 'debug', info: 'info', warn: 'warn', error: 'error', log: 'log' };

export function defaultDataDir(): string {
  return path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local/share'), 'hwemu/apps');
}

const DEFAULT_REGION: Record<string, string> = { pl: 'PL', en: 'US', zh: 'CN', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', ja: 'JP', ko: 'KR' };
export const KEYS = { up: 0, down: 1, power: 116 } as const;

/**
 * Uruchomiona aplikacja: silnik, usługi systemowe i ostatni obraz.
 * Zdarzenia: frame({x,y,w,h,data}), log({level,text}), net(NetLog), notification, vibrate, peer, state, screen, exit(LaunchResult).
 */
export class Session extends EventEmitter {
  readonly pixels: Buffer;
  readonly device: DeviceProfile;
  readonly storage: KeyValueStore;
  readonly files: AppFiles;
  state: WatchState;
  frames = 0;
  result: LaunchResult | null = null;
  private readonly engine: Engine;
  private readonly network: Network;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly listening = new Set<string>();
  private scan: NodeJS.Timeout | undefined;
  private readonly crypto = new CryptoFramework();
  private readonly huks: Huks;
  private readonly sockets: WebSockets;
  private stopping = false;
  private lastFrame = 0;
  private stderr = '';
  private thrown = '';
  private flushTimer: NodeJS.Timeout | undefined;
  private readonly traces = new Map<string, TraceMap | null>();
  private readonly locale: { language: string; region: string };

  constructor(readonly app: AppPackage, readonly options: SessionOptions) {
    super();
    this.device = options.device;
    this.state = options.state ?? defaultState();
    const [language, region] = (options.language ?? 'en').split(/[-_]/);
    this.locale = { language, region: options.region ?? region ?? DEFAULT_REGION[language] ?? language.toUpperCase() };
    if (!/^[\w.-]+$/.test(app.bundleName) || app.bundleName.startsWith('.')) throw new Error(`Invalid bundle name "${app.bundleName}"`);
    const data = path.join(options.dataDir ?? defaultDataDir(), app.bundleName);
    this.storage = new KeyValueStore(data);
    this.files = new AppFiles(path.join(data, 'files'));
    this.network = new Network(() => this.state, (e: NetLog) => this.emit('net', e), (uri) => this.files.resolve(uri));
    this.huks = new Huks(data);
    this.sockets = new WebSockets(() => this.state.network !== 'none', (name, event) => { if (!this.stopping) this.engine.send({ t: 'event', name, data: event }); });
    this.pixels = Buffer.alloc(this.device.width * this.device.height * 4);

    const dir = engineDir();
    this.engine = new Engine(dir);
    this.engine.on('message', (m: Message) => this.receive(m));
    this.engine.on('image', (f: { x: number; y: number; w: number; h: number; data: Buffer }) => {
      for (let row = 0; row < f.h; row++) {
        f.data.copy(this.pixels, ((f.y + row) * this.device.width + f.x) * 4, row * f.w * 4, (row + 1) * f.w * 4);
      }
      this.frames++;
      this.lastFrame = Date.now();
      this.engine.send({ t: 'ack' });
      this.emit('frame', f);
    });
    this.engine.on('stderr', (s: string) => this.readStderr(s));
    this.engine.on('exit', (code: number | null, signal: string | null, failure: Error | null) => this.finish(code, signal, failure));

    const asset = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/^\s*\/\*.*?\*\/\s*/s, '');
    const prelude = asset('./prelude.js').replace(/^.*\/\/# @ohos.*$/m, () => this.ohosModules(asset('./prelude-ohos.js')));
    const config = { locale: { language, countryOrRegion: this.locale.region, dir: ['ar', 'fa', 'he', 'ur'].includes(language) ? 'rtl' : 'ltr' },
      screen: { width: this.device.width, height: this.device.height, round: this.device.shape === 'circle', density: this.device.ppi / 160 } };
    // Silnik otwiera zawsze pages/index/index, o ile nie dostanie innej strony.
    const first = app.pages[0] ?? 'pages/index/index';
    const page = options.page ?? (first === 'pages/index/index' ? '' : first);
    this.engine.send({
      t: 'launch', width: this.device.width, height: this.device.height, shape: this.device.shape, heapKb: options.heapKb ?? 0,
      fontDir: `${path.join(dir, 'fonts')}/`, language, region: this.locale.region, deviceType: 'liteWearable',
      appPath: app.appPath, bundleName: app.bundleName, page, dataRoot: data,
      prelude: `this.__hwemuConfig=${JSON.stringify(config)};\n${prelude}`,
      compatibleApi: app.compatibleApi, targetApi: app.targetApi, snapshot: options.snapshot === true,
      columns: this.hasColumns(),
    });
    setImmediate(() => {
      if (!options.page && page) this.log('warn', `The first page is ${first}; watches expect pages/index/index`);
      for (const d of app.diagnostics) this.log(d.level, `${d.file}${d.line ? `:${d.line}` : ''}: ${d.message}`);
    });
  }

  private log(level: Level, text: string): void { this.emit('log', { level, text }); }

  /** Wybiera części prelude-ohos.js, do których odwołuje się kod paczki. */
  private ohosModules(source: string): string {
    const code = ['app', ...this.app.pages].flatMap((p) => ['.js', '.bc'].map((ext) => path.join(this.app.appPath, p + ext)))
      .filter((f) => existsSync(f)).map((f) => readFileSync(f, 'latin1')).join('\n');
    const [common, ...parts] = source.split(/^\/\/# /m).filter((p) => p.trim()).map((p) => [p.slice(0, p.indexOf('\n')).trim(), p.slice(p.indexOf('\n'))]);
    const used = parts.filter(([name]) => code.includes(`ohos.${name}`));
    return used.length ? [common, ...used].map((p) => p[1]).join('') : '';
  }
  private mapFile(file: string): string | undefined {
    return [this.options.maps, this.app.appPath].map((dir) => dir && path.join(dir, `${file}.map`)).find((f) => f && existsSync(f));
  }
  /** Silnik dokłada kolumny kosztem pamięci JS i mieści wtedy tylko 4095 wierszy, więc włączamy je tylko dla kodu z mapami. */
  private hasColumns(): boolean {
    const files = ['app', ...this.app.pages].map((p) => `${p}.js`).filter((f) => existsSync(path.join(this.app.appPath, f)));
    return files.some((f) => this.mapFile(f)) && files.every((f) => readFileSync(path.join(this.app.appPath, f), 'utf8').split('\n').length < 4096);
  }
  private original(file: string, line: number, column: number): string | null {
    if (!this.traces.has(file)) {
      const map = this.mapFile(file);
      this.traces.set(file, map ? new TraceMap(readFileSync(map, 'utf8')) : null);
    }
    const trace = this.traces.get(file);
    const at = trace && originalPositionFor(trace, { line, column: Math.max(0, column - 1) });
    // Nazwy z webpacka mają przedrostek z położeniem projektu i dopisek ?entry.
    return at?.source ? `${at.source.replace(/^.*?\/js\/[^/]+\//, '').replace(/^webpack:\/+|\?.*$/g, '')}:${at.line}` : null;
  }

  /** Zamienia miejsce w skompilowanym pliku na plik i wiersz źródła, jeśli znamy mapę. */
  private locate(text: string): string {
    return text.replaceAll(`${this.app.appPath}/`, '').replace(/([\w./-]+\.js):(\d+)(?::(\d+))?/g, (all, file: string, line: string, column = '1') => {
      const original = this.original(file, Number(line), Number(column));
      if (original) return original;
      const map = path.join(this.app.appPath, `${file}.lines`);
      if (!existsSync(map)) return all;
      const start = (JSON.parse(readFileSync(map, 'utf8')) as [number, string][]).filter((s) => s[0] <= Number(line)).at(-1);
      return start?.[1] ? `${start[1]}:${Number(line) - start[0] + 1}` : `${file.replace(/js$/, 'hml')}`;
    });
  }

  private flushThrown(): void {
    clearTimeout(this.flushTimer);
    if (this.thrown) this.log('error', this.thrown);
    this.thrown = '';
  }

  private readStderr(chunk: string): void {
    this.stderr = (this.stderr + chunk).slice(-16_384);
    const lines = this.stderr.split('\n');
    this.stderr = lines.pop()!;
    // Szum upstreamu: brakujące app.js.map i ponowne Show nie mówią nic o aplikacji.
    for (const line of lines) {
      const said = /^\[Console (\w+)\] (.*)/.exec(line);
      if (said) this.log(LEVELS[said[1].toLowerCase()] ?? 'log', said[2]);
      // Podczas zamykania upstream zgłasza jeszcze raz ten sam błąd z nieudanego startu.
      if (this.stopping) continue;
      const thrown = /^\[JS Exception\]: (.*)/.exec(line);
      if (thrown) {
        this.flushThrown();
        this.thrown = this.locate(thrown[1]);
      }
      const frame = this.thrown && /\]: ?\d+: (.*?)\(\), (.*)/.exec(line);
      const at = frame && this.locate(frame[2]);
      // Ramki bez pliku źródłowego to opakowanie dodane przez kompilator i preludium.
      if (at && !/^$|^undefined|\.hml$|^webpack\//.test(at)) this.thrown += `\n    at ${frame[1] === '<GLOBAL>' ? '' : `${frame[1]} `}(${at})`;
      // Stos przychodzi w kolejnych wierszach, czasem w osobnym odczycie.
      if (thrown || frame) {
        clearTimeout(this.flushTimer);
        this.flushTimer = setTimeout(() => this.flushThrown(), 30);
      }
    }
    for (const line of lines) if (line.trim() && !/^\[Console |current state\(2\)|\.map\]/.test(line)) this.emit('engineLog', line);
  }

  private finish(code: number | null, signal: string | null, failure: Error | null): void {
    this.flushThrown();
    for (const t of this.timers.values()) clearInterval(t);
    this.timers.clear();
    clearInterval(this.scan);
    this.network.abort();
    this.sockets.abort();
    if (!this.result) {
      this.result = this.stopping || (code === 0 && !signal) ? { reason: 'stopped', message: 'Stopped' }
        : code === 10 ? { reason: 'fatal', message: 'JavaScript heap limit exceeded (JS_HEAP_OOM)' } // kod JerryScript
        : { reason: 'crashed', message: failure ? `Cannot start the engine: ${failure.message}` : `The engine crashed (${signal ?? `exit code ${code}`})` };
    }
    this.emit('exit', this.result);
  }

  private receive(m: Message): void {
    switch (m.t) {
      case 'log': this.log(['debug', 'info', 'warn', 'error'].includes(m.level) ? m.level : m.level === 'fatal' ? 'error' : 'log', m.text); break;
      case 'call': void this.handleCall(m); break;
      case 'peer': this.handlePeer(m); break;
      case 'screenOn': this.emit('screen', m.value === 'on'); break;
      case 'terminated': this.result = { reason: 'terminated', message: 'The app closed itself' }; break;
      case 'fatal':
        this.result = { reason: 'fatal', message: `${m.message} (${m.code})` };
        this.log('error', this.result.message);
        break;
      case 'launched': this.emit('launched'); break;
    }
  }

  private async handleCall(m: Message): Promise<void> {
    const reply: Message = { t: 'ret', id: m.id, ok: true };
    try {
      const data = await this.service(m.name, m.args ?? {});
      if (data !== undefined) reply.data = data;
    } catch (e) {
      reply.ok = false;
      reply.data = (e as Error).message;
      reply.code = e instanceof ServiceError ? e.code : 200;
      if (!(e instanceof ServiceError)) this.log('system', `${m.name}: ${(e as Error).stack}`);
    }
    this.engine.send(reply);
  }

  private service(name: string, o: Record<string, any>): unknown {
    const s = this.state, [module, method] = name.split('.', 2);
    if (module === 'file') return this.files.call(method, o);
    if (module === 'cipher') return cipher(method, o);
    if (module === 'crypto') return this.crypto.call(method, o);
    if (module === 'huks') return this.huks.call(method, o);
    if (module === 'webSocket') return this.sockets.call(method, o);
    switch (name) {
      case 'battery.getStatus': return { charging: s.charging, level: s.battery / 100 };
      case 'brightness.getValue': return { value: s.brightness };
      case 'brightness.setValue': {
        const value = Number(o.value);
        if (!Number.isFinite(value)) throw invalid();
        this.setState({ brightness: Math.min(255, Math.max(1, Math.round(value))) });
        return undefined;
      }
      case 'brightness.getMode': return { mode: s.brightnessMode };
      case 'brightness.setMode':
        if (o.mode !== 0 && o.mode !== 1) throw invalid();
        this.setState({ brightnessMode: o.mode });
        return undefined;
      case 'brightness.setKeepScreenOn': this.emit('screen', o.keepScreenOn === true); return undefined;
      case 'device.getInfo': {
        const { info } = this.device;
        return { product: info?.product ?? this.device.id, model: info?.model ?? this.device.name, brand: info?.brand ?? 'HUAWEI', manufacturer: 'HUAWEI',
          region: info?.region ?? this.locale.region, language: this.locale.language, deviceType: 'liteWearable', apiVersion: info?.apiVersion ?? this.app.targetApi,
          windowWidth: this.device.width, windowHeight: this.device.height, screenDensity: info?.screenDensity ?? this.device.ppi / 160, screenShape: this.device.shape };
      }
      case 'fetch.fetch': return this.network.fetch(o);
      case 'http.request': return this.network.http(o);
      case 'http.destroy': this.network.destroyHttp(o.id); return undefined;
      case 'screenLock.isScreenLocked': case 'screenLock.isSecureMode': return false;
      case 'screenLock.unlockScreen': return undefined;
      case 'request.upload': return this.network.upload(o);
      case 'request.download': return this.network.download(o);
      case 'request.onDownloadComplete': return this.network.onDownloadComplete(o);
      case 'network.getType': return this.eventData('network');
      case 'geolocation.getLocation':
        if (!s.locationEnabled) throw new ServiceError(602, 'location service is disabled');
        return this.eventData('location');
      case 'geolocation.getLocationType': return { types: ['gps'] };
      case 'sensor.getOnBodyState': return { value: s.onBody };
      case 'storage.get': return this.storage.get(o.key, o.default);
      case 'storage.set': return this.storage.set(o.key, o.value);
      case 'storage.delete': return this.storage.delete(o.key);
      case 'storage.clear': return this.storage.clear();
      case 'vibrator.vibrate':
        if (o.mode !== undefined && o.mode !== 'long' && o.mode !== 'short') throw invalid();
        this.emit('vibrate', o.mode ?? 'long');
        return undefined;
      case 'notification.show': this.emit('notification', { title: String(o.contentTitle ?? ''), text: String(o.contentText ?? '') }); return undefined;
      case 'package.hasInstalled': return { result: o.bundleName === this.app.bundleName };
      case 'bluetooth.startBLEScan': {
        const found = () => { if (this.listening.has('bleFound')) this.push('bleFound'); };
        clearInterval(this.scan);
        this.scan = setInterval(found, Math.max(100, Number(o.interval) || 1000));
        setImmediate(found);
        return undefined;
      }
      case 'bluetooth.stopBLEScan': clearInterval(this.scan); this.scan = undefined; return undefined;
      case 'events.on': this.listen(String(o.event), o.interval); return undefined;
      case 'events.off': this.unlisten(String(o.event)); return undefined;
      default: throw new ServiceError(200, `${name} is not emulated`);
    }
  }

  private eventData(name: string): object | null {
    const s = this.state;
    switch (name) {
      case 'accelerometer': return s.accelerometer;
      case 'gyroscope': return s.gyroscope;
      case 'deviceOrientation': return s.orientation;
      case 'compass': return { direction: s.compass };
      case 'proximity': return { distance: s.proximity };
      case 'light': return { intensity: s.light };
      case 'stepCounter': return { steps: s.steps };
      case 'barometer': return { pressure: s.barometer };
      case 'heartRate': return { heartRate: s.onBody ? s.heartRate : 0 };
      case 'onBodyState': return { value: s.onBody };
      case 'location': return { ...s.location, time: Date.now() };
      case 'bleFound': return { devices: s.bleDevices };
      case 'network': return { type: s.network, metered: s.network === '4g' };
      default: return null;
    }
  }

  private push(name: string): void {
    if (name === 'location' && !this.state.locationEnabled) {
      this.engine.send({ t: 'event', name, ok: false, data: 'location service is disabled', code: 602 });
      return;
    }
    this.engine.send({ t: 'event', name, data: this.eventData(name) });
  }

  private listen(name: string, interval: unknown): void {
    if (!this.eventData(name)) throw invalid();
    this.unlisten(name);
    this.listening.add(name);
    // Urządzenia Bluetooth zgłasza dopiero skanowanie.
    if (name === 'bleFound') return;
    this.push(name);
    const periods: Record<string, number> = { game: 20, ui: 60, normal: 200 };
    const continuous = ['accelerometer', 'gyroscope', 'deviceOrientation'].includes(name);
    const period = continuous ? periods[String(interval)] ?? 200 : ['network', 'onBodyState', 'stepCounter'].includes(name) ? 0 : 1000;
    if (period) this.timers.set(name, setInterval(() => this.push(name), period));
  }

  private unlisten(name: string): void {
    clearInterval(this.timers.get(name));
    this.timers.delete(name);
    this.listening.delete(name);
  }

  /** Zmienia stan zegarka i od razu powiadamia subskrybentów. */
  setState(patch: unknown): void {
    const before = [...this.listening].map((n) => JSON.stringify({ ...this.eventData(n), time: 0 }));
    this.state = patchState(this.state, patch);
    [...this.listening].forEach((n, i) => {
      if (n !== 'bleFound' && JSON.stringify({ ...this.eventData(n), time: 0 }) !== before[i]) this.push(n);
    });
    this.emit('state', this.state);
  }

  /** Wiadomości aplikacja ↔ telefon (FeatureAbility.sendMsg, subscribeMsg, detect). */
  private handlePeer(m: Message): void {
    if (m.op === 'subscribe' || m.op === 'unsubscribe') { this.emit('peer', { op: m.op }); return; }
    if (this.state.phone && m.op === 'send') this.emit('peer', { op: 'message', target: m.target, body: m.body });
    this.engine.send(this.state.phone ? { t: 'ret', id: m.id, ok: true, code: 0, data: 'success' }
      : { t: 'ret', id: m.id, ok: false, code: 200, data: 'the phone is not connected' });
  }
  sendFromPhone(message: string): void { this.engine.send({ t: 'peerMessage', bundle: this.app.bundleName, message }); }

  touch(x: number, y: number, down: boolean): void { this.engine.send({ t: 'touch', x: Math.round(x), y: Math.round(y), down }); }
  crown(delta: number): void { this.engine.send({ t: 'crown', delta: Math.round(delta) }); }
  key(code: number, down: boolean): void { this.engine.send({ t: 'key', code, down }); }
  back(): void { this.engine.send({ t: 'back' }); }
  show(): void { this.engine.send({ t: 'show' }); }
  hide(): void { this.engine.send({ t: 'hide' }); }
  redraw(): void { this.engine.send({ t: 'redraw' }); }

  tree(): Promise<ViewNode> { return this.engine.query({ t: 'tree' }); }
  heap(): Promise<{ size: number; used: number; peak: number }> { return this.engine.query({ t: 'heap' }); }
  eval(code: string): Promise<string> { return this.engine.query({ t: 'eval', code }); }
  screenshot(corners = true): Buffer { return encodePng(this.pixels, this.device.width, this.device.height, corners ? this.device.corner : 0); }

  async tap(x: number, y: number, holdMs = 60): Promise<void> {
    this.touch(x, y, true);
    await sleep(holdMs);
    this.touch(x, y, false);
    await sleep(60);
  }
  async swipe(x1: number, y1: number, x2: number, y2: number, ms = 200): Promise<void> {
    const steps = Math.max(4, Math.round(ms / 16));
    for (let i = 0; i <= steps; i++) {
      this.touch(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, true);
      await sleep(ms / steps);
    }
    this.touch(x2, y2, false);
    await sleep(60);
  }

  /** Czeka na widoczny widok z danym tekstem albo `#id`. */
  async find(selector: string, timeoutMs = 5000): Promise<ViewNode> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const hit = search(await this.tree(), selector, [0, 0, this.device.width, this.device.height]);
      if (hit) return hit;
      if (Date.now() > end) throw new Error(`No visible view matches "${selector}"`);
      await sleep(50);
    }
  }
  async tapOn(selector: string, holdMs?: number): Promise<void> {
    const [x, y, w, h] = (await this.find(selector)).rect;
    await this.tap(x + w / 2, y + h / 2, holdMs);
  }

  /** Czeka, aż obraz przestanie się zmieniać. Animowana aplikacja nigdy się nie uspokoi, stąd limit. */
  async settle(quietMs = 250, maxMs = 3000): Promise<void> {
    const end = Date.now() + maxMs;
    while (!this.engine.exited && Date.now() < end && (!this.frames || Date.now() - this.lastFrame < quietMs)) await sleep(20);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.engine.stop();
  }
  clearData(): void {
    this.storage.clear();
    this.huks.clear();
    const root = this.files.resolve('internal://app');
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Rect = ViewNode['rect'];

/** Widok pasujący do selektora, z prostokątem przyciętym do części widocznej na ekranie. */
function search(node: ViewNode, selector: string, clip: Rect): ViewNode | null {
  const x = Math.max(clip[0], node.rect[0]), y = Math.max(clip[1], node.rect[1]);
  const w = Math.min(clip[0] + clip[2], node.rect[0] + node.rect[2]) - x, h = Math.min(clip[1] + clip[3], node.rect[1] + node.rect[3]) - y;
  if (!node.visible || w <= 0 || h <= 0) return null;
  const rect: Rect = [x, y, w, h];
  if (selector.startsWith('#') ? node.id === selector.slice(1) : node.text === selector) return { ...node, rect };
  for (const child of node.children ?? []) {
    const hit = search(child, selector, rect);
    if (hit) return hit;
  }
  return null;
}
