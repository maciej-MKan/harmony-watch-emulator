/* Moduły @ohos.*. Host wkleja do prelude.js tylko części, których używa paczka, bo każda zajmuje stertę aplikacji. */
//# common
  function outcome(m) {
    if (m.ok) return null;
    var e = new Error(String(m.data));
    e.code = m.code;
    return e;
  }
  /* Wywołanie z callbackiem (err, data) albo z obietnicą, gdy callbacku nie ma. */
  function later(name, options, callback, map) {
    function start(done) {
      request(name, options, function (m) {
        var e = outcome(m);
        done(e, e ? undefined : map ? map(m.data) : m.data);
      });
    }
    if (typeof callback === 'function') { start(callback); return undefined; }
    return new Promise(function (resolve, reject) { start(function (e, v) { if (e) reject(e); else resolve(v); }); });
  }
  function now(name, options) {
    var m = JSON.parse(bridge.callSync(seq++, name, JSON.stringify(options || {}))), e = outcome(m);
    if (e) throw e;
    return m.data;
  }
  function bytes(v) { return toHex(v instanceof ArrayBuffer ? new Uint8Array(v) : v); }
  function emitter(target) {
    var handlers = {};
    target.on = function (type, f) { (handlers[type] = handlers[type] || []).push(f); };
    target.off = function (type, f) { handlers[type] = f ? (handlers[type] || []).filter(function (x) { return x !== f; }) : []; };
    return function (type, a, b) { (handlers[type] || []).slice().forEach(function (f) { f(a, b); }); };
  }
