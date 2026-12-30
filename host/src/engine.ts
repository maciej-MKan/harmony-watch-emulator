import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Message = { t: string } & Record<string, any>;

const here = path.dirname(fileURLToPath(import.meta.url));

/** Szuka silnika: zmienna środowiskowa, zasoby aplikacji desktopowej, katalog build. */
export function engineDir(): string {
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  const dirs = [process.env.HWEMU_ENGINE_DIR, resources && path.join(resources, 'engine'),
    path.join(here, '../../engine'), path.join(here, '../build')];
  const found = dirs.find((d) => d && existsSync(path.join(d, 'hwemu-engine')) && existsSync(path.join(d, 'fonts')));
  if (!found) throw new Error('hwemu-engine not found. Build it with "npm run engine" or set HWEMU_ENGINE_DIR.');
  return found;
}

/** Wiadomości bez zwłoki dzielone na ramki [u32 długość][u8 typ][dane]. */
export class FrameReader {
  private chunks: Buffer[] = [];
  private size = 0;
  constructor(private readonly onFrame: (type: number, payload: Buffer) => void) {}
  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.size >= 5) {
      if (this.chunks[0].length < 5) this.chunks = [Buffer.concat(this.chunks)];
      const need = this.chunks[0].readUInt32LE(0) + 5;
      if (this.size < need) return;
      const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
      const rest = all.subarray(need);
      this.chunks = rest.length ? [rest] : [];
      this.size = rest.length;
      this.onFrame(all[4], all.subarray(5, need));
    }
  }
}

/**
 * Jeden proces silnika na jedno uruchomienie aplikacji.
 * Zdarzenia: message(Message), image({x,y,w,h,data}), stderr(string), exit(code, signal).
 */
export class Engine extends EventEmitter {
  private readonly child: ChildProcess;
  private replies = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  private nextId = 1;
  exited = false;

  constructor(dir = engineDir()) {
    super();
    this.child = spawn(path.join(dir, 'hwemu-engine'), [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const reader = new FrameReader((type, payload) => {
      if (type === 1) this.receive(JSON.parse(payload.toString('utf8')));
      else if (type === 2) {
        this.emit('image', { x: payload.readUInt16LE(0), y: payload.readUInt16LE(2),
          w: payload.readUInt16LE(4), h: payload.readUInt16LE(6), data: payload.subarray(8) });
      }
    });
    this.child.stdout!.on('data', (c: Buffer) => reader.push(c));
    this.child.stderr!.setEncoding('utf8').on('data', (s: string) => {
      this.lastStderr = (this.lastStderr + s).slice(-2000);
      this.emit('stderr', s);
    });
    this.child.stdin!.on('error', () => { /* proces już się zakończył, zgłosi to exit */ });
    let failure: Error | null = null;
    this.child.on('error', (e) => { failure = e; if (this.child.pid === undefined) this.finish(127, null, failure); });
    this.child.on('close', (code, signal) => this.finish(code, signal, failure));
  }

  private lastStderr = '';

  private finish(code: number | null, signal: string | null, failure: Error | null): void {
    if (this.exited) return;
    this.exited = true;
    // Program ładujący (np. brak biblioteki) kończy proces kodem 127, zanim silnik cokolwiek zrobi.
    if (code === 127 && !failure) failure = new Error(`The engine could not start: ${this.lastStderr.trim()}`);
    for (const r of this.replies.values()) r.reject(failure ?? new Error('The app is no longer running'));
    this.replies.clear();
    this.emit('exit', code, signal, failure);
  }

  private receive(m: Message): void {
    if (m.t === 'reply') {
      this.replies.get(m.id)?.resolve(m.data);
      this.replies.delete(m.id);
    } else {
      this.emit('message', m);
    }
  }

  send(m: Message): void {
    if (this.exited || !this.child.stdin!.writable) return;
    const body = Buffer.from(JSON.stringify(m)), head = Buffer.alloc(5);
    head.writeUInt32LE(body.length, 0);
    head[4] = 1;
    this.child.stdin!.write(Buffer.concat([head, body]));
  }

  query<T>(m: Message): Promise<T> {
    if (this.exited) return Promise.reject(new Error('The app is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.replies.set(id, { resolve, reject });
      this.send({ ...m, id });
    });
  }

  /** Prosi o zakończenie, a po chwili kończy proces na siłę. */
  async stop(): Promise<void> {
    if (this.exited) return;
    const done = new Promise<void>((resolve) => this.once('exit', () => resolve()));
    this.send({ t: 'quit' });
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 1500);
    await done;
    clearTimeout(timer);
  }
}
