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

  var sensors = ['Accelerometer', 'Compass', 'Proximity', 'Light', 'StepCounter', 'Barometer', 'HeartRate',
    'OnBodyState', 'DeviceOrientation', 'Gyroscope'];

  var modules = {
    'system.battery': function () { return { getStatus: method('battery.getStatus') }; },
    'system.brightness': function () {
      return { getValue: method('brightness.getValue'), setValue: method('brightness.setValue'),
        getMode: method('brightness.getMode'), setMode: method('brightness.setMode'),
        setKeepScreenOn: method('brightness.setKeepScreenOn') };
    },
    'system.configuration': function () { return { getLocale: function () { return cfg.locale; } }; },
    'system.device': function () { return { getInfo: method('device.getInfo') }; },
    'system.fetch': function () { return { fetch: method('fetch.fetch') }; },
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
