/* Moduły @system.* po stronie zegarka. Kod działa w JerryScript, więc wyłącznie ES5. */
(function (g) {
  'use strict';
  var cfg = __hwemuConfig, bridge = __hwemu, native = g.requireNative;
  var seq = 1, pending = {}, subs = {}, cache = {};
  delete g.__hwemu;
  delete g.__hwemuConfig;

  function fn(o, name) { return o && typeof o[name] === 'function' ? o[name] : null; }
  function invoke(o, name, a, b) { var f = fn(o, name); if (f) f.call(o, a, b); }

  function request(name, options, onOk) {
    var id = seq++;
    pending[id] = { o: options || {}, ok: onOk };
    bridge.call(id, name, JSON.stringify(options || {}));
  }
  function method(name) { return function (options) { request(name, options); }; }
  function subscribe(name, event) {
    return function (options) { subs[event] = options || {}; request(name, { event: event, interval: options && options.interval }); };
  }
  function unsubscribe(name, event) {
    return function () { delete subs[event]; request(name, { event: event }); };
  }

  function toHex(u8) {
    var out = [], i, s;
    for (i = 0; i < u8.length; i++) { s = u8[i].toString(16); out.push(s.length < 2 ? '0' + s : s); }
    return out.join('');
  }
  function fromHex(hex) {
    var out = new Uint8Array(hex.length / 2), i;
    for (i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  g.__hwemuDispatch = function (kind, id, json) {
    var m = JSON.parse(json), p;
    if (kind === 'event') {
      p = subs[m.name];
      if (p) { if (m.ok === false) invoke(p, 'fail', m.data, m.code); else invoke(p, m.callback || 'success', m.data); }
      return;
    }
    p = pending[id];
    if (!p) return;
    delete pending[id];
    if (p.ok) { p.ok(m, p.o); return; }
    try {
      if (m.ok) invoke(p.o, 'success', m.data); else invoke(p.o, 'fail', m.data, m.code);
    } finally {
      invoke(p.o, 'complete');
    }
  };

  function dialog(options, buttons, done) {
    var id = seq++;
    pending[id] = { o: options, ok: done };
    bridge.dialog(id, options.title === undefined ? '' : String(options.title),
      options.message === undefined ? '' : String(options.message), JSON.stringify(buttons || []));
  }

  // Zapytania o media bez RegExp, którego silnik nie ma.
  function split(text, word) { return text.split(word).map(function (s) { return s.trim(); }); }
  function parseLength(text) { return text.indexOf('/') > 0 ? parseFloat(text) / parseFloat(text.split('/')[1]) : parseFloat(text); }
  function feature(name) {
    var s = cfg.screen;
    return { 'width': s.width, 'height': s.height, 'device-width': s.width, 'device-height': s.height, 'aspect-ratio': s.width / s.height,
      'device-aspect-ratio': s.width / s.height, 'resolution': s.density, 'round-screen': String(s.round), 'device-type': 'liteWearable',
      'orientation': s.width > s.height ? 'landscape' : 'portrait', 'dark-mode': 'false' }[name];
  }
  function matchFeature(text) {
    var ops = ['<=', '>=', '<', '>'], parts, i, a, b, ok, op, index = -1;
    for (i = 0; i < ops.length && index < 0; i++) { index = text.indexOf(ops[i]); op = ops[i]; }
    if (index >= 0) {
      a = text.slice(0, index).trim();
      b = text.slice(index + op.length).trim();
      // Zakres 100 <= width <= 500 to dwa porównania.
      for (i = 0; i < 2; i++) if (b.indexOf(ops[i % 2 ? 3 : 2]) > 0) {
        parts = b.split(ops[i % 2 ? 3 : 2])[0].trim();
        return matchFeature(a + op + parts) && matchFeature(b);
      }
      a = feature(a) === undefined ? parseLength(a) : feature(a);
      b = feature(b) === undefined ? parseLength(b) : feature(b);
      return op === '<=' ? a <= b : op === '>=' ? a >= b : op === '<' ? a < b : a > b;
    }
    parts = split(text, ':');
    if (parts.length < 2) return feature(parts[0]) !== undefined && feature(parts[0]) !== 'false';
    if (parts[0].indexOf('min-') === 0) return feature(parts[0].slice(4)) >= parseLength(parts[1]);
    if (parts[0].indexOf('max-') === 0) return feature(parts[0].slice(4)) <= parseLength(parts[1]);
    ok = feature(parts[0]);
    return typeof ok === 'number' ? Math.abs(ok - parseLength(parts[1])) < 1e-3 : ok === parts[1];
  }
  function matchMedia(condition) {
    return condition.split(',').join(' or ').split(' or ').some(function (query) {
      query = query.trim();
      var negate = query.indexOf('not ') === 0, ok;
      if (negate) query = query.slice(4).trim();
      if (query.indexOf('only ') === 0) query = query.slice(5).trim();
      ok = split(query, ' and ').every(function (part) {
        if (part.charAt(0) === '(') return matchFeature(part.slice(1, part.lastIndexOf(')')).trim());
        return part === 'screen' || part === 'all';
      });
      return negate ? !ok : ok;
    });
  }

  var sensors = ['Accelerometer', 'Compass', 'Proximity', 'Light', 'StepCounter', 'Barometer', 'HeartRate',
    'OnBodyState', 'DeviceOrientation', 'Gyroscope'];

  var modules = {
    'system.battery': function () { return { getStatus: method('battery.getStatus') }; },
    'system.bluetooth': function () {
      return { startBLEScan: method('bluetooth.startBLEScan'), stopBLEScan: method('bluetooth.stopBLEScan'),
        subscribeBLEFound: subscribe('events.on', 'bleFound'), unsubscribeBLEFound: unsubscribe('events.off', 'bleFound') };
    },
    'system.brightness': function () {
      return { getValue: method('brightness.getValue'), setValue: method('brightness.setValue'),
        getMode: method('brightness.getMode'), setMode: method('brightness.setMode'),
        setKeepScreenOn: method('brightness.setKeepScreenOn') };
    },
    'system.cipher': function () { return { rsa: method('cipher.rsa'), aes: method('cipher.aes') }; },
    'system.configuration': function () { return { getLocale: function () { return cfg.locale; } }; },
    'system.device': function () { return { getInfo: method('device.getInfo') }; },
    // Zmierzone na Watch Fit 3: po nieudanym żądaniu complete nie przychodzi.
    'system.fetch': function () {
      return { fetch: function (options) {
        request('fetch.fetch', options, function (m, o) {
          if (!m.ok) { invoke(o, 'fail', m.data, m.code); return; }
          try { invoke(o, 'success', m.data); } finally { invoke(o, 'complete'); }
        });
      } };
    },
    'system.file': function () {
      return {
        move: method('file.move'), copy: method('file.copy'), list: method('file.list'), get: method('file.get'),
        'delete': method('file.delete'), writeText: method('file.writeText'), readText: method('file.readText'),
        access: method('file.access'), mkdir: method('file.mkdir'), rmdir: method('file.rmdir'),
        writeArrayBuffer: function (o) {
          var b = o.buffer instanceof ArrayBuffer ? new Uint8Array(o.buffer) : o.buffer;
          request('file.writeArrayBuffer', { uri: o.uri, position: o.position, append: o.append, hex: b ? toHex(b) : undefined },
            function (m) {
              if (m.ok) invoke(o, 'success'); else invoke(o, 'fail', m.data, m.code);
              invoke(o, 'complete');
            });
        },
        readArrayBuffer: function (o) {
          request('file.readArrayBuffer', o, function (m) {
            if (m.ok) invoke(o, 'success', { buffer: fromHex(m.data) }); else invoke(o, 'fail', m.data, m.code);
            invoke(o, 'complete');
          });
        }
      };
    },
    'system.geolocation': function () {
      return { getLocation: method('geolocation.getLocation'), getLocationType: method('geolocation.getLocationType'),
        subscribe: subscribe('events.on', 'location'), unsubscribe: unsubscribe('events.off', 'location'),
        getSupportedCoordTypes: function () { return ['wgs84']; } };
    },
    'system.mediaquery': function () {
      // Ekran się nie zmienia, więc onchange nigdy nie nadejdzie.
      return { matchMedia: function (condition) {
        return { media: String(condition), matches: matchMedia(String(condition)), onchange: null, addListener: function () {}, removeListener: function () {} };
      } };
    },
    'system.network': function () {
      return { getType: method('network.getType'), subscribe: subscribe('events.on', 'network'),
        unsubscribe: unsubscribe('events.off', 'network') };
    },
    'system.notification': function () { return { show: method('notification.show') }; },
    'system.package': function () { return { hasInstalled: method('package.hasInstalled') }; },
    'system.prompt': function () {
      return {
        showToast: function (o) { bridge.toast(o && o.message !== undefined ? String(o.message) : '', (o && Number(o.duration)) || 1500); },
        showDialog: function (o) {
          dialog(o || {}, o && o.buttons, function (m) {
            if (m.index < 0) invoke(o, 'cancel'); else invoke(o, 'success', { index: m.index });
            invoke(o, 'complete');
          });
        },
        showActionMenu: function (o) {
          dialog(o || {}, o && o.buttons, function (m) {
            if (m.index < 0) invoke(o, 'fail', 'cancel'); else invoke(o, 'success', { tapIndex: m.index });
            invoke(o, 'complete');
          });
        }
      };
    },
    'system.request': function () {
      return { upload: method('request.upload'), download: method('request.download'),
        onDownloadComplete: method('request.onDownloadComplete') };
    },
    'system.sensor': function () {
      var out = { getOnBodyState: method('sensor.getOnBodyState') };
      sensors.forEach(function (name) {
        var event = name.charAt(0).toLowerCase() + name.slice(1);
        out['subscribe' + name] = subscribe('events.on', event);
        out['unsubscribe' + name] = unsubscribe('events.off', event);
      });
      return out;
    },
    'system.storage': function () {
      return { get: method('storage.get'), set: method('storage.set'), clear: method('storage.clear'), 'delete': method('storage.delete') };
    },
    'system.vibrator': function () { return { vibrate: method('vibrator.vibrate') }; }
  };

  //# @ohos

  g.requireNative = function (name) {
    if (cache[name]) return cache[name];
    var module = modules[name] ? modules[name]() : native(name);
    if (module === undefined || module === null) {
      console.error('Module @' + name + ' is not available on lite wearables or not emulated yet');
      return module;
    }
    return (cache[name] = module);
  };
})(this);
