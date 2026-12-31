const PL = navigator.language.startsWith('pl');
const T = {
  open: ['Open app', 'Otwórz aplikację'], restart: ['Restart', 'Uruchom ponownie'], stop: ['Stop', 'Zatrzymaj'], device: ['Watch', 'Zegarek'],
  language: ['Language', 'Język'], back: ['Back', 'Wstecz'], home: ['Hide', 'Ukryj'], showApp: ['Show', 'Pokaż'], shot: ['Screenshot', 'Zrzut ekranu'], record: ['Record', 'Nagraj'], recordStop: ['Stop recording', 'Zakończ nagranie'],
  hint: ['Drag to swipe. The mouse wheel turns the crown.', 'Przeciągnij, aby przesunąć. Kółko myszy obraca koronkę.'],
  console: ['Console', 'Konsola'], state: ['Sensors', 'Czujniki'], inspect: ['Inspector', 'Inspektor'], phone: ['Phone', 'Telefon'],
  filter: ['Filter', 'Filtruj'], engineLog: ['Engine log', 'Dziennik silnika'], clear: ['Clear', 'Wyczyść'], eval: ['Run JavaScript in the app', 'Wykonaj JavaScript w aplikacji'],
  refresh: ['Refresh', 'Odśwież'], heapLimit: ['JS memory limit', 'Limit pamięci JS'], storage: ['Saved data', 'Zapisane dane'], wipe: ['Erase app data', 'Usuń dane aplikacji'],
  message: ['Message to the watch app', 'Wiadomość do aplikacji na zegarku'], send: ['Send', 'Wyślij'], cancel: ['Cancel', 'Anuluj'], browse: ['Choose file', 'Wybierz plik'], run: ['Run', 'Uruchom'],
  openHelp: ['Path to a .hap or .bin file, or to a DevEco Studio project folder. Projects reload when their files change.', 'Ścieżka do pliku .hap lub .bin albo do folderu projektu DevEco Studio. Projekty uruchamiają się ponownie po zmianie plików.'],
  empty: ['Open a .hap file or a project folder, or drop it here.', 'Otwórz plik .hap lub folder projektu albo upuść go tutaj.'], loading: ['Opening', 'Otwieram'], ended: ['The app has ended.', 'Aplikacja zakończyła działanie.'],
  lost: ['The emulator is not running any more. Start hwemu again.', 'Emulator już nie działa. Uruchom hwemu ponownie.'], used: ['JS memory', 'Pamięć JS'], peak: ['peak', 'szczyt'], live: ['live reload', 'przeładowanie na żywo'],
  power: ['Power and screen', 'Zasilanie i ekran'], battery: ['Battery, %', 'Bateria, %'], charging: ['Charging', 'Ładowanie'], brightness: ['Brightness', 'Jasność'],
  body: ['Body and motion', 'Ciało i ruch'], heartRate: ['Heart rate', 'Tętno'], steps: ['Steps', 'Kroki'], onBody: ['Worn on wrist', 'Na nadgarstku'], accelerometer: ['Accelerometer', 'Akcelerometr'], gyroscope: ['Gyroscope', 'Żyroskop'], orientation: ['Orientation', 'Orientacja'],
  world: ['Surroundings', 'Otoczenie'], compass: ['Compass, °', 'Kompas, °'], barometer: ['Pressure, Pa', 'Ciśnienie, Pa'], light: ['Light, lx', 'Światło, lx'], proximity: ['Proximity, cm', 'Zbliżenie, cm'], locationEnabled: ['Location on', 'Lokalizacja włączona'], latitude: ['Latitude', 'Szerokość'], longitude: ['Longitude', 'Długość'], altitude: ['Altitude, m', 'Wysokość, m'], accuracy: ['Accuracy, m', 'Dokładność, m'],
  net: ['Connections', 'Połączenia'], network: ['Network', 'Sieć'], phoneOn: ['Phone connected', 'Telefon połączony'], fetchDelayMs: ['Extra delay, ms', 'Opóźnienie, ms'], fetchGapMs: ['Required gap, ms', 'Wymagana przerwa, ms'], bleDevices: ['Bluetooth devices, JSON', 'Urządzenia Bluetooth, JSON'],
};
const t = (k) => T[k][PL ? 1 : 0];
const $ = (id) => document.getElementById(id);
document.documentElement.lang = PL ? 'pl' : 'en';
for (const e of document.querySelectorAll('[data-i]')) e.textContent = t(e.dataset.i);
for (const e of document.querySelectorAll('[data-p]')) { e.placeholder = t(e.dataset.p); e.ariaLabel = t(e.dataset.p); }
$('crown').ariaLabel = PL ? 'Koronka' : 'Crown';

