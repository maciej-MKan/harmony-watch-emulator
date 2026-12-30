import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { WatchState } from '../state.js';
import { invalid, ServiceError } from './storage.js';

export interface NetLog { method: string; url: string; status?: number; error?: string; ms: number; bytes?: number }

function checkUrl(url: unknown): URL {
  if (typeof url !== 'string') throw invalid();
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw invalid(); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw invalid();
  return parsed;
}

export class Network {
  private lastEnd = 0;
  private active = new AbortController();
  private downloads = new Map<string, Promise<{ uri: string }>>();
  private nextToken = 1;
  constructor(private readonly state: () => WatchState, private readonly log: (entry: NetLog) => void,
    private readonly resolveFile: (uri: unknown) => string) {}

  abort(): void { this.active.abort(); }

  private async send(url: URL, init: RequestInit): Promise<{ response: Response; body: Buffer }> {
    const started = Date.now(), state = this.state(), method = init.method ?? 'GET';
    const fail = (code: number, message: string) => {
      this.log({ method, url: url.href, error: message, ms: Date.now() - started });
      return new ServiceError(code, message);
    };
    if (state.network === 'none') throw fail(-1, 'network unavailable');
    if (state.fetchGapMs > 0 && started - this.lastEnd < state.fetchGapMs) throw fail(-9, 'request sent too soon after the previous one');
    try {
      if (state.fetchDelayMs > 0) await new Promise((r) => setTimeout(r, state.fetchDelayMs));
      const response = await fetch(url, { ...init, signal: AbortSignal.any([this.active.signal, AbortSignal.timeout(30_000)]) });
      const body = Buffer.from(await response.arrayBuffer());
      this.log({ method, url: url.href, status: response.status, ms: Date.now() - started, bytes: body.length });
      return { response, body };
    } catch (e) {
      const cause = (e as { cause?: { code?: string; message?: string } }).cause;
      throw fail(-1, cause?.code ?? cause?.message ?? (e as Error).message);
    } finally {
      this.lastEnd = Date.now();
    }
  }

  async fetch(o: Record<string, any>): Promise<object> {
    const url = checkUrl(o.url);
    const method = String(o.method ?? 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT'].includes(method)) throw invalid();
    const headers = new Headers();
    for (const [k, v] of Object.entries(o.header ?? {})) headers.set(k, String(v));
    let body: string | undefined;
    if (o.data !== undefined && o.data !== null) {
      const form = typeof o.data === 'object' ? new URLSearchParams(Object.entries(o.data).map(([k, v]) => [k, String(v)])).toString() : null;
      if (method === 'GET' || method === 'HEAD') url.search += `${url.search ? '&' : ''}${form ?? o.data}`;
      else {
        body = form ?? String(o.data);
        if (!headers.has('content-type')) headers.set('content-type', form !== null ? 'application/x-www-form-urlencoded' : 'text/plain');
      }
    }
    const r = await this.send(url, { method, headers, body });
    const text = r.body.toString('utf8');
    let data: unknown = text;
    if (o.responseType === 'json') { try { data = JSON.parse(text); } catch { throw new ServiceError(200, 'response is not valid JSON'); } }
    return { code: r.response.status, data, headers: Object.fromEntries(r.response.headers) };
  }

  async upload(o: Record<string, any>): Promise<object> {
    const url = checkUrl(o.url);
    if (!Array.isArray(o.files) || !o.files.length) throw invalid();
    const form = new FormData();
    for (const item of o.data ?? []) form.append(String(item.name), String(item.value));
    for (const f of o.files) {
      form.append(f.name ?? 'file', new Blob([readFileSync(this.resolveFile(f.uri))], { type: f.type ?? '' }), f.filename ?? path.basename(f.uri));
    }
    const headers = new Headers(Object.entries(o.header ?? {}).map(([k, v]) => [k, String(v)]));
    headers.delete('content-type');
    const r = await this.send(url, { method: String(o.method ?? 'POST').toUpperCase(), headers, body: form });
    return { code: r.response.status, data: r.body.toString('utf8'), headers: Object.fromEntries(r.response.headers) };
  }

  download(o: Record<string, any>): { token: string } {
    const url = checkUrl(o.url);
    const token = String(this.nextToken++);
    const name = path.basename(String(o.filename ?? url.pathname)) || 'download';
    const uri = `internal://app/${name}`, target = this.resolveFile(uri);
    const job = this.send(url, {}).then(({ response, body }) => {
      if (!response.ok) throw new ServiceError(response.status, `HTTP ${response.status}`);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, body);
      return { uri };
    });
    job.catch(() => { /* wynik odbierze onDownloadComplete */ });
    this.downloads.set(token, job);
    return { token };
  }

  onDownloadComplete(o: Record<string, any>): Promise<{ uri: string }> {
    const job = this.downloads.get(String(o.token));
    if (!job) throw invalid();
    return job;
  }
}