//# net.http
  modules['ohos.net.http'] = function () {
    var methods = {};
    ['OPTIONS', 'GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'TRACE', 'CONNECT'].forEach(function (m) { methods[m] = m; });
    return {
      RequestMethod: methods,
      ResponseCode: { OK: 200, CREATED: 201, ACCEPTED: 202, NOT_AUTHORITATIVE: 203, NO_CONTENT: 204, RESET: 205, PARTIAL: 206,
        MULT_CHOICE: 300, MOVED_PERM: 301, MOVED_TEMP: 302, SEE_OTHER: 303, NOT_MODIFIED: 304, USE_PROXY: 305,
        BAD_REQUEST: 400, UNAUTHORIZED: 401, PAYMENT_REQUIRED: 402, FORBIDDEN: 403, NOT_FOUND: 404, BAD_METHOD: 405, NOT_ACCEPTABLE: 406,
        PROXY_AUTH: 407, CLIENT_TIMEOUT: 408, CONFLICT: 409, GONE: 410, LENGTH_REQUIRED: 411, PRECON_FAILED: 412, ENTITY_TOO_LARGE: 413,
        REQ_TOO_LONG: 414, UNSUPPORTED_TYPE: 415, RANGE_NOT_SATISFIABLE: 416,
        INTERNAL_ERROR: 500, NOT_IMPLEMENTED: 501, BAD_GATEWAY: 502, UNAVAILABLE: 503, GATEWAY_TIMEOUT: 504, VERSION: 505 },
      HttpProtocol: { HTTP1_1: 0, HTTP2: 1, HTTP3: 2 },
      HttpDataType: { STRING: 0, OBJECT: 1, ARRAY_BUFFER: 2 },
      createHttp: function () {
        var id = seq++, http = {}, emit = emitter(http), onSuccess;
        function send(url, options, callback, map) {
          if (typeof options === 'function') { callback = options; options = {}; }
          var o = {}, k;
          for (k in options || {}) o[k] = options[k];
          if (o.extraData instanceof ArrayBuffer) { o.extraHex = bytes(o.extraData); delete o.extraData; }
          o.id = id;
          o.url = url;
          return later('http.request', o, callback, function (r) {
            emit('headersReceive', r.header);
            emit('headerReceive', null, r.header);
            return map(r);
          });
        }
        function body(r) { return r.hex !== undefined ? fromHex(r.hex).buffer : r.result; }
        onSuccess = function (r) {
          return { result: body(r), resultType: r.resultType, responseCode: r.responseCode, header: r.header, cookies: r.cookies,
            performanceTiming: r.performanceTiming };
        };
        http.request = function (url, options, callback) { return send(url, options, callback, onSuccess); };
        http.requestInStream = function (url, options, callback) {
          if (typeof options === 'function') { callback = options; options = {}; }
          var o = {}, k;
          for (k in options || {}) o[k] = options[k];
          o.expectDataType = 2;
          return send(url, o, callback, function (r) {
            var data = body(r);
            emit('dataReceive', data);
            emit('dataReceiveProgress', { receiveSize: data.byteLength, totalSize: data.byteLength });
            emit('dataEnd');
            return r.responseCode;
          });
        };
        http.once = function (type, f) { http.on(type, function g(v) { http.off(type, g); f(v); }); };
        http.destroy = function () { request('http.destroy', { id: id }); };
        return http;
      }
    };
  };
//# net.webSocket
  modules['ohos.net.webSocket'] = function () {
    return { createWebSocket: function () {
      var id = 'webSocket' + seq++, socket = {}, emit = emitter(socket);
      function split2(options, callback) { return typeof options === 'function' ? [{}, options] : [options || {}, callback]; }
      function yes() { return true; }
      socket.connect = function (url, options, callback) {
        var a = split2(options, callback);
        subs[id] = { success: function (e) {
          if (e.type === 'close') delete subs[id];
          if (e.type === 'error') emit('error', outcome({ data: e.message, code: e.code }));
          else emit(e.type, null, e.hex !== undefined ? fromHex(e.hex).buffer : e.value);
        } };
        return later('webSocket.connect', { id: id, url: url, header: a[0].header, protocol: a[0].protocol }, a[1], yes);
      };
      socket.send = function (data, callback) {
        return later('webSocket.send', typeof data === 'string' ? { id: id, data: data } : { id: id, hex: bytes(data) }, callback, yes);
      };
      socket.close = function (options, callback) {
        var a = split2(options, callback);
        return later('webSocket.close', { id: id, code: a[0].code, reason: a[0].reason }, a[1], yes);
      };
      return socket;
    } };
  };
//# screenLock
  modules['ohos.screenLock'] = function () {
    function ask(name) { return function (callback) { return later('screenLock.' + name, {}, callback); }; }
    return { isScreenLocked: ask('isScreenLocked'), isSecureMode: ask('isSecureMode'), unlockScreen: ask('unlockScreen') };
  };
//# security.cryptoFramework
  modules['ohos.security.cryptoFramework'] = function () {
    function blob(hex) { return { data: fromHex(hex) }; }
    return {
      Result: { INVALID_PARAMS: 401, NOT_SUPPORT: 801, ERR_OUT_OF_MEMORY: 17620001, ERR_RUNTIME_ERROR: 17620002,
        ERR_PARAMETER_CHECK_FAILED: 17620003, ERR_CRYPTO_OPERATION: 17630001 },
      createMd: function (algName) {
        var id = now('crypto.createMd', { algName: algName });
        return {
          algName: algName,
          update: function (input, callback) { return later('crypto.update', { id: id, hex: bytes(input.data) }, callback); },
          updateSync: function (input) { now('crypto.update', { id: id, hex: bytes(input.data) }); },
          digest: function (callback) { return later('crypto.digest', { id: id }, callback, blob); },
          digestSync: function () { return blob(now('crypto.digest', { id: id })); },
          getMdLength: function () { return now('crypto.length', { id: id }); }
        };
      },
      createRandom: function () {
        return {
          algName: 'CTR_DRBG',
          generateRandom: function (len, callback) { return later('crypto.random', { len: len }, callback, blob); },
          generateRandomSync: function (len) { return blob(now('crypto.random', { len: len })); },
          setSeed: function () {}
        };
      }
    };
  };
//# security.huks
  modules['ohos.security.huks'] = function () {
    var UINT = 2 << 28, BYTES = 5 << 28, out;
    function pack(options) {
      var o = options || {};
      return { properties: (o.properties || []).map(function (p) {
        return { tag: p.tag, value: p.value instanceof Uint8Array ? { hex: toHex(p.value) } : p.value };
      }), hex: o.inData ? toHex(o.inData) : undefined };
    }
    function unpack(r) {
      var v = {};
      if (r && r.hex !== undefined) v.outData = fromHex(r.hex);
      if (r && r.properties) v.properties = r.properties;
      return v;
    }
    function item(name, map) {
      return function (key, options, callback) {
        var o = pack(options);
        o.key = key;
        // updateSession i finishSession mogą dostać jeszcze token uwierzytelnienia.
        return later('huks.' + name, o, typeof callback === 'function' ? callback : arguments[3], map);
      };
    }
    function none() {}
    out = {
      generateKeyItem: item('generate', none), deleteKeyItem: item('delete', none), importKeyItem: item('import', none),
      getKeyItemProperties: item('properties', unpack), isKeyItemExist: item('exists'), hasKeyItem: item('has'),
      initSession: item('init'), updateSession: item('update', unpack), finishSession: item('finish', unpack), abortSession: item('abort', none),
      HuksExceptionErrCode: { HUKS_ERR_CODE_ILLEGAL_ARGUMENT: 401, HUKS_ERR_CODE_NOT_SUPPORTED_API: 801, HUKS_ERR_CODE_FEATURE_NOT_SUPPORTED: 12000001,
        HUKS_ERR_CODE_MISSING_CRYPTO_ALG_ARGUMENT: 12000002, HUKS_ERR_CODE_INVALID_CRYPTO_ALG_ARGUMENT: 12000003,
        HUKS_ERR_CODE_CRYPTO_FAIL: 12000006, HUKS_ERR_CODE_ITEM_NOT_EXIST: 12000011 },
      HuksKeyPurpose: { HUKS_KEY_PURPOSE_ENCRYPT: 1, HUKS_KEY_PURPOSE_DECRYPT: 2, HUKS_KEY_PURPOSE_SIGN: 4, HUKS_KEY_PURPOSE_VERIFY: 8,
        HUKS_KEY_PURPOSE_MAC: 128 },
      HuksKeyDigest: { HUKS_DIGEST_NONE: 0, HUKS_DIGEST_MD5: 1, HUKS_DIGEST_SM3: 2, HUKS_DIGEST_SHA1: 10, HUKS_DIGEST_SHA224: 11,
        HUKS_DIGEST_SHA256: 12, HUKS_DIGEST_SHA384: 13, HUKS_DIGEST_SHA512: 14 },
      HuksKeyPadding: { HUKS_PADDING_NONE: 0, HUKS_PADDING_OAEP: 1, HUKS_PADDING_PSS: 2, HUKS_PADDING_PKCS1_V1_5: 3, HUKS_PADDING_PKCS5: 4,
        HUKS_PADDING_PKCS7: 5 },
      HuksCipherMode: { HUKS_MODE_ECB: 1, HUKS_MODE_CBC: 2, HUKS_MODE_CTR: 3, HUKS_MODE_CCM: 31, HUKS_MODE_GCM: 32 },
      HuksKeySize: { HUKS_RSA_KEY_SIZE_2048: 2048, HUKS_ECC_KEY_SIZE_256: 256, HUKS_AES_KEY_SIZE_128: 128, HUKS_AES_KEY_SIZE_192: 192,
        HUKS_AES_KEY_SIZE_256: 256 },
      HuksKeyAlg: { HUKS_ALG_RSA: 1, HUKS_ALG_ECC: 2, HUKS_ALG_AES: 20, HUKS_ALG_HMAC: 50 },
      HuksTag: { HUKS_TAG_ALGORITHM: UINT | 1, HUKS_TAG_PURPOSE: UINT | 2, HUKS_TAG_KEY_SIZE: UINT | 3, HUKS_TAG_DIGEST: UINT | 4,
        HUKS_TAG_PADDING: UINT | 5, HUKS_TAG_BLOCK_MODE: UINT | 6, HUKS_TAG_ASSOCIATED_DATA: BYTES | 8, HUKS_TAG_NONCE: BYTES | 9,
        HUKS_TAG_IV: BYTES | 10, HUKS_TAG_AUTH_STORAGE_LEVEL: UINT | 316, HUKS_TAG_AE_TAG: BYTES | 10009 }
    };
    return out;
  };