const token = new URLSearchParams(location.search).get('token') ?? '';
const desktop = window.hwemuDesktop;
const screen = $('screen'), ctx = screen.getContext('2d');
let setup = null, hidden = false, tab = 'console', recorder = null;

const ws = new WebSocket(`ws://${location.host}/?token=${encodeURIComponent(token)}`);
ws.binaryType = 'arraybuffer';
const send = (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
ws.onclose = () => cover(t('lost'));
ws.onmessage = ({ data }) => {
  if (typeof data !== 'string') { frame(data); return; }
  const m = JSON.parse(data);
  if (m.t === 'setup') applySetup(m);
  else if (m.t === 'history') { $('log').replaceChildren(); $('chat').replaceChildren(); m.entries.forEach(entry); }
  else if (m.t === 'status') applyStatus(m);
  else if (m.t === 'state') applyState(m.state);
  else if (m.t === 'inspect') inspect(m);
  else { entry(m); live(m); }
};

function frame(buffer) {
  const [x, y, w, h] = new Uint16Array(buffer, 0, 4), src = new Uint32Array(buffer, 8), img = new ImageData(w, h), out = new Uint32Array(img.data.buffer);
  for (let i = 0; i < src.length; i++) { const p = src[i]; out[i] = 0xff000000 | (p & 0xff00) | ((p & 0xff) << 16) | ((p >>> 16) & 0xff); } // BGRA → RGBA
  ctx.putImageData(img, x, y);
}

function applySetup(m) {
  setup = m;
  const d = m.device;
  if (screen.width !== d.width || screen.height !== d.height) { screen.width = d.width; screen.height = d.height; }
  $('watch').style.setProperty('--glass', `${d.corner}px`);
  $('watch').style.setProperty('--case', `${d.corner + 24}px`);
  $('crown').hidden = !d.crown;
  $('device').replaceChildren(...m.devices.map((x) => new Option(x.name, x.id, false, x.id === d.id)));
  if (!m.devices.some((x) => x.id === d.id)) $('device').append(new Option(d.name, d.id, true, true));
  if (![...$('language').options].some((o) => o.value === m.language)) $('language').append(new Option(m.language, m.language));
  $('language').value = m.language;
  $('heap-limit').value = m.heapKb;
  $('app-name').textContent = m.app?.name ?? '';
  $('app-meta').textContent = m.app ? [m.app.bundleName, m.app.version, m.app.watching && t('live')].filter(Boolean).join(' · ') : '';
  $('app-icon').hidden = !m.app?.icon;
  if (m.app?.icon) $('app-icon').src = m.app.icon;
  document.title = m.app ? `${m.app.name} – Harmony Watch Emulator` : 'Harmony Watch Emulator';
  hidden = false;
  $('home').textContent = t('home');
  applyState(m.state);
  applyStatus(m.status);
}

function applyStatus(s) {
  const running = s.kind === 'running';
  if (s.kind !== 'running') ctx.clearRect(0, 0, screen.width, screen.height);
  cover({ idle: t('empty'), loading: `${t('loading')} ${s.message}`, ended: t('ended'), error: s.message }[s.kind] ?? '');
  for (const id of ['back', 'home', 'shot', 'stop', 'record']) $(id).disabled = !running;
  if (!running) recorder?.stop();
  $('restart').disabled = !setup?.app;
  $('tree').replaceChildren();
  if (running && tab === 'inspect') setTimeout(() => send({ t: 'inspect' }), 400);
}
function cover(text) { $('cover-text').textContent = text; $('cover').classList.toggle('on', !!text); }

// --- Dotyk, koronka, klawisze ---
$('record').onclick = () => {
  if (recorder) { recorder.stop(); return; }
  // Strumień canvas daje klatkę tylko przy zmianie obrazu, więc nieruchomy ekran niczego nie kosztuje.
  const chunks = [], r = new MediaRecorder(screen.captureStream(60), { videoBitsPerSecond: 6e6 });
  recorder = r;
  r.ondataavailable = (e) => chunks.push(e.data);
  r.onstop = () => {
    recorder = null;
    $('record').textContent = t('record');
    save(new Blob(chunks, { type: r.mimeType }), `${setup.app.bundleName}.webm`);
  };
  r.start();
  ctx.putImageData(ctx.getImageData(0, 0, screen.width, screen.height), 0, 0); // pierwsza klatka
  $('record').textContent = t('recordStop');
};
function save(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
let down = false;
const point = (e) => { const r = screen.getBoundingClientRect(); return { x: ((e.clientX - r.left) * screen.width) / r.width, y: ((e.clientY - r.top) * screen.height) / r.height }; };
const inside = ({ x, y }) => ({ x: Math.min(screen.width - 1, Math.max(0, x)), y: Math.min(screen.height - 1, Math.max(0, y)) });
screen.addEventListener('pointerdown', (e) => { if (e.button) return; down = true; screen.setPointerCapture(e.pointerId); send({ t: 'touch', ...inside(point(e)), down: true }); });
screen.addEventListener('pointermove', (e) => { if (down) send({ t: 'touch', ...inside(point(e)), down: true }); });
for (const type of ['pointerup', 'pointercancel']) screen.addEventListener(type, (e) => { if (down) { down = false; send({ t: 'touch', ...inside(point(e)), down: false }); } });
const crown = (pixels) => { if (setup?.device.crown) send({ t: 'crown', delta: -Math.sign(pixels) * Math.max(10, Math.min(60, Math.abs(pixels) / 4)) }); };
$('watch').addEventListener('wheel', (e) => { e.preventDefault(); crown(e.deltaY * (e.deltaMode ? 30 : 1)); }, { passive: false });
$('watch').addEventListener('keydown', (e) => {
  const act = { ArrowDown: () => crown(80), ArrowUp: () => crown(-80), Escape: () => send({ t: 'back' }) }[e.key];
  if (act) { e.preventDefault(); act(); }
});
$('crown').onclick = () => toggle();
$('back').onclick = () => send({ t: 'back' });
$('home').onclick = () => toggle();
function toggle() {
  if (setup?.status && $('home').disabled) return;
  hidden = !hidden;
  send({ t: hidden ? 'hide' : 'show' });
  $('home').textContent = t(hidden ? 'showApp' : 'home');
  cover(hidden ? setup.app.name : '');
}
$('shot').onclick = async () => {
  const r = await fetch(`screenshot.png?token=${encodeURIComponent(token)}`);
  save(await r.blob(), `${setup.app.bundleName}.png`);
};
$('restart').onclick = () => send({ t: 'restart' });
$('stop').onclick = () => send({ t: 'stop' });
$('device').onchange = (e) => send({ t: 'device', id: e.target.value });
$('language').onchange = (e) => send({ t: 'language', value: e.target.value });
$('heap-limit').onchange = (e) => send({ t: 'heap', kb: Number(e.target.value) });

// --- Otwieranie aplikacji ---
$('open').onclick = async () => {
  if (desktop) { const p = await desktop.pick(); if (p) send({ t: 'open', path: p }); return; }
  $('path').value = setup?.source ?? '';
  $('picker').showModal();
};
$('picker').addEventListener('close', () => { if ($('picker').returnValue === 'ok' && $('path').value.trim()) send({ t: 'open', path: $('path').value.trim() }); });
$('browse').onclick = () => $('file').click();
$('file').onchange = () => { if ($('file').files[0]) { $('picker').close('cancel'); void upload($('file').files[0]); } $('file').value = ''; };
async function upload(file) {
  const r = await fetch(`upload?token=${encodeURIComponent(token)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
  if (!r.ok) notice(await r.text());
}
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drop');
  const file = e.dataTransfer.files[0];
  if (!file) return;
  const path = desktop?.pathFor(file);
  if (path) send({ t: 'open', path }); else void upload(file);
});

// --- Konsola i telefon ---
function entry(m) {
  if (m.t === 'peer') {
    if (m.op !== 'message' && m.op !== 'fromPhone') return;
    add($('chat'), m.op === 'fromPhone' ? 'out' : 'in', m.body);
    return;
  }
  const text = m.t === 'log' ? m.text : m.t === 'net' ? `${m.method} ${m.url} → ${m.status ?? m.error} (${m.ms} ms)`
    : m.t === 'notification' ? `${m.title}: ${m.text}` : m.t === 'vibrate' ? `vibrate ${m.mode}` : m.t === 'screen' ? `keep screen on: ${m.on}` : '';
  const li = add($('log'), m.t === 'log' ? m.level : m.t === 'net' ? (m.error ? 'net error' : 'net') : 'system', text);
  const time = document.createElement('time');
  time.textContent = new Date(m.time).toLocaleTimeString(PL ? 'pl' : 'en', { hour12: false });
  li.prepend(time);
  li.hidden = !matches(li);
}
function add(list, cls, text) {
  const li = document.createElement('li'), stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  li.className = cls;
  li.append(text);
  list.append(li);
  if (list.children.length > 2000) list.firstChild.remove();
  if (stick) list.scrollTop = list.scrollHeight;
  return li;
}
function live(m) {
  if (m.t === 'vibrate') { const w = $('watch'); w.classList.remove('buzz'); void w.offsetWidth; w.classList.add('buzz'); setTimeout(() => w.classList.remove('buzz'), m.mode === 'long' ? 800 : 360); }
  if (m.t === 'notification') notice(`${m.title}: ${m.text}`);
}
let noticeTimer;
function notice(text) { $('notice').textContent = text; $('notice').classList.add('on'); clearTimeout(noticeTimer); noticeTimer = setTimeout(() => $('notice').classList.remove('on'), 5000); }
const matches = (li) => li.textContent.toLowerCase().includes($('filter').value.toLowerCase());
$('filter').oninput = () => { for (const li of $('log').children) li.hidden = !matches(li); };
$('engine').onchange = () => $('log').classList.toggle('no-engine', !$('engine').checked);
$('log').classList.add('no-engine');
$('clear').onclick = () => { $('log').replaceChildren(); send({ t: 'clearLog' }); };
$('eval').onsubmit = (e) => { e.preventDefault(); if ($('code').value.trim()) send({ t: 'eval', code: $('code').value }); $('code').value = ''; };
$('send').onsubmit = (e) => { e.preventDefault(); if ($('message').value) send({ t: 'phone', text: $('message').value }); $('message').value = ''; };

// --- Stan zegarka ---
const num = (key, min, max, step = 1) => ({ key, min, max, step });
const LAYOUT = [
  ['power', num('battery', 0, 100), { key: 'charging' }, num('brightness', 1, 255)],
  ['body', num('heartRate', 30, 220), num('steps', 0, 40000, 10), { key: 'onBody' }, ...['x', 'y', 'z'].map((a) => num(`accelerometer.${a}`, -20, 20, 0.01)),
    ...['x', 'y', 'z'].map((a) => num(`gyroscope.${a}`, -10, 10, 0.01)), ...['alpha', 'beta', 'gamma'].map((a) => num(`orientation.${a}`, -180, 360, 1))],
  ['world', num('compass', 0, 359), num('barometer', 30000, 110000, 10), num('light', 0, 2000), num('proximity', 0, 5), { key: 'locationEnabled' },
    num('location.latitude', -90, 90, 0.0001), num('location.longitude', -180, 180, 0.0001), num('location.altitude', -400, 9000), num('location.accuracy', 1, 500)],
  ['net', { key: 'network', options: ['none', 'bluetooth', 'wifi', '4g'] }, { key: 'phone', label: 'phoneOn' }, num('fetchDelayMs', 0, 5000, 50), num('fetchGapMs', 0, 3000, 50), { key: 'bleDevices', json: true }],
];
const inputs = new Map();
for (const [title, ...items] of LAYOUT) {
  const h = document.createElement('h2');
  h.textContent = t(title);
  $('controls').append(h);
  for (const c of items) {
    const row = document.createElement('label'), name = document.createElement('span'), [group, axis] = c.key.split('.');
    row.className = 'control';
    name.textContent = c.label ? t(c.label) : axis ? (T[axis] ? t(axis) : `${t(group)} ${axis}`) : t(group);
    row.append(name);
    const change = (v) => { if (typeof v !== 'number' || Number.isFinite(v)) send({ t: 'state', patch: axis ? { [group]: { [axis]: v } } : { [group]: v } }); };
    if (c.json) {
      const e = Object.assign(document.createElement('input'), { spellcheck: false, placeholder: '[{"addr":"AA:BB:CC:DD:EE:FF","rssi":-60}]' });
      e.onchange = () => { try { send({ t: 'state', patch: { [c.key]: JSON.parse(e.value || '[]') } }); } catch (error) { notice(error.message); } };
      row.append(e);
      inputs.set(c.key, (v) => { if (e !== document.activeElement) e.value = v.length ? JSON.stringify(v) : ''; });
    } else if (c.options) {
      const s = document.createElement('select');
      s.append(...c.options.map((o) => new Option(o)));
      s.onchange = () => change(s.value);
      row.append(s);
      inputs.set(c.key, (v) => { s.value = v; });
    } else if (c.max === undefined) {
      const b = Object.assign(document.createElement('input'), { type: 'checkbox' });
      b.onchange = () => change(b.checked);
      row.append(b);
      inputs.set(c.key, (v) => { b.checked = v; });
    } else {
      const [r, n] = ['range', 'number'].map((type) => Object.assign(document.createElement('input'), { type, min: c.min, max: c.max, step: type === 'number' ? 'any' : c.step }));
      n.ariaLabel = name.textContent;
      r.oninput = () => { n.value = r.value; change(Number(r.value)); };
      n.onchange = () => { if (n.value !== '') change(Number(n.value)); };
      row.append(r, n);
      inputs.set(c.key, (v) => { for (const e of [r, n]) if (e !== document.activeElement) e.value = v; });
    }
    $('controls').append(row);
  }
}
function applyState(s) {
  for (const [key, set] of inputs) set(key.split('.').reduce((o, k) => o[k], s));
  screen.style.filter = `brightness(${0.35 + (0.65 * s.brightness) / 255})`;
}

// --- Inspektor ---
function inspect({ tree, heap, storage }) {
  $('heap').textContent = `${t('used')}: ${(heap.used / 1024).toFixed(1)} / ${Math.round(heap.size / 1024)} kB, ${t('peak')} ${(heap.peak / 1024).toFixed(1)} kB`;
  const rows = [];
  (function walk(n, depth, shown) {
    const row = document.createElement('div'), type = document.createElement('b'), info = document.createElement('i');
    const visible = shown && n.visible, [x, y, w, h] = n.rect;
    type.textContent = n.type;
    info.textContent = ` ${w}×${h} @ ${x},${y}`;
    row.append('  '.repeat(depth), type, n.id ? ` #${n.id}` : '', n.text !== undefined ? ` "${n.text}"` : '', n.value !== undefined ? ` = ${n.value}` : '', info);
    row.classList.toggle('hidden', !visible);
    row.onmouseenter = () => {
      const k = screen.getBoundingClientRect().width / screen.width;
      Object.assign($('mark').style, { display: 'block', left: `${17 + x * k}px`, top: `${17 + y * k}px`, width: `${w * k}px`, height: `${h * k}px` });
    };
    row.onmouseleave = () => { $('mark').style.display = 'none'; };
    rows.push(row);
    for (const c of n.children ?? []) walk(c, depth + 1, visible);
  })(tree, 0, true);
  $('tree').replaceChildren(...rows);
  $('storage').replaceChildren(...Object.entries(storage).map(([k, v]) => {
    const tr = document.createElement('tr');
    for (const s of [k, v]) tr.append(Object.assign(document.createElement('td'), { textContent: s }));
    return tr;
  }));
}
$('refresh').onclick = () => send({ t: 'inspect' });
$('wipe').onclick = () => send({ t: 'clearData' });

function select(name) {
  tab = name;
  for (const b of document.querySelectorAll('nav button')) b.ariaSelected = String(b.dataset.tab === name);
  for (const s of document.querySelectorAll('.tab')) s.classList.toggle('on', s.id === `tab-${name}`);
  $('mark').style.display = 'none';
  if (name === 'inspect') send({ t: 'inspect' });
}
for (const b of document.querySelectorAll('nav button')) b.onclick = () => select(b.dataset.tab);
select('console');
