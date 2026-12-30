import { closeSync, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync,
  renameSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';

/** Kody i komunikaty z js/builtin/common w commonlibrary_utils_lite. */
export class ServiceError extends Error {
  constructor(readonly code: number, message: string) { super(message); }
}
export const invalid = () => new ServiceError(202, 'Invalid parameter');
const noFile = () => new ServiceError(301, 'File or directory not exist');
const io = () => new ServiceError(300, 'I/O error');
const tooLong = () => new ServiceError(302, 'The content of the file to be read exceeds 4KB');

const KEY_MAX = 32, VALUE_MAX = 128, URI_MAX = 128, READ_MAX = 4096, DIR_LEVEL = 5;

export class KeyValueStore {
  private readonly file: string;
  private data: Record<string, string>;
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'storage.json');
    this.data = Object.assign(Object.create(null), existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : {});
  }
  private key(key: unknown): string {
    if (typeof key !== 'string' || !key || Buffer.byteLength(key) > KEY_MAX || /[/\\"*+,:;<=>?[\]|\x7f]/.test(key)) throw invalid();
    return key;
  }
  private save(): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data));
    renameSync(`${this.file}.tmp`, this.file);
  }
  get(key: unknown, fallback: unknown): unknown { return this.data[this.key(key)] ?? fallback ?? ''; }
  set(key: unknown, value: unknown): void {
    const k = this.key(key);
    if (typeof value !== 'string' || Buffer.byteLength(value) > VALUE_MAX) throw invalid();
    if (value === '') delete this.data[k]; else this.data[k] = value;
    this.save();
  }
  delete(key: unknown): void { delete this.data[this.key(key)]; this.save(); }
  clear(): void { this.data = Object.create(null); this.save(); }
  all(): Record<string, string> { return { ...this.data }; }
}

/** Pliki aplikacji pod internal://app, zamknięte w jednym katalogu hosta. */
export class AppFiles {
  constructor(private readonly root: string) { mkdirSync(root, { recursive: true }); }

  resolve(uri: unknown): string {
    if (typeof uri !== 'string' || !uri.startsWith('internal://app') || Buffer.byteLength(uri) > URI_MAX) throw invalid();
    const rest = uri.slice('internal://app'.length);
    if ((rest && !rest.startsWith('/')) || /(^|\/)\.\.?(\/|$)|["*+,:;<=>?[\]|\x7f\0]/.test(rest)) throw invalid();
    return path.join(this.root, rest);
  }
  private stat(file: string) {
    // Dowiązania mogłyby wyprowadzić aplikację poza jej katalog.
    const s = lstatSync(file, { throwIfNoEntry: false });
    if (!s) throw noFile();
    if (s.isSymbolicLink()) throw io();
    return s;
  }
  private describe(file: string, recursive = false): object {
    const s = this.stat(file);
    const uri = `internal://app/${path.relative(this.root, file)}`;
    return { uri, length: s.isDirectory() ? 0 : s.size, lastModifiedTime: Math.floor(s.mtimeMs / 1000), type: s.isDirectory() ? 'dir' : 'file',
      ...(recursive && s.isDirectory() ? { subFiles: readdirSync(file).map((n) => this.describe(path.join(file, n), true)) } : {}) };
  }
  private guard<T>(work: () => T): T {
    try { return work(); } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw (e as NodeJS.ErrnoException).code === 'ENOENT' ? noFile() : io();
    }
  }
  private read(uri: unknown, position: unknown, length: unknown, max = Infinity): Buffer {
    const file = this.resolve(uri);
    if (!this.stat(file).isFile()) throw io();
    const at = Number(position ?? 0), want = Number(length || max);
    if (!(at >= 0) || !(want >= 0)) throw invalid();
    const fd = openSync(file, 'r');
    try {
      const size = Math.max(0, Math.min(want, fstatSync(fd).size - at));
      if (size > max) throw tooLong();
      const out = Buffer.alloc(size);
      return out.subarray(0, readSync(fd, out, 0, size, at));
    } finally { closeSync(fd); }
  }
  private write(uri: unknown, data: Buffer, append: unknown, position?: unknown): void {
    const file = this.resolve(uri);
    if (existsSync(file) && !this.stat(file).isFile()) throw io();
    mkdirSync(path.dirname(file), { recursive: true });
    const at = Number(position ?? 0);
    if (!(at >= 0)) throw invalid();
    const fd = openSync(file, append === true ? 'a' : at > 0 && existsSync(file) ? 'r+' : 'w');
    try { writeSync(fd, data, 0, data.length, append === true ? null : at); } finally { closeSync(fd); }
  }

  call(method: string, o: Record<string, any>): unknown {
    return this.guard(() => {
      switch (method) {
        case 'move': case 'copy': {
          const from = this.resolve(o.srcUri), to = this.resolve(o.dstUri);
          if (!this.stat(from).isFile()) throw io();
          mkdirSync(path.dirname(to), { recursive: true });
          if (method === 'move') renameSync(from, to); else copyFileSync(from, to);
          return o.dstUri;
        }
        case 'list': {
          const dir = this.resolve(o.uri);
          if (!this.stat(dir).isDirectory()) throw io();
          return { fileList: readdirSync(dir).map((n) => this.describe(path.join(dir, n))) };
        }
        case 'get': return this.describe(this.resolve(o.uri), o.recursive === true);
        case 'delete': {
          const file = this.resolve(o.uri);
          if (!this.stat(file).isFile()) throw io();
          rmSync(file);
          return undefined;
        }
        case 'writeText':
          if (typeof o.text !== 'string') throw invalid();
          return this.write(o.uri, Buffer.from(o.text), o.append);
        case 'readText': return { text: this.read(o.uri, o.position, o.length, READ_MAX).toString('utf8') };
        case 'writeArrayBuffer':
          if (typeof o.hex !== 'string') throw invalid();
          return this.write(o.uri, Buffer.from(o.hex, 'hex'), o.append, o.position);
        case 'readArrayBuffer': return this.read(o.uri, o.position, o.length).toString('hex');
        case 'access': this.stat(this.resolve(o.uri)); return undefined;
        case 'mkdir': {
          const dir = this.resolve(o.uri);
          if (path.relative(this.root, dir).split('/').length > DIR_LEVEL) throw invalid();
          if (existsSync(dir)) return undefined;
          mkdirSync(dir, { recursive: o.recursive === true });
          return undefined;
        }
        case 'rmdir': {
          const dir = this.resolve(o.uri);
          if (dir === this.root || dir === `${this.root}/`) throw invalid();
          if (!statSync(dir).isDirectory()) throw io();
          if (o.recursive === true) rmSync(dir, { recursive: true }); else rmdirSync(dir);
          return undefined;
        }
        default: throw new ServiceError(200, 'System error');
      }
    });
  }
}
