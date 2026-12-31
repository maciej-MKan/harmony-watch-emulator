import { createCipheriv, createDecipheriv, createHash, createHmac, getHashes, randomBytes, type Hash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { ServiceError } from './storage.js';

type Options = Record<string, any>;
const bytes = (hex: unknown) => Buffer.from(typeof hex === 'string' ? hex : '', 'hex');

/** @ohos.security.cryptoFramework: na zegarku lite są tylko skróty i liczby losowe. */
export class CryptoFramework {
  private readonly hashes = new Map<number, { name: string; hash: Hash }>();
  private next = 1;
  call(method: string, o: Options): unknown {
    if (method === 'random') {
      if (!Number.isInteger(o.len) || o.len <= 0 || o.len > 8192) throw new ServiceError(401, 'invalid length');
      return randomBytes(o.len).toString('hex');
    }
    if (method === 'createMd') {
      const name = String(o.algName).toLowerCase();
      if (!/^(sha(1|224|256|384|512)|md5|sm3)$/.test(name) || !getHashes().includes(name)) throw new ServiceError(801, `algorithm ${o.algName} is not supported`);
      this.hashes.set(this.next, { name, hash: createHash(name) });
      return this.next++;
    }
    const md = this.hashes.get(o.id);
    if (!md) throw new ServiceError(17630001, 'unknown digest');
    if (method === 'length') return createHash(md.name).digest().length;
    if (method === 'update') { md.hash.update(bytes(o.hex)); return undefined; }
    const out = md.hash.digest('hex');
    md.hash = createHash(md.name);
    return out;
  }
}

const TAG = { algorithm: 2 << 28 | 1, purpose: 2 << 28 | 2, size: 2 << 28 | 3, digest: 2 << 28 | 4, padding: 2 << 28 | 5, mode: 2 << 28 | 6,
  aad: 5 << 28 | 8, nonce: 5 << 28 | 9, iv: 5 << 28 | 10, aeTag: 5 << 28 | 10009 };
const AES = 20, HMAC = 50, ENCRYPT = 1, DECRYPT = 2, MAC = 128;
const DIGESTS: Record<number, string> = { 1: 'md5', 2: 'sm3', 10: 'sha1', 11: 'sha224', 12: 'sha256', 13: 'sha384', 14: 'sha512' };
const MODES: Record<number, string> = { 1: 'ecb', 2: 'cbc', 3: 'ctr', 32: 'gcm' };
interface Item { key: string; properties: { tag: number; value: unknown }[] }
interface Work { update(data: Buffer): Buffer; final(): Buffer }

/** @ohos.security.huks z kluczami AES i HMAC. Klucze leżą w katalogu danych aplikacji. */
export class Huks {
  private readonly file: string;
  private items: Record<string, Item>;
  private readonly sessions = new Map<number, Work>();
  private next = 1;
  constructor(dir: string) {
    this.file = path.join(dir, 'huks.json');
    this.items = Object.assign(Object.create(null), existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {});
  }
  clear(): void { this.items = Object.create(null); this.sessions.clear(); rmSync(this.file, { force: true }); }
  private save(): void { writeFileSync(this.file, JSON.stringify(this.items), { mode: 0o600 }); }

  call(method: string, o: Options): unknown {
    const has = o.key in this.items;
    if (method === 'has') return has;
    if (['update', 'finish', 'abort'].includes(method)) return this.advance(method, o);
    if (typeof o.key !== 'string' || !o.key) throw new ServiceError(401, 'invalid key alias');
    const get = (tag: number) => o.properties.find((p: { tag: number }) => p.tag === tag)?.value;
    if (method === 'generate' || method === 'import') {
      const algorithm = get(TAG.algorithm), size = get(TAG.size);
      if (algorithm === undefined || get(TAG.purpose) === undefined) throw new ServiceError(12000002, 'algorithm or purpose is missing');
      if (algorithm !== AES && algorithm !== HMAC) throw new ServiceError(12000001, 'the emulator supports only AES and HMAC keys');
      if (algorithm === AES ? ![128, 192, 256].includes(size) : !(size > 0 && size % 8 === 0)) throw new ServiceError(12000003, 'invalid key size');
      const key = method === 'import' ? bytes(o.hex) : randomBytes(size / 8);
      if (key.length !== size / 8) throw new ServiceError(12000003, 'key data does not match the key size');
      this.items[o.key] = { key: key.toString('hex'), properties: o.properties };
      this.save();
      return undefined;
    }
    if (!has) throw new ServiceError(12000011, 'key does not exist');
    const item = this.items[o.key];
    if (method === 'exists') return true;
    if (method === 'delete') { delete this.items[o.key]; this.save(); return undefined; }
    if (method === 'properties') return { properties: item.properties.filter((p) => typeof p.value !== 'object') };
    if (method !== 'init') throw new ServiceError(801, `huks ${method} is not supported`);
    this.sessions.set(this.next, this.open(item, get));
    return { handle: this.next++ };
  }

  private open(item: Item, get: (tag: number) => any): Work {
    const own = (tag: number) => item.properties.find((p) => p.tag === tag)?.value as number;
    const purpose = get(TAG.purpose), key = bytes(item.key);
    if (!((own(TAG.purpose) as number) & purpose)) throw new ServiceError(12000003, 'the key is not allowed for this purpose');
    if (own(TAG.algorithm) === HMAC) {
      const digest = DIGESTS[get(TAG.digest) ?? own(TAG.digest)];
      if (purpose !== MAC || !digest) throw new ServiceError(12000003, 'invalid HMAC parameters');
      const mac = createHmac(digest, key);
      return { update: (d) => { mac.update(d); return Buffer.alloc(0); }, final: () => mac.digest() };
    }
    const mode = MODES[get(TAG.mode) ?? own(TAG.mode)], gcm = mode === 'gcm';
    if (!mode || (purpose !== ENCRYPT && purpose !== DECRYPT)) throw new ServiceError(12000003, 'invalid AES parameters');
    const iv = mode === 'ecb' ? null : bytes((get(gcm ? TAG.nonce : TAG.iv) ?? {}).hex);
    if (iv && iv.length !== (gcm ? 12 : 16)) throw new ServiceError(12000003, 'invalid IV or nonce');
    const name = `aes-${key.length * 8}-${mode}` as 'aes-256-gcm', padded = [4, 5].includes(get(TAG.padding) ?? own(TAG.padding));
    const aad = bytes((get(TAG.aad) ?? {}).hex);
    if (purpose === ENCRYPT) {
      const c = createCipheriv(name, key, iv as Buffer).setAutoPadding(padded);
      if (gcm) c.setAAD(aad);
      return { update: (d) => c.update(d), final: () => Buffer.concat([c.final(), gcm ? c.getAuthTag() : Buffer.alloc(0)]) };
    }
    const c = createDecipheriv(name, key, iv as Buffer).setAutoPadding(padded);
    if (gcm) {
      const tag = bytes((get(TAG.aeTag) ?? {}).hex);
      if (tag.length !== 16) throw new ServiceError(12000003, 'invalid AE tag');
      c.setAAD(aad).setAuthTag(tag);
    }
    return { update: (d) => c.update(d), final: () => c.final() };
  }

  private advance(method: string, o: Options): unknown {
    const work = this.sessions.get(o.key);
    if (!work) throw new ServiceError(12000011, 'session does not exist');
    if (method !== 'update') this.sessions.delete(o.key);
    if (method === 'abort') return undefined;
    try {
      const out = work.update(bytes(o.hex));
      return { hex: (method === 'finish' ? Buffer.concat([out, work.final()]) : out).toString('hex') };
    } catch (e) {
      this.sessions.delete(o.key);
      throw new ServiceError(12000006, (e as Error).message);
    }
  }
}

/** @ohos.net.webSocket, strona klienta. */
export class WebSockets {
  private readonly open = new Map<string, WebSocket>();
  constructor(private readonly online: () => boolean, private readonly send: (id: string, event: object) => void) {}
  abort(): void { for (const s of this.open.values()) s.terminate(); this.open.clear(); }
  call(method: string, o: Options): unknown {
    if (method === 'connect') {
      let url: URL;
      try { url = new URL(o.url); } catch { throw new ServiceError(2302001, 'Invalid WebSocket URL'); }
      if (url.protocol !== 'ws:' && url.protocol !== 'wss:') throw new ServiceError(2302001, 'Invalid WebSocket URL');
      if (this.open.has(o.id)) throw new ServiceError(2302003, 'WebSocket connection already exists');
      if (!this.online()) { setImmediate(() => this.send(o.id, { type: 'error', code: 2302999, message: 'network unavailable' })); return undefined; }
      const socket = new WebSocket(url, o.protocol ? String(o.protocol).split(',').map((p) => p.trim()) : [], { headers: o.header, handshakeTimeout: 30_000 });
      this.open.set(o.id, socket);
      socket.on('open', () => this.send(o.id, { type: 'open', value: { status: 101, message: 'Switching Protocols' } }));
      socket.on('message', (data: Buffer, binary) => this.send(o.id, { type: 'message', ...(binary ? { hex: Buffer.from(data).toString('hex') } : { value: data.toString() }) }));
      socket.on('error', (e) => this.send(o.id, { type: 'error', code: 2302999, message: e.message }));
      socket.on('close', (code, reason) => {
        if (this.open.delete(o.id)) this.send(o.id, { type: 'close', value: { code, reason: reason.toString() } });
      });
      return undefined;
    }
    const socket = this.open.get(o.id);
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new ServiceError(2302999, 'WebSocket is not connected');
    if (method === 'send') socket.send(o.hex !== undefined ? bytes(o.hex) : String(o.data));
    else {
      try { socket.close(o.code ?? 1000, o.reason ?? ''); } catch (e) { throw new ServiceError(401, (e as Error).message); }
    }
    return undefined;
  }
}
