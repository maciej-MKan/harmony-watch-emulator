// Measures how a real watch behaves, so that the emulator can copy it.
import device from '@system.device';
import fetch from '@system.fetch';
import file from '@system.file';
import router from '@system.router';
import sensor from '@system.sensor';
import storage from '@system.storage';

const HOST = 'https://example.com/';
const text = (length) => new Array(length + 1).join('a');

export default {
  data: { status: 'Running…', lines: [] },

  onInit() {
    this.alive = true;
    this.steps = [this.lastMemory, this.info, this.features, this.timers, this.storageLimits, this.fileLimits, this.sensors, this.badRequests, this.gaps];
    this.next();
  },
  onDestroy() {
    this.alive = false;
    try { sensor.unsubscribeAccelerometer(); } catch (e) { /* not available */ }
  },

  add(line) {
    const rows = [];
    for (let i = 0; i < line.length; i += 28) rows.push({ text: (i ? '   ' : '') + line.slice(i, i + 28) });
    this.lines = this.lines.concat(rows);
  },
  next() {
    if (!this.alive) return;
    const step = this.steps.shift();
    if (!step) { this.status = 'Done'; return; }
    this.status = 'Left: ' + (this.steps.length + 1);
    try { step.call(this); } catch (e) { this.add('ERR ' + e); this.next(); }
  },

  /* The memory test ends with the app being closed, so its result is shown on the next start. */
  lastMemory() {
    storage.get({ key: 'heap', default: '-', success: (v) => this.add('Heap reached: ' + v + ' KB'), fail: (d, c) => this.add('Heap: fail ' + c), complete: () => this.next() });
  },
  info() {
    device.getInfo({
      success: (d) => { for (const k in d) this.add(k + ': ' + d[k]); },
      fail: (d, c) => this.add('getInfo: fail ' + c),
      complete: () => this.next(),
    });
  },
  features() {
    const missing = [], g = { RegExp: typeof RegExp, Promise: typeof Promise, Proxy: typeof Proxy, Symbol: typeof Symbol, Map: typeof Map,
      WeakMap: typeof WeakMap, Reflect: typeof Reflect, DataView: typeof DataView, Uint8Array: typeof Uint8Array,
      padStart: typeof ''.padStart, includes: typeof [].includes, entries: typeof Object.entries };
    for (const k in g) if (g[k] === 'undefined') missing.push(k);
    this.add('Missing: ' + (missing.join(' ') || 'nothing'));
    this.add('Decimals: ' + (0.1 + 0.2) + ' ' + parseFloat('4.35') * 100);
    this.next();
  },
  timers() {
    let n = 0;
    const start = Date.now(), id = setInterval(() => { n++; }, 10);
    setTimeout(() => {
      clearInterval(id);
      this.add('10 ms timer: ' + n + ' in ' + (Date.now() - start) + ' ms');
      this.next();
    }, 1000);
  },
  storageLimits() {
    const out = [], sizes = [[8, 128], [8, 129], [32, 1], [33, 1], [8, 1024]];
    const run = () => {
      const size = sizes.shift();
      if (!size) { this.add('Storage: ' + out.join(' ')); this.next(); return; }
      const key = text(size[0]);
      storage.set({ key, value: text(size[1]), success: () => out.push(size.join('/') + ':ok'), fail: (d, c) => out.push(size.join('/') + ':' + c),
        complete: () => storage.delete({ key, complete: run }) });
    };
    run();
  },
  fileLimits() {
    const out = [], sizes = [4096, 4097, 8192], uri = 'internal://app/probe.txt';
    const run = () => {
      const size = sizes.shift();
      if (!size) { file.delete({ uri, complete: () => { this.add('File: ' + out.join(' ')); this.next(); } }); return; }
      file.writeText({ uri, text: text(size), fail: (d, c) => { out.push('w' + size + ':' + c); run(); },
        success: () => file.readText({ uri, success: (d) => out.push(size + ':' + d.text.length), fail: (d, c) => out.push('r' + size + ':' + c), complete: run }) });
    };
    run();
  },
  sensors() {
    const kinds = ['game', 'ui', 'normal'], out = [];
    const run = () => {
      const interval = kinds.shift();
      if (!interval) { this.add('Accel per 3 s: ' + out.join(' ')); this.next(); return; }
      let n = 0, failed = null;
      sensor.subscribeAccelerometer({ interval, success: () => { n++; }, fail: (d, c) => { failed = c; } });
      setTimeout(() => {
        sensor.unsubscribeAccelerometer();
        out.push(interval + ':' + (failed === null ? n : 'fail ' + failed));
        run();
      }, 3000);
    };
    run();
  },
  ask(url, done) {
    const start = Date.now();
    fetch.fetch({ url, success: (r) => done('ok ' + r.code, start), fail: (d, c) => done('fail ' + c + ' ' + String(d).slice(0, 30), start) });
  },
  badRequests() {
    const urls = ['https://no-such-host.invalid/', 'http://127.0.0.1:9999/', 'nonsense'];
    const run = () => {
      const url = urls.shift();
      if (!url) { this.next(); return; }
      this.ask(url, (result, start) => { this.add(url.slice(0, 14) + ' ' + result + ' ' + (Date.now() - start) + ' ms'); setTimeout(run, 2000); });
    };
    run();
  },
  /* How soon after one request ends the next one is accepted. */
  gaps() {
    const gaps = [2000, 1000, 500, 200, 100, 0];
    const run = () => {
      const gap = gaps.shift();
      if (gap === undefined) { this.next(); return; }
      setTimeout(() => this.ask(HOST, (result, start) => { this.add('gap ' + gap + ': ' + result + ' ' + (Date.now() - start) + ' ms'); run(); }), gap);
    };
    run();
  },

  /* Takes memory until the system closes the app. Every step is saved first. */
  memory() {
    const kept = [];
    this.steps = [];
    const grow = () => {
      const kb = kept.length * 4;
      this.status = kb + ' KB';
      storage.set({ key: 'heap', value: String(kb), complete: () => { kept.push(new Uint8Array(4096)); setTimeout(grow, 20); } });
    };
    grow();
  },
  metrics() { router.replace({ uri: 'pages/metrics/metrics' }); },
};
