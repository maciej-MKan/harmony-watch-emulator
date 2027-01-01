// Measures how a real watch behaves, so that the emulator can copy it.
import device from '@system.device';
import fetch from '@system.fetch';
import file from '@system.file';
import router from '@system.router';
import sensor from '@system.sensor';
import storage from '@system.storage';

/* Servers that differ in certificate issuer, and one without encryption. */
const HOSTS = ['https://ntfy.sh/v1/health', 'https://www.cloudflare.com/cdn-cgi/trace', 'https://example.com/', 'http://example.com/'];
const text = (length) => new Array(length + 1).join('a');

export default {
  data: { status: 'Running…', lines: [] },

  onInit() {
    this.alive = true;
    this.steps = [this.lastMemory, this.info, this.features, this.timers, this.storageLimits, this.onlyComplete, this.fileLimits, this.sensors, this.badRequests, this.hosts, this.gaps];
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
  /* Each step gets a function that starts the next one. It works once, and by itself after four minutes. */
  next() {
    if (!this.alive) return;
    const step = this.steps.shift();
    if (!step) { this.status = 'Done'; return; }
    const left = this.steps.length + 1;
    this.status = 'Left: ' + left;
    let used = false, timer = null;
    const done = () => { if (used) return; used = true; clearTimeout(timer); this.next(); };
    timer = setTimeout(() => { if (!used && this.alive) this.add('Step ' + left + ' stopped'); done(); }, 240000);
    try { step.call(this, done); } catch (e) { this.add('ERR ' + e); done(); }
  },
  /* Makes a call and reports what came back: ok, an error code, or silent. An asterisk means that complete was not called. */
  call(api, name, options, done, wait, grace) {
    let result = null, ended = false, timer = null;
    const end = (mark) => {
      if (ended) return;
      ended = true;
      if (timer !== null) clearTimeout(timer);
      if (result) result.text += mark; else result = { text: mark ? 'silent' : 'only complete' };
      setTimeout(() => done(result), 0);
    };
    const got = (r) => {
      if (result || ended) return;
      result = r;
      setTimeout(() => end('*'), grace || 300);
    };
    options.success = (value) => got({ text: 'ok', ok: true, value });
    options.fail = (data, code) => got({ text: String(code), data });
    options.complete = () => end('');
    timer = setTimeout(() => end('*'), wait || 3000);
    try { api[name](options); } catch (e) { got({ text: 'threw ' + e }); end(''); }
  },

  /* The memory test ends with the app being closed, so its result is shown on the next start. */
  lastMemory(done) {
    this.call(storage, 'get', { key: 'heap', default: '-' }, (r) => { this.add('Heap reached: ' + (r.ok ? r.value + ' KB' : r.text)); done(); });
  },
  info(done) {
    this.call(device, 'getInfo', {}, (r) => {
      if (r.ok) for (const k in r.value) this.add(k + ': ' + r.value[k]); else this.add('getInfo: ' + r.text);
      done();
    });
  },
  features(done) {
    const missing = [], g = { RegExp: typeof RegExp, Promise: typeof Promise, Proxy: typeof Proxy, Symbol: typeof Symbol, Map: typeof Map,
      WeakMap: typeof WeakMap, Reflect: typeof Reflect, DataView: typeof DataView, Uint8Array: typeof Uint8Array,
      padStart: typeof ''.padStart, includes: typeof [].includes, entries: typeof Object.entries };
    for (const k in g) if (g[k] === 'undefined') missing.push(k);
    this.add('Missing: ' + (missing.join(' ') || 'nothing'));
    this.add('Decimals: ' + (0.1 + 0.2) + ' ' + parseFloat('4.35') * 100);
    done();
  },
  timers(done) {
    let n = 0;
    const start = Date.now(), id = setInterval(() => { n++; }, 10);
    setTimeout(() => {
      clearInterval(id);
      this.add('10 ms timer: ' + n + ' in ' + (Date.now() - start) + ' ms');
      done();
    }, 1000);
  },
  storageLimits(done) {
    const out = [], sizes = [[8, 128], [8, 129], [32, 1], [33, 1], [8, 1024]];
    const run = () => {
      const size = sizes.shift();
      if (!size) { this.add('Storage: ' + out.join(' ')); done(); return; }
      const key = text(size[0]);
      this.call(storage, 'set', { key, value: text(size[1]) }, (set) => {
        this.call(storage, 'get', { key, default: '' }, (get) => {
          this.call(storage, 'delete', { key }, (del) => {
            out.push(size.join('/') + ':' + set.text + ',' + (get.ok ? String(get.value).length : get.text) + ',' + del.text);
            run();
          });
        });
      });
    };
    run();
  },
  /* Is complete called when it is the only callback? */
  onlyComplete(done) {
    const out = [], names = ['set', 'get', 'delete'];
    const run = () => {
      const name = names.shift();
      if (!name) { this.add('Only complete: ' + out.join(' ')); done(); return; }
      let ended = false;
      const end = (result) => { if (ended) return; ended = true; out.push(name + ':' + result); setTimeout(run, 0); };
      setTimeout(() => end('silent'), 2000);
      try { storage[name]({ key: 'only', value: '1', default: '', complete: () => end('ok') }); } catch (e) { end('threw'); }
    };
    run();
  },
  fileLimits(done) {
    const out = [], sizes = [4096, 4097, 8192], uri = 'internal://app/probe.txt';
    const run = () => {
      const size = sizes.shift();
      if (!size) { this.call(file, 'delete', { uri }, (r) => { this.add('File: ' + out.join(' ') + ' del:' + r.text); done(); }); return; }
      this.call(file, 'writeText', { uri, text: text(size) }, (w) => {
        if (!w.ok) { out.push('w' + size + ':' + w.text); run(); return; }
        this.call(file, 'readText', { uri }, (r) => { out.push(size + ':' + (r.ok ? r.value.text.length : 'r' + r.text)); run(); });
      });
    };
    run();
  },
  sensors(done) {
    const kinds = ['game', 'ui', 'normal'], out = [];
    const run = () => {
      const interval = kinds.shift();
      if (!interval) { this.add('Accel per 3 s: ' + out.join(' ')); done(); return; }
      let n = 0, failed = null;
      try { sensor.subscribeAccelerometer({ interval, success: () => { n++; }, fail: (d, c) => { failed = c; } }); } catch (e) { failed = e; }
      setTimeout(() => {
        try { sensor.unsubscribeAccelerometer(); } catch (e) { out.push('off threw'); }
        out.push(interval + ':' + (failed === null ? n : 'fail ' + failed));
        run();
      }, 3000);
    };
    run();
  },
  /* The error text of a watch ends with a line break, which would hide the rest of the line. */
  ask(url, done) {
    const start = Date.now();
    this.call(fetch, 'fetch', { url }, (r) => done(r.ok ? r.text + ' ' + r.value.code : 'fail ' + r.text + ' ' + String(r.data).split('\r').join('').split('\n').join(''), start, r.ok), 25000, 3000);
  },
  badRequests(done) {
    const urls = ['https://no-such-host.invalid/', 'http://127.0.0.1:9999/', 'nonsense'];
    const run = () => {
      const url = urls.shift();
      if (!url) { done(); return; }
      this.ask(url, (result, start) => { this.add(url.slice(0, 14) + ' ' + result + ' ' + (Date.now() - start) + ' ms'); setTimeout(run, 1000); });
    };
    run();
  },
  /* Finds a server that answers, for the next step. */
  hosts(done) {
    const urls = HOSTS.slice();
    this.host = null;
    const run = () => {
      const url = urls.shift();
      if (!url) { done(); return; }
      this.ask(url, (result, start, ok) => {
        if (ok && !this.host) this.host = url;
        this.add(url.slice(0, 20) + ' ' + result);
        setTimeout(run, 1000);
      });
    };
    run();
  },
  /* How soon after one request ends the next one is accepted. */
  gaps(done) {
    if (!this.host) { this.add('No server answered'); done(); return; }
    const gaps = [1000, 500, 200, 100, 0];
    const run = () => {
      const gap = gaps.shift();
      if (gap === undefined) { done(); return; }
      setTimeout(() => this.gapCall(gap, run), gap);
    };
    run();
  },

  /* Goes on as soon as an answer comes, without waiting for complete. */
  gapCall(gap, done) {
    const start = Date.now();
    let ended = false;
    const end = (text) => { if (ended) return; ended = true; this.add('gap ' + gap + ': ' + text + ' ' + (Date.now() - start) + ' ms'); done(); };
    setTimeout(() => end('silent'), 25000);
    fetch.fetch({ url: this.host, success: (r) => end('ok ' + r.code), fail: (d, c) => end('fail ' + c) });
  },

  /* Takes memory until the system closes the app. Every step is saved first. */
  memory() {
    const kept = [];
    this.alive = false;
    const grow = () => {
      const kb = kept.length * 4;
      this.status = kb + ' KB';
      storage.set({ key: 'heap', value: String(kb), complete: () => { kept.push(new Uint8Array(4096)); setTimeout(grow, 20); } });
    };
    grow();
  },
  metrics() { router.replace({ uri: 'pages/metrics/metrics' }); },
};
